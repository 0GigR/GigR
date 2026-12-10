"""Gigr application-managed hold and Kora payout/collection workflows.

Kora holds no escrow itself: client charges settle into Gigr's Kora merchant
balance, Gigr records held job balances and statuses in Postgres, and payouts
disburse via ``/api/v1/transactions/disburse`` only after the provider's bank
or mobile money account has been verified.
"""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from ..core.config import settings
from ..crud.notification import create_notification
from ..crud.user import get_user_by_id
from ..models.job import Job
from ..models.milestone import JobMilestone
from ..models.payment_event import PaymentEvent
from ..models.user import User
from . import kora_client as kora

logger = logging.getLogger(__name__)

RAIL_KORA = "kora"
CURRENCY = "NGN"
_CENT = Decimal("0.01")
_ZERO = Decimal("0.00")


def _q(value: Decimal | float | str | None) -> Decimal:
    return kora.parse_money(value if value is not None else "0")


def rail_for_job(job: Job) -> str:
    """Resolve which rail governs ``job`` without stranding already-funded jobs."""
    if job.payment_rail:
        return job.payment_rail
    if job.kora_reference or job.kora_charge_ref or str(job.escrow_address or "").startswith("kora:"):
        return RAIL_KORA
    if job.paypal_order_id or job.paypal_capture_id or str(job.escrow_address or "").startswith("paypal:"):
        return "paypal"
    if job.escrow_address:
        return "solana"
    from ..core.rail import current_rail
    return current_rail()


def uses_kora(job: Job) -> bool:
    return rail_for_job(job) == RAIL_KORA


def platform_fee(amount: Decimal) -> Decimal:
    pct = Decimal(str(settings.PLATFORM_FEE_PERCENT or 0))
    if pct <= 0:
        return _ZERO
    return _q(amount * pct / Decimal(100))


def _require_kora_secret() -> None:
    if not (settings.KORA_SECRET_KEY or "").strip():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=kora.MISSING_KEY_MESSAGE,
        )


def _http_from_kora(exc: kora.KoraError, action: str) -> HTTPException:
    if isinstance(exc, kora.KoraNotConfigured):
        return HTTPException(status_code=503, detail=exc.message)
    logger.warning("[kora] %s failed: %s", action, exc.message)
    return HTTPException(
        status_code=status.HTTP_502_BAD_GATEWAY,
        detail=f"Kora could not {action}: {exc.message}",
    )


async def record_event(
    db: AsyncSession,
    *,
    kind: str,
    job_id: Optional[uuid.UUID] = None,
    user_id: Optional[uuid.UUID] = None,
    kora_reference: Optional[str] = None,
    kora_event_key: Optional[str] = None,
    amount: Optional[Decimal] = None,
    currency: Optional[str] = CURRENCY,
    status_text: Optional[str] = None,
    detail: Optional[str] = None,
    raw: Optional[Dict[str, Any]] = None,
) -> PaymentEvent:
    ev = PaymentEvent(
        rail=RAIL_KORA,
        job_id=job_id,
        user_id=user_id,
        kind=kind,
        paypal_id=kora_reference,  # legacy UI compatibility column alongside kora_reference
        kora_reference=kora_reference,
        kora_event_key=kora_event_key,
        amount=amount,
        currency=currency,
        status=status_text,
        detail=(detail or "")[:500] or None,
        raw=raw,
    )
    db.add(ev)
    await db.flush()
    return ev


async def milestones_of(db: AsyncSession, job: Job) -> List[JobMilestone]:
    return (
        await db.execute(
            select(JobMilestone)
            .where(JobMilestone.job_id == job.id)
            .order_by(JobMilestone.milestone_index)
        )
    ).scalars().all()


def milestone_held(ms: JobMilestone) -> bool:
    return bool(ms.kora_charge_ref) and ms.status in ("funded", "under_review", "submitted") and not ms.kora_payout_reference


async def has_milestone_escrow(db: AsyncSession, job: Job) -> bool:
    return any(ms.kora_reference or ms.kora_charge_ref for ms in await milestones_of(db, job))


def _fallback_state(job: Job) -> str:
    if job.kora_payout_reference and (job.kora_payout_status or "").lower() != "failed":
        return "released"
    if job.kora_payment_status == "underpaid":
        return "underpaid"
    if job.kora_charge_ref or job.kora_payment_status in ("success", "overpaid"):
        return "refunded" if job.status == "cancelled" else "escrowed"
    if job.kora_reference:
        return "awaiting_approval"
    return "unfunded"


