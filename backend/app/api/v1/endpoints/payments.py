"""Payments surface: public config, Kora & PayPal webhooks, bank utils, and ledger."""
import json
import logging
from decimal import Decimal
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ....core.config import settings
from ....core.rail import current_rail
from ....core.dependencies import get_current_user, get_db
from ....models.job import Job
from ....models.milestone import JobMilestone
from ....models.payment_event import PaymentEvent
from ....models.user import User
from ....services import kora_client as kora
from ....services import kora_escrow
from ....services import paypal_client as paypal
from ....services import paypal_escrow
from .admin import require_perm_any

logger = logging.getLogger(__name__)

config_router = APIRouter()
router = APIRouter()


@config_router.get("/public")
async def public_config() -> Dict[str, Any]:
    """Unauthenticated: tells the frontend which rail to render.

    ``payment_rail`` is the rail for *this* request: the X-Payment-Rail header the
    frontend build sends (``VITE_PAYMENT_RAIL``), else the default. The UI hides
    everything belonging to the other rail (wallets, USDC, cNFT vouches).
    """
    rail = current_rail()
    return {
        "payment_rail": rail,
        "default_rail": settings.default_rail,
        "available_rails": settings.available_rails,
        "kora": {
            "enabled": settings.kora_enabled and rail != "none",
            "public_key": settings.KORA_PUBLIC_KEY if (settings.kora_enabled and rail == "kora") else None,
            "currency": "NGN",
        },
        "solana": {"enabled": settings.solana_enabled},
        "paypal": {
            "enabled": settings.paypal_enabled,
            "env": settings.PAYPAL_ENV,
            "currency": paypal_escrow.CURRENCY,
            "fee_percent": settings.PLATFORM_FEE_PERCENT,
        },
        "features": {
            "wallet": rail == "solana",
            "onchain_vouches": rail == "solana",
            "paypal_checkout": rail == "paypal",
            "kora_checkout": rail == "kora",
        },
    }


@router.post("/kora/webhook")
async def kora_webhook(request: Request, db: AsyncSession = Depends(get_db)):
    """Receive Kora webhooks. Verifies HMAC-SHA256(secret, JSON.stringify(body.data))."""
    if not (settings.KORA_SECRET_KEY or "").strip():
        raise HTTPException(status_code=503, detail=kora.MISSING_KEY_MESSAGE)

    raw_body = await request.body()
    sig = request.headers.get("x-korapay-signature")
    if not kora.verify_webhook_signature(raw_body, sig):
        logger.warning("[kora] forged or invalid webhook rejected (x-korapay-signature mismatch)")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid webhook signature")

    try:
        event = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise HTTPException(status_code=400, detail="Invalid JSON")

    try:
        outcome = await kora_escrow.handle_webhook_event(db, event)
        await db.commit()
    except HTTPException as exc:
        await db.rollback()
        logger.info("[kora] webhook %s not applied: %s", event.get("event"), exc.detail)
        return {"received": True, "outcome": "not_applied"}
    return {"received": True, "outcome": outcome}


@router.get("/kora/banks")
async def kora_banks_list(
    country: str = "NG",
    _: User = Depends(get_current_user),
):
    """List supported banks for Kora payout verification."""
    try:
        banks = await kora.list_banks(country)
        return {"banks": banks, "country": country.upper()}
    except kora.KoraNotConfigured as exc:
        raise HTTPException(status_code=503, detail=exc.message)
    except kora.KoraError as exc:
        raise HTTPException(status_code=502, detail=f"Kora could not fetch bank list: {exc.message}")


@router.get("/kora/mobile-money")
async def kora_mobile_money_list(
    country: str = "GH",
    _: User = Depends(get_current_user),
):
    """List supported mobile money operators for Kora payout verification."""
    try:
        operators = await kora.list_mobile_money(country)
        return {"operators": operators, "country": country.upper()}
    except kora.KoraNotConfigured as exc:
        raise HTTPException(status_code=503, detail=exc.message)
    except kora.KoraError as exc:
        raise HTTPException(status_code=502, detail=f"Kora could not fetch mobile money list: {exc.message}")