def payment_summary(job: Job) -> Dict[str, Any]:
    return {
        "rail": rail_for_job(job),
        "state": getattr(job, "payment_state", None) or _fallback_state(job),
        "amount": float(job.kora_amount) if job.kora_amount is not None else None,
        "currency": job.kora_currency or CURRENCY,
        "order_id": job.kora_reference,
        "capture_id": job.kora_charge_ref,
        "payout_batch_id": job.kora_payout_reference,
        "payout_status": job.kora_payout_status,
        "kora_reference": job.kora_reference,
        "kora_charge_ref": job.kora_charge_ref,
        "kora_payment_status": job.kora_payment_status,
        "kora_payout_reference": job.kora_payout_reference,
        "kora_payout_status": job.kora_payout_status,
    }


# ── Beneficiary Verification ──────────────────────────────────────────────────

def is_beneficiary_verified(user: Optional[User]) -> bool:
    if not user or not user.kora_payout_verified:
        return False
    if user.kora_payout_type == "mobile_money":
        return bool(user.kora_mobile_operator and user.kora_mobile_number)
    return bool(user.kora_bank_code and user.kora_account_number)


def require_verified_beneficiary(provider: User) -> None:
    if not is_beneficiary_verified(provider):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "The provider has not verified their bank or mobile money payout details yet. "
                "Funds stay safely held until the provider verifies an account."
            ),
        )


async def verify_and_save_payout_account(
    db: AsyncSession,
    user: User,
    *,
    payout_type: str = "bank_account",
    bank_code: Optional[str] = None,
    bank_name: Optional[str] = None,
    account_number: Optional[str] = None,
    bank_country: str = "NG",
    currency: str = "NGN",
    mobile_operator: Optional[str] = None,
    mobile_number: Optional[str] = None,
) -> User:
    """Resolve and verify a provider's bank or mobile money account via Kora."""
    _require_kora_secret()
    kind = (payout_type or "bank_account").strip().lower()
    if kind not in ("bank_account", "mobile_money"):
        raise HTTPException(status_code=400, detail="payout_type must be 'bank_account' or 'mobile_money'.")

    country = (bank_country or "NG").strip().upper()
    cur = (currency or "NGN").strip().upper()

    if kind == "bank_account":
        if not bank_code or not account_number:
            raise HTTPException(status_code=400, detail="Select a bank and enter the account number.")
        try:
            resolved = await kora.resolve_bank_account(
                bank_code=bank_code,
                account_number=account_number,
                currency=country,
            )
        except kora.KoraError as exc:
            raise _http_from_kora(exc, "verify that bank account") from exc
        resolved_name = (resolved.get("account_name") or "").strip()
        if not resolved_name:
            raise HTTPException(status_code=422, detail="Could not resolve an account holder name for those bank details.")
        user.kora_payout_type = "bank_account"
        user.kora_bank_code = str(resolved.get("bank_code") or bank_code).strip()
        user.kora_bank_name = str(resolved.get("bank_name") or bank_name or "").strip() or None
        user.kora_account_number = str(resolved.get("account_number") or account_number).strip()
        user.kora_account_name = resolved_name
        user.kora_bank_country = country
        user.kora_currency = cur
        user.kora_mobile_operator = None
        user.kora_mobile_number = None
    else:
        if not mobile_operator or not mobile_number:
            raise HTTPException(status_code=400, detail="Select a mobile money operator and enter the phone number.")
        try:
            resolved = await kora.resolve_mobile_money(
                operator=mobile_operator,
                mobile_number=mobile_number,
                currency=country,
            )
        except kora.KoraError as exc:
            raise _http_from_kora(exc, "verify that mobile money wallet") from exc
        resolved_name = (resolved.get("account_name") or resolved.get("customer_name") or "").strip()
        if not resolved_name:
            raise HTTPException(status_code=422, detail="Could not verify that mobile money wallet.")
        user.kora_payout_type = "mobile_money"
        user.kora_mobile_operator = mobile_operator.strip()
        user.kora_mobile_number = mobile_number.strip()
        user.kora_account_name = resolved_name
        user.kora_bank_country = country
        user.kora_currency = cur
        user.kora_bank_code = None
        user.kora_bank_name = None
        user.kora_account_number = None

    user.kora_payout_verified = True
    user.kora_payout_verified_at = datetime.now(timezone.utc)
    await db.flush()
    return user


# ── Checkout Init (Client Modal) ──────────────────────────────────────────────

async def start_checkout(
    db: AsyncSession,
    job: Job,
    client: User,
    provider: User,
    *,
    submitted_amount: Optional[Decimal] = None,
    notification_url: Optional[str] = None,
) -> Dict[str, Any]:
    """Prepare modal checkout for ``job`` using authoritative ``job.price``."""
    _require_kora_secret()
    if job.status not in ("assigned", "funded"):
        raise HTTPException(status_code=400, detail="Job must be assigned before funding")
    if job.status == "funded" and (job.kora_charge_ref or job.kora_payment_status == "success"):
        raise HTTPException(status_code=409, detail="This job is already funded.")
    if await has_milestone_escrow(db, job):
        raise HTTPException(
            status_code=409,
            detail="This job is paid in stages — fund its next milestone instead of the whole job.",
        )

    authoritative = _q(job.price)
    if authoritative <= _ZERO:
        raise HTTPException(status_code=400, detail="Set an agreed job price before funding.")

    # Never trust client-submitted amounts; log mismatches while keeping job.price.
    if submitted_amount is not None:
        client_amt = _q(submitted_amount)
        if client_amt != authoritative:
            logger.warning(
                "[kora] amount tampering / mismatch on checkout: job=%s submitted=%s expected=%s; using job record",
                job.id,
                client_amt,
                authoritative,
            )

    if job.kora_reference and job.kora_amount == authoritative and job.kora_payment_status == "pending":
        ref = job.kora_reference
    else:
        ref = f"gigr-job-{job.id.hex[:12]}-{uuid.uuid4().hex[:8]}"
        job.payment_rail = RAIL_KORA
        job.kora_reference = ref
        job.kora_amount = authoritative
        job.kora_currency = CURRENCY
        job.kora_payment_status = "pending"
        await record_event(
            db,
            kind="order_created",
            job_id=job.id,
            user_id=client.id,
            kora_reference=ref,
            amount=authoritative,
            currency=CURRENCY,
            status_text="PENDING",
            detail=f'Kora checkout prepared for "{job.title}"',
        )

    await db.flush()
    return {
        "mode": "modal",
        "rail": RAIL_KORA,
        "job_id": str(job.id),
        "reference": ref,
        "amount": float(authoritative),
        "currency": CURRENCY,
        "public_key": (settings.KORA_PUBLIC_KEY or "").strip() or None,
        "customer": {
            "name": client.display_name or client.email,
            "email": client.email,
        },
        "notification_url": notification_url,
        "provider_payout_verified": is_beneficiary_verified(provider),
        "metadata": {"job_id": str(job.id)},
    }


async def start_milestone_checkout(
    db: AsyncSession,
    job: Job,
    milestone: JobMilestone,
    client: User,
    provider: User,
    *,
    submitted_amount: Optional[Decimal] = None,
    notification_url: Optional[str] = None,
) -> Dict[str, Any]:
    """Prepare modal checkout for one milestone using authoritative ``milestone.amount``."""
    _require_kora_secret()
    if job.status not in ("assigned", "funded", "in_progress"):
        raise HTTPException(status_code=400, detail="Job must be assigned before funding a milestone")
    if milestone.status != "pending" or milestone.kora_charge_ref:
        raise HTTPException(status_code=409, detail=f'Milestone "{milestone.title}" is already {milestone.status}.')

    authoritative = _q(milestone.amount)
    if authoritative <= _ZERO:
        raise HTTPException(status_code=400, detail="Milestone amount must be greater than zero.")

    if submitted_amount is not None:
        client_amt = _q(submitted_amount)
        if client_amt != authoritative:
            logger.warning(
                "[kora] milestone amount mismatch: job=%s milestone=%s submitted=%s expected=%s; using milestone record",
                job.id,
                milestone.id,
                client_amt,
                authoritative,
            )

    if milestone.kora_reference and milestone.kora_amount == authoritative:
        ref = milestone.kora_reference
    else:
        ref = f"gigr-ms-{milestone.id.hex[:12]}-{uuid.uuid4().hex[:8]}"
        job.payment_rail = RAIL_KORA
        milestone.kora_reference = ref
        milestone.kora_amount = authoritative
        await record_event(
            db,
            kind="order_created",
            job_id=job.id,
            user_id=client.id,
            kora_reference=ref,
            amount=authoritative,
            currency=CURRENCY,
            status_text="PENDING",
            detail=f'Kora milestone checkout "{milestone.title}"',
        )

    await db.flush()
    return {
        "mode": "modal",
        "rail": RAIL_KORA,
        "job_id": str(job.id),
        "milestone_id": str(milestone.id),
        "reference": ref,
        "amount": float(authoritative),
        "currency": CURRENCY,
        "public_key": (settings.KORA_PUBLIC_KEY or "").strip() or None,
        "customer": {
            "name": client.display_name or client.email,
            "email": client.email,
        },
        "notification_url": notification_url,
        "provider_payout_verified": is_beneficiary_verified(provider),
        "metadata": {"job_id": str(job.id), "milestone_id": str(milestone.id)},
    }