@router.post("/paypal/webhook")
async def paypal_webhook(request: Request, db: AsyncSession = Depends(get_db)):
    """Receive PayPal events. Unsigned / forged deliveries are rejected."""
    try:
        event = await request.json()
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid JSON")

    try:
        authentic = await paypal.verify_webhook(dict(request.headers), event)
    except paypal.PayPalError as exc:
        logger.warning("[paypal] webhook verification call failed: %s", exc)
        raise HTTPException(status_code=502, detail="Could not verify webhook signature")
    if not authentic:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid webhook signature")

    try:
        outcome = await paypal_escrow.handle_webhook_event(db, event)
        await db.commit()
    except HTTPException as exc:
        # A business-rule rejection (e.g. capture raced the browser) is not a
        # delivery failure — acknowledge so PayPal stops retrying.
        await db.rollback()
        logger.info("[paypal] webhook %s not applied: %s", event.get("event_type"), exc.detail)
        return {"received": True, "outcome": "not_applied"}
    return {"received": True, "outcome": outcome}


def _event_row(e: PaymentEvent, job_title: str | None = None) -> Dict[str, Any]:
    return {
        "id": str(e.id),
        "rail": e.rail,
        "created_at": e.created_at.isoformat() if e.created_at else None,
        "kind": e.kind,
        "job_id": str(e.job_id) if e.job_id else None,
        "job_title": job_title,
        "paypal_id": e.paypal_id or e.kora_reference,
        "kora_reference": e.kora_reference,
        "amount": float(e.amount) if e.amount is not None else None,
        "currency": e.currency,
        "status": e.status,
        "detail": e.detail,
    }


@router.get("/mine")
async def my_ledger(
    limit: int = 200,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> List[Dict[str, Any]]:
    """Payment events for jobs where the caller is the client or the provider."""
    rows = (await db.execute(
        select(PaymentEvent, Job.title)
        .join(Job, Job.id == PaymentEvent.job_id)
        .where(
            or_(Job.client_id == current_user.id, Job.provider_id == current_user.id),
            PaymentEvent.kind != "webhook",
        )
        .order_by(PaymentEvent.created_at.desc())
        .limit(max(1, min(limit, 500)))
    )).all()
    return [_event_row(e, title) for e, title in rows]


@router.get("/admin/ledger")
async def admin_ledger(
    limit: int = 500,
    db: AsyncSession = Depends(get_db),
    _: User = Depends(require_perm_any("jobs:view", "jobs:manage", "stats:view")),
) -> Dict[str, Any]:
    """Every payment event plus headline totals — the AG Grid ledger's data source."""
    rows = (await db.execute(
        select(PaymentEvent, Job.title)
        .outerjoin(Job, Job.id == PaymentEvent.job_id)
        .order_by(PaymentEvent.created_at.desc())
        .limit(max(1, min(limit, 2000)))
    )).all()

    totals_rows = (await db.execute(
        select(PaymentEvent.kind, func.coalesce(func.sum(PaymentEvent.amount), 0))
        .where(PaymentEvent.kind.in_(("captured", "payout_sent", "refunded")))
        .group_by(PaymentEvent.kind)
    )).all()
    totals = {k: float(v or Decimal(0)) for k, v in totals_rows}
    rail = current_rail()
    held = Decimal(0)
    if rail == "kora":
        held = (await db.execute(
            select(func.coalesce(func.sum(Job.kora_amount), 0))
            .where(Job.kora_charge_ref.isnot(None), Job.kora_payout_reference.is_(None),
                   Job.status.in_(("funded", "in_progress", "disputed")))
        )).scalar() or Decimal(0)
        held += (await db.execute(
            select(func.coalesce(func.sum(JobMilestone.kora_amount), 0))
            .where(JobMilestone.kora_charge_ref.isnot(None), JobMilestone.kora_payout_reference.is_(None),
                   JobMilestone.status == "funded")
        )).scalar() or Decimal(0)
        currency = kora_escrow.CURRENCY
    else:
        held = (await db.execute(
            select(func.coalesce(func.sum(Job.paypal_amount), 0))
            .where(Job.paypal_capture_id.isnot(None), Job.paypal_payout_batch_id.is_(None),
                   Job.status.in_(("funded", "in_progress", "disputed")))
        )).scalar() or Decimal(0)
        held += (await db.execute(
            select(func.coalesce(func.sum(JobMilestone.paypal_amount), 0))
            .where(JobMilestone.paypal_capture_id.isnot(None), JobMilestone.paypal_payout_batch_id.is_(None),
                   JobMilestone.status == "funded")
        )).scalar() or Decimal(0)
        currency = paypal_escrow.CURRENCY

    return {
        "rail": rail,
        "totals": {
            "captured": totals.get("captured", 0.0),
            "paid_out": totals.get("payout_sent", 0.0),
            "refunded": totals.get("refunded", 0.0),
            "held_in_escrow": float(held),
            "currency": currency,
        },
        "events": [_event_row(e, title) for e, title in rows if e.kind != "webhook"],
    }