# ── Webhooks ──────────────────────────────────────────────────────────────────

async def _find_target_for_reference(
    db: AsyncSession,
    payment_ref: Optional[str],
    metadata: Optional[Dict[str, Any]],
) -> tuple[Optional[Job], Optional[JobMilestone]]:
    if payment_ref:
        ms = (
            await db.execute(select(JobMilestone).where(JobMilestone.kora_reference == payment_ref))
        ).scalar_one_or_none()
        if ms:
            job = (await db.execute(select(Job).where(Job.id == ms.job_id))).scalar_one_or_none()
            return job, ms
        job = (await db.execute(select(Job).where(Job.kora_reference == payment_ref))).scalar_one_or_none()
        if job:
            return job, None

    meta = metadata or {}
    if meta.get("milestone_id"):
        try:
            ms_uuid = uuid.UUID(str(meta["milestone_id"]))
            ms = (await db.execute(select(JobMilestone).where(JobMilestone.id == ms_uuid))).scalar_one_or_none()
            if ms:
                job = (await db.execute(select(Job).where(Job.id == ms.job_id))).scalar_one_or_none()
                return job, ms
        except (ValueError, TypeError):
            pass
    if meta.get("job_id"):
        try:
            job_uuid = uuid.UUID(str(meta["job_id"]))
            job = (await db.execute(select(Job).where(Job.id == job_uuid))).scalar_one_or_none()
            return job, None
        except (ValueError, TypeError):
            pass
    return None, None


async def handle_webhook_event(db: AsyncSession, event: Dict[str, Any]) -> str:
    """Process a signature-verified Kora webhook event idempotently.

    Handles:
      * ``charge.success`` with ``transaction_status`` of ``success``, ``underpaid``, or ``overpaid``
      * ``charge.failed``
      * ``transfer.success`` / ``transfer.failed``
      * ``refund.success`` / ``refund.failed``
    """
    event_type = str(event.get("event") or event.get("type") or "").strip().lower()
    data = event.get("data") or {}
    if not isinstance(data, dict):
        return "ignored"

    kora_ref = str(data.get("reference") or "").strip()
    payment_ref = str(data.get("payment_reference") or kora_ref or "").strip()
    event_key = f"{event_type}:{kora_ref or payment_ref}" if (event_type and (kora_ref or payment_ref)) else None

    if event_key:
        seen = (
            await db.execute(select(PaymentEvent.id).where(PaymentEvent.kora_event_key == event_key))
        ).first()
        if seen:
            return "duplicate"

    job: Optional[Job] = None
    ms: Optional[JobMilestone] = None
    outcome = "ignored"
    currency = str(data.get("currency") or CURRENCY).upper()

    if event_type == "charge.success":
        job, ms = await _find_target_for_reference(db, payment_ref, data.get("metadata"))
        if job:
            tx_status = str(data.get("transaction_status") or data.get("status") or "success").strip().lower()
            received = _q(data.get("amount"))
            expected = _q((ms.kora_amount or ms.amount) if ms else (job.kora_amount or job.price))
            # Parse fee strictly for ledger sanity (never raw string addition).
            _ = _q(data.get("fee")) if data.get("fee") is not None else _ZERO

            if tx_status == "underpaid" or received < expected:
                shortfall = max(_ZERO, expected - received)
                logger.warning(
                    "[kora] underpaid payment job=%s expected=%s received=%s shortfall=%s",
                    job.id,
                    expected,
                    received,
                    shortfall,
                )
                job.payment_rail = RAIL_KORA
                job.kora_payment_status = "underpaid"
                outcome = "underpaid"
                await record_event(
                    db,
                    kind="failed",
                    job_id=job.id,
                    user_id=job.client_id,
                    kora_reference=kora_ref or payment_ref,
                    amount=received,
                    currency=currency,
                    status_text="UNDERPAID",
                    detail=f"Underpaid: received {received} {currency}, expected {expected} {currency}. Job stays assigned.",
                )
                await create_notification(
                    db,
                    user_id=job.client_id,
                    title="Payment Underpaid",
                    message=(
                        f'Your payment for "{job.title}" was {received} {currency} instead of {expected} {currency}. '
                        f"Top up or retry before work starts."
                    ),
                    link="/dashboard/activity",
                    type="payment",
                )
            elif tx_status == "overpaid" or received > expected:
                excess = received - expected
                logger.warning(
                    "[kora] overpaid payment job=%s expected=%s received=%s excess=%s",
                    job.id,
                    expected,
                    received,
                    excess,
                )
                await _apply_charge_funded(
                    db,
                    job,
                    ms,
                    kora_ref=kora_ref or payment_ref,
                    held_amount=expected,
                    currency=currency,
                    payment_status="overpaid",
                    detail=f"Captured {expected} {currency} (overpaid by {excess} {currency}; refund/credit due)",
                )
                await create_notification(
                    db,
                    user_id=job.client_id,
                    title="Payment Overpaid",
                    message=(
                        f'You sent {received} {currency} for "{job.title}" ({expected} {currency} needed). '
                        f"Your escrow is funded and {excess} {currency} overpayment is flagged for credit/refund."
                    ),
                    link="/dashboard/activity",
                    type="payment",
                )
                outcome = "overpaid"
            elif tx_status == "success":
                await _apply_charge_funded(
                    db,
                    job,
                    ms,
                    kora_ref=kora_ref or payment_ref,
                    held_amount=expected,
                    currency=currency,
                    payment_status="success",
                    detail=f"{expected} {currency} collected into Gigr Kora balance",
                )
                outcome = "milestone_funded" if ms else "funded"

    elif event_type == "charge.failed":
        job, _ = await _find_target_for_reference(db, payment_ref, data.get("metadata"))
        if job:
            job.payment_rail = RAIL_KORA
            job.kora_payment_status = "failed"
            outcome = "charge_failed"
            await record_event(
                db,
                kind="failed",
                job_id=job.id,
                user_id=job.client_id,
                kora_reference=kora_ref or payment_ref,
                amount=_q(data.get("amount")) if data.get("amount") is not None else None,
                currency=currency,
                status_text="FAILED",
                detail=f'Charge failed for "{job.title}"',
            )
            await create_notification(
                db,
                user_id=job.client_id,
                title="Payment Failed",
                message=f'Your Kora payment for "{job.title}" did not go through. Open the job to try again.',
                link="/dashboard/activity",
                type="payment",
            )

    elif event_type in ("transfer.success", "transfer.failed"):
        target_ref = kora_ref or payment_ref
        if target_ref:
            job = (
                await db.execute(select(Job).where(Job.kora_payout_reference == target_ref))
            ).scalar_one_or_none()
            if not job:
                ms = (
                    await db.execute(select(JobMilestone).where(JobMilestone.kora_payout_reference == target_ref))
                ).scalar_one_or_none()
                if ms:
                    job = (await db.execute(select(Job).where(Job.id == ms.job_id))).scalar_one_or_none()
        new_status = "success" if event_type == "transfer.success" else "failed"
        if job:
            if ms:
                ms.kora_payout_status = new_status
            else:
                job.kora_payout_status = new_status
            outcome = f"payout_{new_status}"
            if new_status == "failed" and job.provider_id:
                await create_notification(
                    db,
                    user_id=job.provider_id,
                    title="Payout needs attention",
                    message=f'Your Kora payout for "{job.title}" failed. Check your verified payout account in Profile.',
                    link="/dashboard/profile",
                    type="payment",
                )

    elif event_type in ("refund.success", "refund.failed"):
        job, ms = await _find_target_for_reference(db, payment_ref, data.get("metadata"))
        if job:
            outcome = event_type.replace(".", "_")

    try:
        await record_event(
            db,
            kind="webhook",
            job_id=job.id if job else None,
            kora_reference=kora_ref or payment_ref or None,
            kora_event_key=event_key,
            currency=currency,
            status_text=event_type,
            detail=outcome,
            raw={"event": event_type, "reference": kora_ref, "payment_reference": payment_ref},
        )
    except IntegrityError:
        await db.rollback()
        return "duplicate"

    return outcome


async def _apply_charge_funded(
    db: AsyncSession,
    job: Job,
    ms: Optional[JobMilestone],
    *,
    kora_ref: str,
    held_amount: Decimal,
    currency: str,
    payment_status: str,
    detail: str,
) -> None:
    if ms:
        already = ms.kora_charge_ref == kora_ref and ms.status == "funded"
        job.payment_rail = RAIL_KORA
        ms.kora_charge_ref = kora_ref
        ms.kora_amount = held_amount
        ms.escrow_address = f"kora:{kora_ref}"
        ms.status = "funded"
        ms.funded_at = ms.funded_at or datetime.now(timezone.utc)
        if job.status == "assigned":
            job.status = "funded"
        if already:
            return
        await record_event(
            db,
            kind="captured",
            job_id=job.id,
            user_id=job.client_id,
            kora_reference=kora_ref,
            amount=held_amount,
            currency=currency,
            status_text="COMPLETED",
            detail=detail,
        )
        if job.provider_id:
            await create_notification(
                db,
                user_id=job.provider_id,
                title="Milestone Funded",
                message=f'Milestone "{ms.title}" for "{job.title}" is funded ({held_amount} {currency}). You can begin!',
                link=f"/dashboard/messages?jobId={job.id}",
                type="payment",
            )
        return

    already = job.kora_charge_ref == kora_ref and job.status == "funded"
    job.payment_rail = RAIL_KORA
    job.kora_charge_ref = kora_ref
    job.kora_amount = held_amount
    job.kora_currency = currency
    job.kora_payment_status = payment_status
    job.escrow_address = f"kora:{kora_ref}"
    job.status = "funded"
    if already:
        return
    await record_event(
        db,
        kind="captured",
        job_id=job.id,
        user_id=job.client_id,
        kora_reference=kora_ref,
        amount=held_amount,
        currency=currency,
        status_text="COMPLETED",
        detail=detail,
    )
    if job.provider_id:
        await create_notification(
            db,
            user_id=job.provider_id,
            title="Escrow Funded",
            message=f'The client funded "{job.title}" ({held_amount} {currency}). You can begin working!',
            link=f"/dashboard/jobs?jobId={job.id}",
            type="payment",
            tag=f"job:{job.id}",
            event_key=f"kora-funded:{job.id}:{kora_ref}",
            actions=[
                {
                    "action": "mark_complete",
                    "kind": "execute",
                    "title": "Mark complete",
                    "job_id": str(job.id),
                },
                {
                    "action": "open",
                    "kind": "open",
                    "title": "Open job",
                },
            ],
            extra_data={"job_id": str(job.id)},
        )


# ── Payout / Release ──────────────────────────────────────────────────────────

async def _disburse_to_provider(
    db: AsyncSession,
    job: Job,
    provider: User,
    amount: Decimal,
    *,
    note: str,
    ref_prefix: str,
    marker: str,
    currency: str,
) -> tuple[str, str]:
    require_verified_beneficiary(provider)
    _require_kora_secret()

    counted = PaymentEvent.detail.like(f"{marker}%")
    if marker == "kora_payout:":
        counted = counted & ~PaymentEvent.detail.like("kora_payout:ms:%")
    attempts = (
        await db.execute(
            select(func.count(PaymentEvent.id)).where(
                PaymentEvent.job_id == job.id,
                PaymentEvent.rail == RAIL_KORA,
                PaymentEvent.kind.in_(("payout_sent", "failed")),
                counted,
            )
        )
    ).scalar() or 0

    payout_ref = f"payout-{ref_prefix}-{attempts}"
    dest_type = provider.kora_payout_type or "bank_account"
    try:
        res = await kora.disburse_payout(
            reference=payout_ref,
            destination_type=dest_type,
            amount=amount,
            currency=currency,
            narration=note,
            customer_name=provider.kora_account_name or provider.display_name,
            bank_code=provider.kora_bank_code,
            account_number=provider.kora_account_number,
            bank_country=provider.kora_bank_country or "NG",
            mobile_operator=provider.kora_mobile_operator,
            mobile_number=provider.kora_mobile_number,
        )
    except kora.KoraError as exc:
        await record_event(
            db,
            kind="failed",
            job_id=job.id,
            user_id=job.provider_id,
            kora_reference=payout_ref,
            amount=amount,
            currency=currency,
            status_text="PAYOUT_FAILED",
            detail=f"{marker} {exc.message}"[:500],
        )
        await db.commit()
        raise _http_from_kora(exc, "send the payout") from exc

    data = dict(res.get("data") or {})
    payout_status = str(data.get("status") or "processing").lower()
    actual_ref = str(data.get("reference") or payout_ref)
    await record_event(
        db,
        kind="payout_sent",
        job_id=job.id,
        user_id=job.provider_id,
        kora_reference=actual_ref,
        amount=amount,
        currency=currency,
        status_text=payout_status.upper(),
        detail=f"{marker} {amount} {currency} to {provider.kora_account_name or provider.display_name}",
    )
    return actual_ref, payout_status


async def release_to_provider(db: AsyncSession, job: Job, *, reason: str = "released") -> Dict[str, Any]:
    """Pay out held Kora balance to the verified provider on completion/release."""
    if job.kora_payout_reference and (job.kora_payout_status or "").lower() != "failed":
        return payment_summary(job)
    if await has_milestone_escrow(db, job):
        return await _settle_milestones(db, job, "release", reason=reason)
    if not (job.kora_charge_ref or job.kora_payment_status in ("success", "overpaid")):
        raise HTTPException(status_code=400, detail="There is no collected Kora payment for this job.")

    provider = await get_user_by_id(db, job.provider_id)
    if not provider:
        raise HTTPException(status_code=404, detail="Provider not found")
    require_verified_beneficiary(provider)

    gross = _q(job.kora_amount or job.price)
    net = gross - platform_fee(gross)
    cur = job.kora_currency or CURRENCY
    ref, p_status = await _disburse_to_provider(
        db,
        job,
        provider,
        net,
        note=f'Gigr job "{job.title}" payment ({reason})',
        ref_prefix=job.id.hex[:12],
        marker="kora_payout:",
        currency=cur,
    )
    job.kora_payout_reference = ref
    job.kora_payout_status = p_status
    job.status = "completed"
    await create_notification(
        db,
        user_id=provider.id,
        title="Payment Released",
        message=f'{net} {cur} for "{job.title}" is being sent to your verified Kora payout account.',
        link="/dashboard/activity",
        type="payment",
    )
    return payment_summary(job)


async def release_milestone(
    db: AsyncSession,
    job: Job,
    ms: JobMilestone,
    *,
    reason: str = "released",
) -> JobMilestone:
    if ms.kora_payout_reference and (ms.kora_payout_status or "").lower() != "failed":
        return ms
    if not milestone_held(ms):
        raise HTTPException(status_code=400, detail=f"Milestone is not in funded state (status={ms.status})")
    provider = await get_user_by_id(db, job.provider_id)
    if not provider:
        raise HTTPException(status_code=404, detail="Provider not found")
    require_verified_beneficiary(provider)

    gross = _q(ms.kora_amount or ms.amount)
    net = gross - platform_fee(gross)
    cur = job.kora_currency or CURRENCY
    ref, p_status = await _disburse_to_provider(
        db,
        job,
        provider,
        net,
        note=f'Milestone "{ms.title}" for "{job.title}" ({reason})',
        ref_prefix=f"ms-{ms.id.hex[:10]}",
        marker=f"kora_payout:ms:{ms.id.hex}:",
        currency=cur,
    )
    ms.kora_payout_reference = ref
    ms.kora_payout_status = p_status
    ms.status = "released"
    ms.released_at = datetime.now(timezone.utc)

    all_ms = await milestones_of(db, job)
    total_released = sum(_q(m.kora_amount or m.amount) for m in all_ms if m.status == "released")
    job_price = _q(job.price or 0)
    if all_ms and all(m.status == "released" for m in all_ms) and (job_price <= 0 or total_released >= job_price):
        job.status = "completed"

    await create_notification(
        db,
        user_id=provider.id,
        title="Milestone Released",
        message=f'{net} {cur} for milestone "{ms.title}" is being sent to your verified payout account.',
        link="/dashboard/activity",
        type="payment",
    )
    return ms


async def _settle_milestones(
    db: AsyncSession,
    job: Job,
    action: str,
    *,
    reason: str = "",
    provider_percent: Optional[int] = None,
) -> Dict[str, Any]:
    held = [m for m in await milestones_of(db, job) if milestone_held(m)]
    if action == "split" and not held:
        raise HTTPException(status_code=400, detail="There is no held Kora milestone balance for this job.")
    if action == "release":
        for ms in held:
            await release_milestone(db, job, ms, reason=reason)
        return payment_summary(job)
    if action == "refund":
        for ms in held:
            amt = _q(ms.kora_amount or ms.amount)
            ms.status = "refunded"
            await record_event(
                db,
                kind="refunded",
                job_id=job.id,
                user_id=job.client_id,
                kora_reference=ms.kora_charge_ref or ms.kora_reference,
                amount=amt,
                currency=job.kora_currency or CURRENCY,
                status_text="REFUNDED",
                detail=f'Milestone "{ms.title}" refunded ({reason})',
            )
        job.status = "cancelled"
        return payment_summary(job)

    # split
    provider = await get_user_by_id(db, job.provider_id)
    if not provider:
        raise HTTPException(status_code=404, detail="Provider not found")
    for ms in held:
        gross = _q(ms.kora_amount or ms.amount)
        provider_share = _q(gross * Decimal(provider_percent or 50) / Decimal(100))
        client_share = gross - provider_share
        net = provider_share - platform_fee(provider_share)
        if net > _ZERO:
            ref, p_status = await _disburse_to_provider(
                db,
                job,
                provider,
                net,
                note=f'Dispute settlement milestone "{ms.title}" ({provider_percent}%)',
                ref_prefix=f"mss-{ms.id.hex[:8]}",
                marker=f"kora_payout:ms:{ms.id.hex}:",
                currency=job.kora_currency or CURRENCY,
            )
            ms.kora_payout_reference = ref
            ms.kora_payout_status = p_status
            ms.status = "released"
        if client_share > _ZERO:
            await record_event(
                db,
                kind="refunded",
                job_id=job.id,
                user_id=job.client_id,
                kora_reference=ms.kora_charge_ref or ms.kora_reference,
                amount=client_share,
                currency=job.kora_currency or CURRENCY,
                status_text="SPLIT_REFUND",
                detail=f'Dispute split refund ({client_share} {job.kora_currency or CURRENCY}) for "{ms.title}"',
            )
    job.status = "completed"
    return payment_summary(job)


async def refund_to_client(db: AsyncSession, job: Job, *, reason: str = "cancelled") -> Dict[str, Any]:
    """Cancel and mark collected Kora balance as refunded on Gigr's ledger."""
    if await has_milestone_escrow(db, job):
        return await _settle_milestones(db, job, "refund", reason=reason)
    if job.kora_payout_reference and (job.kora_payout_status or "").lower() != "failed":
        raise HTTPException(status_code=409, detail="Escrow has already been paid out to the provider.")

    amt = _q(job.kora_amount or job.price or 0)
    if job.kora_charge_ref and job.status != "cancelled":
        await record_event(
            db,
            kind="refunded",
            job_id=job.id,
            user_id=job.client_id,
            kora_reference=job.kora_charge_ref,
            amount=amt,
            currency=job.kora_currency or CURRENCY,
            status_text="REFUNDED",
            detail=f'Balance released back to client ledger ({reason})',
        )
        await create_notification(
            db,
            user_id=job.client_id,
            title="Payment Refunded",
            message=f'Your held balance for "{job.title}" ({amt} {job.kora_currency or CURRENCY}) has been marked for refund ({reason}).',
            link="/dashboard/activity",
            type="payment",
        )
    job.status = "cancelled"
    return payment_summary(job)


async def refund_for_amendment(db: AsyncSession, job: Job) -> Dict[str, Any]:
    """Void an existing held Kora single-job balance on scope price change."""
    if not job.kora_charge_ref:
        return payment_summary(job)
    amt = _q(job.kora_amount or job.price or 0)
    await record_event(
        db,
        kind="refunded",
        job_id=job.id,
        user_id=job.client_id,
        kora_reference=job.kora_charge_ref,
        amount=amt,
        currency=job.kora_currency or CURRENCY,
        status_text="AMENDMENT_VOID",
        detail="Price amended: prior hold credited back to client",
    )
    job.kora_reference = None
    job.kora_charge_ref = None
    job.kora_amount = None
    job.kora_payment_status = None
    job.escrow_address = None
    return payment_summary(job)


async def split_escrow(db: AsyncSession, job: Job, provider_percent: int) -> Dict[str, Any]:
    """Dispute settlement: disburse provider's share via Kora and record client's refund share."""
    if await has_milestone_escrow(db, job):
        return await _settle_milestones(db, job, "split", provider_percent=provider_percent)
    if not job.kora_charge_ref:
        raise HTTPException(status_code=400, detail="There is no held Kora payment for this job.")
    if job.kora_payout_reference and (job.kora_payout_status or "").lower() != "failed":
        raise HTTPException(status_code=409, detail="This payment has already been settled.")

    provider = await get_user_by_id(db, job.provider_id)
    if not provider:
        raise HTTPException(status_code=404, detail="Provider not found")

    gross = _q(job.kora_amount or job.price)
    cur = job.kora_currency or CURRENCY
    provider_share = _q(gross * Decimal(provider_percent) / Decimal(100))
    client_share = gross - provider_share
    net = provider_share - platform_fee(provider_share)

    if net > _ZERO:
        ref, p_status = await _disburse_to_provider(
            db,
            job,
            provider,
            net,
            note=f'Dispute settlement for "{job.title}" ({provider_percent}%)',
            ref_prefix=f"spl-{job.id.hex[:8]}",
            marker="kora_payout:",
            currency=cur,
        )
        job.kora_payout_reference = ref
        job.kora_payout_status = p_status

    if client_share > _ZERO:
        await record_event(
            db,
            kind="refunded",
            job_id=job.id,
            user_id=job.client_id,
            kora_reference=job.kora_charge_ref,
            amount=client_share,
            currency=cur,
            status_text="SPLIT_REFUND",
            detail=f"Dispute split refund ({client_share} {cur})",
        )

    job.status = "completed"
    return payment_summary(job)
