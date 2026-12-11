"""Tool-calling registry for the Gigr agent.

The agent used to be a one-shot intent parser: a command was classified into a
single bucket and handled once, so anything requiring more than one step
("find a plumber near me under 10k and check my open jobs") was impossible.

This module gives the model real, typed tools backed by the actual database, a
grounded snapshot of who the user is, and a bounded loop that can chain calls —
so the agent can look things up, act, and then explain what it did.

Every tool returns a compact, JSON-serialisable dict. Results are deliberately
trimmed: they go straight back into the model's context window.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any, Awaitable, Callable, Dict, List, Optional
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models.category import Category
from ..models.job import Job
from ..models.service import ServiceListing
from ..core.config import settings
from ..core.rail import current_rail as _rail_now
from ..models.user import User
from . import groq_client

logger = logging.getLogger(__name__)

# Print only the assistant's own words here; the model may add more.
MAX_STEPS = 4
_MAX_RESULTS = 5
_DESC_CHARS = 180


# ── Small helpers ─────────────────────────────────────────────────────────────

def norm_words(text: str) -> set[str]:
    """Lowercase word set with light suffix stripping ("Plumber" → "plumb")."""
    words: set[str] = set()
    for word in re.findall(r"[a-z]{3,}", (text or "").lower()):
        for suffix in ("ings", "ing", "ers", "er", "es", "s"):
            if len(word) > len(suffix) + 2 and word.endswith(suffix):
                word = word[: -len(suffix)]
                break
        words.add(word)
    return words


async def pick_category(db: AsyncSession, text: str) -> Optional[Category]:
    """Best-effort category match. Returns None when nothing matches confidently.

    Shared with the posting handlers in ``endpoints/ai.py`` — this used to be
    ``select(Category).limit(1)`` (literally the first row in the table), so
    every AI-created listing landed in an arbitrary category.
    """
    categories = (await db.execute(select(Category))).scalars().all()
    if not categories:
        return None

    haystack = (text or "").lower()
    text_words = norm_words(text)
    best: Optional[Category] = None
    best_score = 0.0
    for category in categories:
        name = (category.name or "").strip()
        if not name:
            continue
        if name.lower() in haystack:
            score = 3.0
        else:
            score = float(len(text_words & norm_words(name)))
        if score > best_score:
            best, best_score = category, score
    return best if best_score >= 1.0 else None


def _trim(text: Optional[str], limit: int = _DESC_CHARS) -> str:
    clean = (text or "").strip().replace("\n", " ")
    return clean[:limit] + ("…" if len(clean) > limit else "")


def _service_card(service: ServiceListing) -> Dict[str, Any]:
    p = float(service.price) if getattr(service, "price", None) is not None else None
    min_p = float(service.min_price) if getattr(service, "min_price", None) is not None else None
    max_p = float(service.max_price) if getattr(service, "max_price", None) is not None else None
    if p is not None and p > 0:
        price_display = f"₦{p:,.0f}"
    elif min_p is not None and max_p is not None and min_p > 0 and max_p > 0:
        price_display = f"₦{min_p:,.0f} - ₦{max_p:,.0f}"
    elif min_p is not None and min_p > 0:
        price_display = f"From ₦{min_p:,.0f}"
    elif max_p is not None and max_p > 0:
        price_display = f"Up to ₦{max_p:,.0f}"
    else:
        price_display = "Negotiable"

    return {
        "id": str(service.id),
        "title": service.title,
        "price": p or min_p or 0.0,
        "min_price": min_p,
        "max_price": max_p,
        "price_display": price_display,
        "description": _trim(service.description),
        "distance_km": getattr(service, "distance_km", None),
        "provider_id": str(service.provider_id),
    }


def _job_card(job: Job) -> Dict[str, Any]:
    p = float(job.price) if getattr(job, "price", None) is not None else None
    min_p = float(job.min_price) if getattr(job, "min_price", None) is not None else None
    max_p = float(job.max_price) if getattr(job, "max_price", None) is not None else None
    if p is not None and p > 0:
        price_display = f"₦{p:,.0f}"
    elif min_p is not None and max_p is not None and min_p > 0 and max_p > 0:
        price_display = f"₦{min_p:,.0f} - ₦{max_p:,.0f}"
    elif min_p is not None and min_p > 0:
        price_display = f"From ₦{min_p:,.0f}"
    elif max_p is not None and max_p > 0:
        price_display = f"Up to ₦{max_p:,.0f}"
    else:
        price_display = "Negotiable"

    return {
        "id": str(job.id),
        "title": job.title,
        "price": p or min_p or 0.0,
        "min_price": min_p,
        "max_price": max_p,
        "price_display": price_display,
        "status": job.status,
        "description": _trim(job.description),
        "distance_km": getattr(job, "distance_km", None),
        "is_mine": None,  # filled by the caller when relevant
    }


import math


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    earth_radius_km = 6371.0
    delta_lat = math.radians(lat2 - lat1)
    delta_lng = math.radians(lng2 - lng1)
    arc = (
        math.sin(delta_lat / 2) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(delta_lng / 2) ** 2
    )
    chord = 2 * math.atan2(math.sqrt(arc), math.sqrt(1 - arc))
    return earth_radius_km * chord


def _user_location(user: User) -> Optional[Dict[str, float]]:
    lat, lng = getattr(user, "location_lat", None), getattr(user, "location_lng", None)
    if lat is None or lng is None:
        return None
    return {"lat": float(lat), "lng": float(lng)}


def _error(message: str) -> Dict[str, Any]:
    return {"ok": False, "error": message}


# ── Tool implementations ──────────────────────────────────────────────────────

async def _tool_search_services(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from ..crud.service import get_services_nearby, search_services_by_text

    search_query = str(args.get("query") or "").strip()
    price_ceiling = args.get("max_price")
    search_radius_raw = args.get("radius_km")
    is_unlimited = search_radius_raw is not None and float(search_radius_raw) == 0
    search_radius_km = 0.0 if is_unlimited else (float(search_radius_raw) if search_radius_raw is not None else 10.0)
    user_coords = _user_location(user)

    candidate_services = []
    if search_query:
        candidates = await search_services_by_text(db, search_query, limit=30)
        candidate_services = [s for s in candidates if str(s.provider_id) != str(user.id)]
        if not candidate_services:
            query_lower = search_query.lower()
            from ..api.v1.endpoints.ai import RELATED_SERVICE_CATEGORIES
            for cat_key, alt_terms in RELATED_SERVICE_CATEGORIES.items():
                if cat_key in query_lower or any(t in query_lower for t in alt_terms):
                    from ..core.text_search import has_specific_tokens, tokenize_query
                    for alt in alt_terms:
                        if alt.lower() != query_lower and has_specific_tokens(tokenize_query(alt)):
                            more_candidates = await search_services_by_text(db, alt, limit=20)
                            candidate_services.extend([s for s in more_candidates if str(s.provider_id) != str(user.id)])
                            if candidate_services:
                                break
                    if candidate_services:
                        break
    elif user_coords:
        candidates = await get_services_nearby(
            db, user_coords["lat"], user_coords["lng"], radius_km=search_radius_km, limit=15
        )
        candidate_services = [s for s in candidates if str(s.provider_id) != str(user.id)]
    else:
        candidates = await search_services_by_text(db, "service", limit=15)
        candidate_services = [s for s in candidates if str(s.provider_id) != str(user.id)]

    if user_coords:
        for candidate in candidate_services:
            if candidate.latitude is not None and candidate.longitude is not None:
                candidate.distance_km = round(
                    _haversine_km(
                        user_coords["lat"],
                        user_coords["lng"],
                        float(candidate.latitude),
                        float(candidate.longitude),
                    ),
                    1,
                )
            else:
                candidate.distance_km = None

        def _tool_svc_rank(s):
            p = float(s.price) if getattr(s, "price", None) is not None else None
            min_p = float(s.min_price) if getattr(s, "min_price", None) is not None else None
            max_p = float(s.max_price) if getattr(s, "max_price", None) is not None else None
            if (p is not None and p > 0) or (min_p is not None and min_p > 0 and max_p is not None and max_p > 0):
                pricing_tier = 0
            elif (min_p is not None and min_p > 0) or (max_p is not None and max_p > 0):
                pricing_tier = 1
            else:
                pricing_tier = 2  # Penalize missing pricing to the bottom
            return (
                -getattr(s, "search_relevance", 0),
                pricing_tier,
                s.distance_km if s.distance_km is not None else 99999.0,
            )

        candidate_services.sort(key=_tool_svc_rank)

    nearby_matches = [
        s for s in candidate_services
        if is_unlimited or (s.distance_km is not None and s.distance_km <= search_radius_km)
    ] if user_coords else candidate_services

    active_matches = nearby_matches if nearby_matches else candidate_services

    if price_ceiling is not None:
        try:
            budget_matches = [
                s for s in active_matches
                if (getattr(s, "price", None) is not None and float(s.price) <= float(price_ceiling))
                or (getattr(s, "min_price", None) is not None and float(s.min_price) <= float(price_ceiling))
                or (getattr(s, "price", None) is None and getattr(s, "min_price", None) is None)
            ]
            if budget_matches:
                active_matches = budget_matches
        except (TypeError, ValueError):
            pass

    cards = [_service_card(s) for s in active_matches[:_MAX_RESULTS]]
    outside_note = None
    if user_coords and not is_unlimited and not nearby_matches and candidate_services:
        nearest_distance = candidate_services[0].distance_km
        distance_label = f" ({nearest_distance:g} km away)" if nearest_distance is not None else ""
        outside_note = (
            f"None found within {search_radius_km:g} km, but recommended {len(candidate_services)} provider(s) "
            f"further away{distance_label}."
        )

    return {
        "ok": True,
        "count": len(cards),
        "total_found": len(candidate_services),
        "services": cards,
        "note": outside_note or (
            "Use request_service with a service id to open a request."
            if cards else "No matching providers found."
        ),
    }


async def _tool_search_jobs(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from ..crud.job import get_open_jobs_nearby, search_jobs_by_text

    query = str(args.get("query") or "").strip()
    min_price = args.get("min_price")
    raw_radius = args.get("radius_km")
    is_unlimited = raw_radius is not None and float(raw_radius) == 0
    radius_km = 0.0 if is_unlimited else (float(raw_radius) if raw_radius is not None else 15.0)
    location = _user_location(user)

    if location:
        jobs = await get_open_jobs_nearby(
            db, location["lat"], location["lng"], radius_km=radius_km,
            exclude_user_id=user.id, limit=25,
        )
        if not jobs and query:
            jobs = await search_jobs_by_text(db, query, limit=25)
    else:
        jobs = await search_jobs_by_text(db, query or "job", limit=25)

    jobs = [j for j in jobs if j.status == "open" and str(j.client_id) != str(user.id)]

    def _tool_job_rank(j):
        p = float(j.price) if getattr(j, "price", None) is not None else None
        min_p = float(j.min_price) if getattr(j, "min_price", None) is not None else None
        max_p = float(j.max_price) if getattr(j, "max_price", None) is not None else None
        if (p is not None and p > 0) or (min_p is not None and min_p > 0 and max_p is not None and max_p > 0):
            tier = 0
        elif (min_p is not None and min_p > 0) or (max_p is not None and max_p > 0):
            tier = 1
        else:
            tier = 2
        return (tier, getattr(j, "distance_km", 99999.0) or 99999.0)

    jobs.sort(key=_tool_job_rank)

    if min_price is not None:
        try:
            jobs = [
                j for j in jobs
                if (getattr(j, "price", None) is not None and float(j.price) >= float(min_price))
                or (getattr(j, "max_price", None) is not None and float(j.max_price) >= float(min_price))
            ]
        except (TypeError, ValueError):
            pass

    cards = [_job_card(j) for j in jobs[:_MAX_RESULTS]]
    for card in cards:
        card.pop("is_mine", None)
    return {
        "ok": True,
        "count": len(cards),
        "jobs": cards,
        "note": "Use apply_to_job with a job id to apply."
        if cards else "No matching open jobs found.",
    }


async def _tool_my_jobs(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from ..crud.job import get_jobs_by_client, get_jobs_by_provider

    as_client = await get_jobs_by_client(db, user.id, limit=10)
    as_provider = await get_jobs_by_provider(db, user.id, limit=10)

    def summarise(job: Job, role: str) -> Dict[str, Any]:
        return {
            "id": str(job.id),
            "title": job.title,
            "price": float(job.price),
            "status": job.status,
            "role": role,
        }

    return {
        "ok": True,
        "posting": [summarise(j, "client") for j in as_client[:5]],
        "working_on": [summarise(j, "provider") for j in as_provider[:5]],
        "counts": {
            "as_client": len(as_client),
            "as_provider": len(as_provider),
        },
    }


async def _tool_my_applications(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from ..crud.application import get_applications_by_applicant
    from ..crud.job import get_job_by_id

    applications = await get_applications_by_applicant(db, user.id, limit=10)
    out: List[Dict[str, Any]] = []
    for application in applications[:5]:
        job = await get_job_by_id(db, application.job_id)
        out.append({
            "job_id": str(application.job_id),
            "job_title": job.title if job else None,
            "job_status": job.status if job else None,
            "proposed_price": float(application.proposed_price) if application.proposed_price else None,
            "applied_at": application.created_at.isoformat() if application.created_at else None,
        })
    return {"ok": True, "count": len(applications), "applications": out}


async def _tool_get_wallet(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from ..core.config import settings

    from ..core.rail import current_rail
    rail = current_rail()
    if rail == "none":
        return {
            "ok": True,
            "rail": "none",
            "payment_configured": False,
            "note": "Payments are not configured on this deployment. You can still post jobs, apply, and complete work.",
        }
    if rail == "kora":
        from . import kora_escrow
        return {
            "ok": True,
            "rail": "kora",
            "currency": "NGN",
            "payout_verified": kora_escrow.is_beneficiary_verified(user),
            "payout_type": user.kora_payout_type,
            "bank_name": user.kora_bank_name,
            "account_name": user.kora_account_name,
            "note": (
                f"Kora payout account verified ({user.kora_account_name})."
                if kora_escrow.is_beneficiary_verified(user)
                else "No verified Kora bank or mobile money payout account yet. Verify one in Profile before receiving payouts."
            ),
        }
    if rail == "paypal":
        return {
            "ok": True,
            "rail": "paypal",
            "paypal_account_linked": bool(user.paypal_email),
            "note": "Payments run through PayPal escrow. A provider needs a linked PayPal account "
                    "to be paid; clients approve each escrow payment in PayPal themselves.",
        }
    if not user.wallet_public_key:
        return {
            "ok": True,
            "connected": False,
            "note": "No Solana wallet connected yet. You can connect or fund your wallet from the dashboard.",
        }

    from ..api.v1.endpoints.users import get_my_balance
    try:
        balance_res = await get_my_balance(current_user=user)
        sol_amount = balance_res.get("sol", 0.0)
        usdc_amount = balance_res.get("usdc", "0.00")
        wallet_key = user.wallet_public_key
        return {
            "ok": True,
            "connected": True,
            "wallet_public_key": wallet_key,
            "sol_balance": sol_amount,
            "usdc_balance": usdc_amount,
            "note": f"Wallet {wallet_key[:4]}...{wallet_key[-4:]} has {sol_amount} SOL and {usdc_amount} USDC. Funding and releasing escrow are manual actions in the app.",
        }
    except Exception as balance_exc:
        wallet_key = user.wallet_public_key
        return {
            "ok": True,
            "connected": True,
            "wallet_public_key": wallet_key,
            "note": f"Connected wallet: {wallet_key[:4]}...{wallet_key[-4:]} (balance check warning: {balance_exc})",
        }


async def _owned_job(db: AsyncSession, user: User, args: Dict[str, Any], *, as_client: bool):
    """Resolve ``job_id`` to a job the user may act on, or an error dict."""
    from ..crud.job import get_job_by_id

    raw = args.get("job_id")
    if not raw:
        return None, _error("job_id is required")
    try:
        job_id = UUID(str(raw))
    except (ValueError, TypeError):
        return None, _error("job_id is not a valid id")
    job = await get_job_by_id(db, job_id)
    if not job:
        return None, _error("job not found")
    if as_client and str(job.client_id) != str(user.id):
        return None, _error("only the client who posted this job can pay for it")
    if not as_client and str(user.id) not in (str(job.client_id), str(job.provider_id)):
        return None, _error("this is not the user's job")
    return job, None


async def _tool_prepare_escrow_payment(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    """Prepare Kora modal checkout or PayPal approval checkout; never charges silently."""
    from fastapi import HTTPException

    from ..crud.user import get_user_by_id
    from . import paypal_escrow, kora_escrow
    from ..core.rail import current_rail

    rail = current_rail()
    if rail == "none":
        return _error("Payments are not configured on this deployment, so escrow cannot be funded.")
    if rail not in ("kora", "paypal"):
        return _error("Kora or PayPal payments are not active on this deployment.")

    job, err = await _owned_job(db, user, args, as_client=True)
    if err:
        return err
    if not job.provider_id:
        return _error("this job has no hired provider yet — hire someone first")
    if args.get("milestone_id"):
        return await _prepare_milestone_payment(db, user, job, str(args["milestone_id"]))
    if job.status == "funded" or job.kora_charge_ref or job.paypal_capture_id:
        return {"ok": True, "already_funded": True, "job_title": job.title,
                "note": "Escrow is already funded."}
    if job.status != "assigned":
        return _error(f"job is '{job.status}'; escrow can only be funded once a provider is hired (assigned)")

    provider = await get_user_by_id(db, job.provider_id)
    if not provider:
        return _error("assigned provider was not found")

    if rail == "kora":
        try:
            checkout = await kora_escrow.start_checkout(db, job, user, provider)
            await db.commit()
        except HTTPException as exc:
            await db.rollback()
            return _error(str(exc.detail))
        recipient = provider.display_name or "the provider"
        return {
            "ok": True,
            "rail": "kora",
            "mode": "modal",
            "job_id": str(job.id),
            "job_title": job.title,
            "recipient": recipient,
            "provider_payout_verified": checkout.get("provider_payout_verified", False),
            "amount": checkout["amount"],
            "currency": checkout["currency"],
            "reference": checkout["reference"],
            "public_key": checkout.get("public_key"),
            "requires_human_approval": True,
            "note": (
                f"Prepared Kora modal checkout for {checkout['currency']} {checkout['amount']:,.2f} "
                f"to {recipient} for \"{job.title}\". Nothing has been charged yet — confirm inside "
                "the Kora payment modal to complete funding."
            ),
        }

    from ..core.rail import current_frontend_url
    base = current_frontend_url()
    try:
        checkout = await paypal_escrow.start_checkout(
            db, job, provider,
            client_id=user.id,
            return_url=f"{base}/dashboard/paypal/return?job={job.id}",
            cancel_url=f"{base}/dashboard/activity?paypal=cancelled&job={job.id}",
        )
        await db.commit()
    except HTTPException as exc:
        await db.rollback()
        return _error(str(exc.detail))

    return {
        "ok": True,
        "rail": "paypal",
        "job_id": str(job.id),
        "job_title": job.title,
        "amount": checkout["amount"],
        "currency": checkout["currency"],
        "approval_url": checkout["approval_url"],
        "requires_human_approval": True,
        "note": "Nothing has been charged. The user must open approval_url and approve the "
                "payment in PayPal; it is then held in escrow until they release it.",
    }


async def _prepare_milestone_payment(db: AsyncSession, user: User, job: Any, milestone_id: str) -> Dict[str, Any]:
    """Same human-approval checkout, scoped to one milestone of a staged job."""
    import uuid as _uuid

    from fastapi import HTTPException
    from sqlalchemy import select

    from ..core.rail import current_rail, current_frontend_url
    from ..crud.user import get_user_by_id
    from ..models.milestone import JobMilestone
    from . import paypal_escrow, kora_escrow

    try:
        ms_id = _uuid.UUID(milestone_id)
    except ValueError:
        return _error("milestone_id is not a valid id")
    milestone = (await db.execute(
        select(JobMilestone).where(JobMilestone.id == ms_id, JobMilestone.job_id == job.id)
    )).scalar_one_or_none()
    if not milestone:
        return _error("milestone not found on this job")
    if milestone.status == "funded":
        return {"ok": True, "already_funded": True, "job_title": job.title,
                "note": f'Milestone "{milestone.title}" is already funded.'}
    provider = await get_user_by_id(db, job.provider_id)
    if not provider:
        return _error("assigned provider was not found")

    if current_rail() == "kora":
        try:
            checkout = await kora_escrow.start_milestone_checkout(db, job, milestone, user, provider)
            await db.commit()
        except HTTPException as exc:
            await db.rollback()
            return _error(str(exc.detail))
        return {
            "ok": True,
            "rail": "kora",
            "mode": "modal",
            "job_id": str(job.id),
            "job_title": job.title,
            "milestone": milestone.title,
            "recipient": provider.display_name or "the provider",
            "amount": checkout["amount"],
            "currency": checkout["currency"],
            "reference": checkout["reference"],
            "public_key": checkout.get("public_key"),
            "requires_human_approval": True,
            "note": (
                f"Prepared Kora checkout for milestone \"{milestone.title}\" ({checkout['currency']} "
                f"{checkout['amount']:,.2f}). Nothing has been charged until confirmed in the modal."
            ),
        }

    base = current_frontend_url()
    try:
        checkout = await paypal_escrow.start_milestone_checkout(
            db, job, milestone, provider,
            client_id=user.id,
            return_url=f"{base}/dashboard/paypal/return?job={job.id}",
            cancel_url=f"{base}/dashboard/activity?paypal=cancelled&job={job.id}",
        )
        await db.commit()
    except HTTPException as exc:
        await db.rollback()
        return _error(str(exc.detail))
    return {
        "ok": True,
        "rail": "paypal",
        "job_id": str(job.id),
        "job_title": job.title,
        "milestone": milestone.title,
        "amount": checkout["amount"],
        "currency": checkout["currency"],
        "approval_url": checkout["approval_url"],
        "requires_human_approval": True,
        "note": "Nothing has been charged. The user must open approval_url and approve this milestone's "
                "payment in PayPal; it is then held for that stage until they release it.",
    }


async def _tool_payment_status(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from ..core.rail import current_rail
    from ..crud.user import get_user_by_id
    from . import paypal_escrow, kora_escrow

    if current_rail() == "none":
        return _error("Payments are not configured on this deployment, so there is no payment status to check.")

    job, err = await _owned_job(db, user, args, as_client=False)
    if err:
        return err
    provider = await get_user_by_id(db, job.provider_id) if job.provider_id else None
    if kora_escrow.uses_kora(job):
        summary = kora_escrow.payment_summary(job)
        provider_paid = summary.get("state") == "released"
        return {
            "ok": True,
            "job_title": job.title,
            "job_status": job.status,
            "provider_name": provider.display_name if provider else None,
            "provider_paid": provider_paid,
            "provider_payout_verified": kora_escrow.is_beneficiary_verified(provider),
            **summary,
        }
    summary = paypal_escrow.payment_summary(job)
    return {
        "ok": True,
        "job_title": job.title,
        "job_status": job.status,
        "provider_name": provider.display_name if provider else None,
        "provider_paid": summary.get("state") == "released",
        **summary,
    }


async def _tool_quote_job_payment(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    """Answer 'what is this job going to cost me' using authoritative DB prices."""
    from decimal import Decimal
    from ..core.rail import current_rail
    from ..crud.user import get_user_by_id
    from . import kora_escrow, paypal_escrow

    rail = current_rail()
    if rail == "none":
        return _error("Payments are not configured on this deployment.")
    job, err = await _owned_job(db, user, args, as_client=False)
    if err:
        return err
    provider = await get_user_by_id(db, job.provider_id) if job.provider_id else None
    if rail == "paypal":
        amt = await paypal_escrow.quote_amount(job)
        fee = paypal_escrow.platform_fee(amt)
        return {
            "ok": True,
            "rail": "paypal",
            "job_id": str(job.id),
            "job_title": job.title,
            "amount": float(amt),
            "platform_fee": float(fee),
            "total_cost": float(amt),
            "currency": "USD",
            "amount_ngn": float(job.price or 0),
            "provider_name": provider.display_name if provider else None,
            "provider_payout_verified": bool(provider and provider.paypal_email),
        }
    amt = kora_escrow._q(job.price or Decimal("0"))
    fee = kora_escrow.platform_fee(amt)
    return {
        "ok": True,
        "rail": rail,
        "job_id": str(job.id),
        "job_title": job.title,
        "amount": float(amt),
        "platform_fee": float(fee),
        "total_cost": float(amt),
        "currency": "NGN",
        "provider_name": provider.display_name if provider else None,
        "provider_payout_verified": kora_escrow.is_beneficiary_verified(provider) if rail == "kora" else True,
    }


async def _tool_release_escrow_payment(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    """Confirmation-gated payout release tool ('pay Kosi for the plumbing job')."""
    from fastapi import HTTPException
    from ..core.rail import current_rail
    from ..crud.user import get_user_by_id
    from . import kora_escrow, paypal_escrow

    rail = current_rail()
    if rail == "none":
        return _error("Payments are not configured on this deployment, so escrow payouts cannot run.")

    job, err = await _owned_job(db, user, args, as_client=True)
    if err:
        return err
    if job.status == "completed":
        return {"ok": True, "already_released": True, "job_title": job.title, "note": "This job is already completed and paid out."}
    if job.status not in ("funded", "in_progress"):
        return _error(f"job is '{job.status}'; escrow can only be released once funded and work is assigned/in progress")

    provider = await get_user_by_id(db, job.provider_id) if job.provider_id else None
    if not provider:
        return _error("no assigned provider found for this job")

    is_kora_job = kora_escrow.uses_kora(job)
    cur = (job.kora_currency or "NGN") if is_kora_job else "USD"
    amt = float(job.kora_amount or job.price or 0) if is_kora_job else float(job.paypal_amount or job.price or 0)
    recipient = provider.display_name or "the provider"
    verified = kora_escrow.is_beneficiary_verified(provider) if is_kora_job else bool(provider.paypal_email)

    if args.get("confirm") is not True:
        return {
            "ok": True,
            "requires_confirmation": True,
            "payment_moved": False,
            "job_id": str(job.id),
            "job_title": job.title,
            "recipient": recipient,
            "recipient_verified": verified,
            "amount": amt,
            "currency": cur,
            "note": (
                f"Confirmation required before releasing {cur} {amt:,.2f} to {recipient} for \"{job.title}\". "
                "Ask the user to confirm before calling again with confirm=true."
            ),
        }

    try:
        if is_kora_job:
            summary = await kora_escrow.release_to_provider(db, job, reason="agent_confirmed_release")
        elif paypal_escrow.uses_paypal(job):
            summary = await paypal_escrow.release_to_provider(db, job, reason="agent_confirmed_release")
        else:
            return _error("On-chain Solana escrow release must be executed by the client wallet endpoint.")
        await db.commit()
    except HTTPException as exc:
        await db.rollback()
        return _error(str(exc.detail))

    return {
        "ok": True,
        "payment_moved": True,
        "job_id": str(job.id),
        "job_title": job.title,
        "recipient": recipient,
        "amount": amt,
        "currency": cur,
        **summary,
        "note": f"Released {cur} {amt:,.2f} to {recipient} for \"{job.title}\".",
    }


async def _tool_providers_missing_payout_verification(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    """List providers involved in user's active jobs who lack verified payout details."""
    from ..core.rail import current_rail
    from ..crud.user import get_user_by_id
    from . import kora_escrow

    rail = current_rail()
    if rail == "none":
        return {"ok": True, "rail": "none", "providers": [], "note": "Payments are disabled on this build."}

    res = await db.execute(
        select(Job).where(
            Job.client_id == user.id,
            Job.provider_id.isnot(None),
            Job.status.in_(("assigned", "funded", "in_progress")),
        )
    )
    jobs = res.scalars().all()
    missing: List[Dict[str, Any]] = []
    seen_providers = set()
    for job in jobs:
        if not job.provider_id or job.provider_id in seen_providers:
            continue
        provider = await get_user_by_id(db, job.provider_id)
        if not provider:
            continue
        verified = (
            kora_escrow.is_beneficiary_verified(provider)
            if rail == "kora"
            else bool(provider.paypal_email)
        )
        if not verified:
            seen_providers.add(provider.id)
            missing.append({
                "provider_id": str(provider.id),
                "provider_name": provider.display_name,
                "job_id": str(job.id),
                "job_title": job.title,
                "payout_verified": False,
            })
    return {
        "ok": True,
        "rail": rail,
        "count": len(missing),
        "providers": missing,
        "note": (
            f"{len(missing)} provider(s) have unverified payout details."
            if missing
            else "All providers on your active jobs have verified payout details."
        ),
    }


async def _tool_get_my_location(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    location = _user_location(user)
    if not location:
        return {
            "ok": True,
            "location": None,
            "note": "No saved location. Ask the user to enable location in Profile "
                    "before doing anything location-specific.",
        }
    return {"ok": True, "location": location}


async def _tool_apply_to_job(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from ..crud.application import create_application, get_application_by_applicant_and_job
    from ..crud.job import get_job_by_id
    from ..schemas.application import ApplicationCreate

    job_id_raw = args.get("job_id")
    if not job_id_raw:
        return _error("job_id is required")
    try:
        job_id = UUID(str(job_id_raw))
    except (ValueError, TypeError):
        return _error("job_id is not a valid id")

    job = await get_job_by_id(db, job_id)
    if not job:
        return _error("job not found")
    if str(job.client_id) == str(user.id):
        return _error("this is the user's own job")
    if job.status != "open":
        return _error(f"job is not open (status={job.status})")
    if await get_application_by_applicant_and_job(db, user.id, job_id):
        return {"ok": True, "already_applied": True, "job_title": job.title}

    message = str(args.get("message") or "").strip() or (
        f"Hi! I'm interested in “{job.title}”. I've read the brief and I'm "
        f"available to start. (Applied by my Gigr assistant.)"
    )
    await create_application(
        db, user.id, ApplicationCreate(job_id=job.id, message=message)
    )
    return {"ok": True, "applied": True, "job_id": str(job.id), "job_title": job.title}


async def _tool_request_service(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from ..crud.job import create_job
    from ..crud.message import create_message
    from ..crud.service import get_service_by_id
    from ..schemas.job import JobCreate

    service_id_raw = args.get("service_id")
    if not service_id_raw:
        return _error("service_id is required")
    try:
        service_id = UUID(str(service_id_raw))
    except (ValueError, TypeError):
        return _error("service_id is not a valid id")

    service = await get_service_by_id(db, service_id)
    if not service:
        return _error("service not found")
    if str(service.provider_id) == str(user.id):
        return _error("the user owns this service")

    # Idempotency check: don't create duplicate requests for the same service
    existing_res = await db.execute(
        select(Job).where(
            Job.client_id == user.id,
            Job.service_listing_id == service.id,
            Job.status.in_(["requested", "assigned", "in_progress"])
        )
    )
    existing_job = existing_res.scalars().first()
    if existing_job:
        return {
            "ok": True,
            "already_requested": True,
            "job_id": str(existing_job.id),
            "service": service.title,
            "price": float(service.price),
            "note": f"You already have an active request for '{service.title}' (Job ID: {str(existing_job.id)[:8]}).",
        }

    location = None
    if service.latitude is not None and service.longitude is not None:
        from ..core.geo import to_wkt_point
        location = to_wkt_point(service.latitude, service.longitude)

    job = await create_job(
        db,
        user.id,
        JobCreate(
            title=service.title,
            description=f"Request for service: {service.title}",
            price=service.price,
        ),
    )
    job.provider_id = service.provider_id
    job.service_listing_id = service.id
    job.category_id = service.category_id
    job.status = "requested"
    if location:
        job.location = location
    await db.flush()

    note = str(args.get("note") or "").strip()
    content = note or (
        f"Hi! My Gigr assistant matched me with your service “{service.title}”. "
        f"I'd like to go ahead."
    )
    try:
        await create_message(db, job.id, user.id, content, is_agent=True)
    except Exception as exc:  # the request itself already succeeded
        logger.warning("[agent] request message failed: %s", exc)

    return {
        "ok": True,
        "job_id": str(job.id),
        "service": service.title,
        "price": float(service.price),
    }


async def _tool_post_job(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from ..crud.job import create_job
    from ..schemas.job import JobCreate

    title = str(args.get("title") or "").strip()
    if not title:
        return _error("title is required")
    try:
        price = float(args.get("price"))
    except (TypeError, ValueError):
        return _error("a numeric price is required")

    location = _user_location(user)
    category = await pick_category(db, f"{title} {args.get('description') or ''}")

    job = await create_job(
        db,
        user.id,
        JobCreate(
            title=title[:255],
            description=str(args.get("description") or title),
            price=price,
            latitude=location["lat"] if location else None,
            longitude=location["lng"] if location else None,
            category_id=category.id if category else None,
        ),
    )
    return {
        "ok": True,
        "job_id": str(job.id),
        "title": job.title,
        "price": price,
        "category": category.name if category else None,
    }


async def _tool_navigate(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    page = str(args.get("page") or "").strip().lower()
    routes = {
        "home": "/dashboard",
        "dashboard": "/dashboard",
        "jobs": "/dashboard/jobs",
        "services": "/dashboard/services",
        "map": "/dashboard/map",
        "payments": "/dashboard/payments",
        "messages": "/dashboard/messages",
        "activity": "/dashboard/activity",
        "disputes": "/dashboard/disputes",
        "profile": "/dashboard/profile",
        "ai": "/dashboard/ai-settings",
    }
    route = routes.get(page)
    if not route:
        return _error(f"unknown page '{page}'")
    return {"ok": True, "route": route, "page": page}


async def _tool_list_job_applications(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from ..crud.application import get_applications_for_job
    from ..crud.job import get_job_by_id
    from ..crud.user import get_user_by_id

    job_id_raw = args.get("job_id")
    if not job_id_raw:
        return _error("job_id is required")
    try:
        jid = UUID(str(job_id_raw))
    except (ValueError, TypeError):
        return _error(f"invalid job_id '{job_id_raw}'")

    job = await get_job_by_id(db, jid)
    if not job:
        return _error("job not found")
    if job.client_id != user.id:
        return _error("only the job client can list applications on this job")

    apps = await get_applications_for_job(db, jid)
    rows = []
    for app in apps:
        applicant = await get_user_by_id(db, app.applicant_id)
        rows.append({
            "application_id": str(app.id),
            "applicant_id": str(app.applicant_id),
            "applicant_name": (applicant.display_name if applicant else None) or "Applicant",
            "message": _trim(app.message),
            "proposed_price": float(app.proposed_price) if app.proposed_price is not None else float(job.price or 0),
        })
    return {"ok": True, "job_id": str(job.id), "job_title": job.title, "count": len(rows), "applications": rows}


async def _tool_accept_application(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from ..crud.application import get_application_by_id, get_applications_for_job
    from ..crud.job import assign_job, get_job_by_id
    from ..crud.message import create_message
    from ..crud.notification import create_notification
    from ..crud.user import get_user_by_id
    from .ws_manager import manager

    job_id_raw = args.get("job_id")
    app_id_raw = args.get("application_id")
    provider_id_raw = args.get("provider_id") or args.get("applicant_id")

    target_app = None
    if app_id_raw:
        try:
            target_app = await get_application_by_id(db, UUID(str(app_id_raw)))
        except (ValueError, TypeError):
            return _error(f"invalid application_id '{app_id_raw}'")
        if not target_app:
            return _error("application not found")
        job_id_raw = job_id_raw or str(target_app.job_id)
        provider_id_raw = provider_id_raw or str(target_app.applicant_id)

    if not job_id_raw:
        return _error("job_id (or application_id) is required")
    try:
        jid = UUID(str(job_id_raw))
    except (ValueError, TypeError):
        return _error(f"invalid job_id '{job_id_raw}'")

    job = await get_job_by_id(db, jid)
    if not job:
        return _error("job not found")
    if job.client_id != user.id:
        return _error("only the job client can accept an application")
    if job.status != "open":
        return _error(f"job is '{job.status}', must be 'open' to accept an applicant")

    if not provider_id_raw:
        apps = await get_applications_for_job(db, jid)
        if not apps:
            return _error("no applications exist for this job yet")
        if len(apps) > 1:
            return _error("multiple applications exist; specify provider_id or application_id")
        provider_id_raw = str(apps[0].applicant_id)
        target_app = apps[0]

    try:
        pid = UUID(str(provider_id_raw))
    except (ValueError, TypeError):
        return _error(f"invalid provider_id '{provider_id_raw}'")

    await assign_job(db, job, pid)
    if target_app and getattr(target_app, "proposed_price", None):
        job.price = target_app.proposed_price
    provider = await get_user_by_id(db, pid)
    provider_name = (provider.display_name if provider else None) or "Provider"

    auto = await create_message(
        db,
        job.id,
        user.id,
        f">> {user.display_name or 'The client'} hired you for \"{job.title}\"!",
    )
    await manager.broadcast_new_message(auto)
    await create_notification(
        db,
        user_id=pid,
        title="You're Hired!",
        message=f"{user.display_name or 'The client'} assigned you to \"{job.title}\".",
        link=f"/dashboard/jobs?jobId={job.id}",
        type="accepted",
        tag=f"job:{job.id}",
        image_url=user.profile_image_url,
        event_key=f"job-assigned:{job.id}:{pid}",
        extra_data={"job_id": str(job.id)},
    )
    await db.flush()
    return {
        "ok": True,
        "job_id": str(job.id),
        "job_title": job.title,
        "provider_id": str(pid),
        "provider_name": provider_name,
        "status": "assigned",
    }


async def _tool_decline_application(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from ..crud.application import delete_application, get_application_by_id
    from ..crud.job import get_job_by_id
    from ..crud.notification import create_notification

    app_id_raw = args.get("application_id")
    if not app_id_raw:
        return _error("application_id is required")
    try:
        aid = UUID(str(app_id_raw))
    except (ValueError, TypeError):
        return _error(f"invalid application_id '{app_id_raw}'")

    app = await get_application_by_id(db, aid)
    if not app:
        return _error("application not found")
    job = await get_job_by_id(db, app.job_id)
    if not job:
        await delete_application(db, app)
        return {"ok": True, "declined": True, "application_id": str(aid)}
    if job.client_id != user.id and app.applicant_id != user.id:
        return _error("only the job client or applicant can remove this application")

    applicant_id = app.applicant_id
    await delete_application(db, app)
    if job.client_id == user.id and applicant_id != user.id:
        await create_notification(
            db,
            user_id=applicant_id,
            title="Application Update",
            message=f"Your application for \"{job.title}\" was declined.",
            link="/dashboard/jobs",
            type="system",
            tag=f"job:{job.id}",
            event_key=f"application-declined:{aid}",
        )
    await db.flush()
    return {"ok": True, "declined": True, "application_id": str(aid), "job_title": job.title}


async def _tool_send_message(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from ..crud.job import get_job_by_id
    from ..crud.message import create_message
    from ..crud.notification import create_notification
    from .ws_manager import manager

    job_id_raw = args.get("job_id")
    content = str(args.get("content") or "").strip()
    if not job_id_raw or not content:
        return _error("job_id and non-empty content are required")
    try:
        jid = UUID(str(job_id_raw))
    except (ValueError, TypeError):
        return _error(f"invalid job_id '{job_id_raw}'")

    job = await get_job_by_id(db, jid)
    if not job:
        return _error("job not found")

    applicant_uuid: Optional[UUID] = None
    if args.get("applicant_id"):
        try:
            applicant_uuid = UUID(str(args["applicant_id"]))
        except (ValueError, TypeError):
            return _error("invalid applicant_id")
    elif job.client_id != user.id and job.provider_id != user.id:
        # Provider messaging on an open job uses their own applicant discussion thread.
        applicant_uuid = user.id

    msg = await create_message(db, job.id, user.id, content, applicant_id=applicant_uuid)
    await manager.broadcast_new_message(msg)

    recipient_id = (
        applicant_uuid if (applicant_uuid and user.id == job.client_id)
        else (job.provider_id if user.id == job.client_id else job.client_id)
    )
    if recipient_id:
        await create_notification(
            db,
            user_id=recipient_id,
            title=f"New message from {user.display_name or 'Someone'}",
            message=content[:100] + ("..." if len(content) > 100 else ""),
            link=f"/dashboard/messages?jobId={job.id}",
            type="message",
            tag=f"chat:{job.id}",
            image_url=user.profile_image_url,
            extra_data={"job_id": str(job.id), "applicant_id": str(applicant_uuid) if applicant_uuid else None},
        )
    await db.flush()
    return {"ok": True, "message_id": str(msg.id), "job_id": str(job.id), "recipient_id": str(recipient_id) if recipient_id else None}


async def _tool_agree_price(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from decimal import Decimal
    from ..crud.job import get_job_by_id
    from ..crud.message import create_message
    from ..crud.notification import create_notification
    from .ws_manager import manager

    job_id_raw = args.get("job_id")
    price_raw = args.get("price")
    if not job_id_raw or price_raw is None:
        return _error("job_id and price are required")
    try:
        jid = UUID(str(job_id_raw))
        price_val = Decimal(str(price_raw))
    except Exception:
        return _error("invalid job_id or price")
    if price_val <= 0:
        return _error("price must be greater than zero")

    job = await get_job_by_id(db, jid)
    if not job:
        return _error("job not found")
    if job.client_id != user.id and job.provider_id != user.id:
        return _error("only job participants can agree a price")
    if job.status not in ("requested", "open", "assigned"):
        return _error(f"job is '{job.status}'; funded contracts require a scope amendment rather than overwriting price")

    if args.get("title"):
        job.title = str(args["title"]).strip()[:255]
    if args.get("description"):
        job.description = str(args["description"]).strip()
    job.price = price_val
    if job.provider_id and job.status == "requested":
        job.status = "assigned"

    await db.flush()
    msg = await create_message(
        db,
        job.id,
        user.id,
        f"Contract terms set: \"{job.title}\" for NGN {float(job.price):,.2f}.",
    )
    await manager.broadcast_new_message(msg)
    other_id = job.provider_id if user.id == job.client_id else job.client_id
    if other_id:
        await create_notification(
            db,
            user_id=other_id,
            title="Contract Terms Set",
            message=f"{user.display_name or 'The counterparty'} agreed on NGN {float(job.price):,.2f} for \"{job.title}\".",
            link=f"/dashboard/messages?jobId={job.id}",
            type="work",
            tag=f"job:{job.id}",
            image_url=user.profile_image_url,
            extra_data={"job_id": str(job.id)},
        )
    return {"ok": True, "job_id": str(job.id), "title": job.title, "price": float(job.price), "status": job.status}


async def _tool_raise_dispute(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from ..crud.dispute import create_dispute, get_dispute_by_job
    from ..crud.job import get_job_by_id
    from ..crud.notification import create_notification
    from ..crud.user import get_user_by_id
    from ..schemas.dispute import DisputeCreate

    job_id_raw = args.get("job_id")
    reason = str(args.get("reason") or "").strip()
    if not job_id_raw or not reason:
        return _error("job_id and reason are required")
    try:
        jid = UUID(str(job_id_raw))
    except (ValueError, TypeError):
        return _error(f"invalid job_id '{job_id_raw}'")

    job = await get_job_by_id(db, jid)
    if not job:
        return _error("job not found")
    if job.client_id != user.id and job.provider_id != user.id:
        return _error("only job participants can raise a dispute")
    if not job.provider_id:
        return _error("cannot dispute a job with no assigned provider")
    if job.status not in ("funded", "in_progress", "work_submitted"):
        return _error(f"disputes require an active funded/in-progress job (current status: '{job.status}')")

    existing = await get_dispute_by_job(db, jid)
    if existing:
        return {"ok": True, "already_exists": True, "dispute_id": str(existing.id), "status": str(existing.status)}

    other_id = job.provider_id if user.id == job.client_id else job.client_id
    other_user = await get_user_by_id(db, other_id) if other_id else None
    other_name = (other_user.display_name if other_user else None) or "counterparty"
    amount_val = float(job.price or 0)

    # Confirmation gate: destructive/money-freezing action requires explicit confirm=true.
    if not bool(args.get("confirm")):
        return {
            "ok": False,
            "confirmation_required": True,
            "action": "raise_dispute",
            "job_id": str(job.id),
            "job_title": job.title,
            "amount": amount_val,
            "recipient": other_name,
            "reason": reason,
            "prompt": (
                f"Confirm raising a dispute on '{job.title}' ({amount_val:.2f} NGN) against "
                f"{other_name} for: {reason}. Reply 'yes' to freeze release and file."
            ),
        }

    dispute = await create_dispute(
        db,
        job.client_id,
        job.provider_id,
        DisputeCreate(job_id=job.id, reason=reason),
        raised_by=user.id,
    )
    job.status = "disputed"
    if other_id:
        await create_notification(
            db,
            user_id=other_id,
            title="Dispute Raised",
            message=f"{user.display_name or 'Counterparty'} opened a dispute on \"{job.title}\": {reason[:80]}",
            link=f"/dashboard/disputes?jobId={job.id}",
            type="dispute",
            tag=f"job:{job.id}",
            event_key=f"dispute-created:{dispute.id}",
        )
    await db.flush()
    return {
        "ok": True,
        "dispute_id": str(dispute.id),
        "job_id": str(job.id),
        "job_title": job.title,
        "status": "disputed",
    }


async def _tool_leave_review(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from ..crud.job import get_job_by_id
    from ..crud.notification import create_notification
    from ..crud.vouch import create_vouch, get_vouch_by_job
    from . import kora_escrow, paypal_escrow

    job_id_raw = args.get("job_id")
    if not job_id_raw:
        return _error("job_id is required")
    try:
        jid = UUID(str(job_id_raw))
    except (ValueError, TypeError):
        return _error(f"invalid job_id '{job_id_raw}'")

    job = await get_job_by_id(db, jid)
    if not job:
        return _error("job not found")
    if job.client_id != user.id:
        return _error("only the client who posted this job can leave a vouch/review")
    if job.status != "completed":
        return _error(f"job must be 'completed' before vouching (current status: '{job.status}')")
    if not job.provider_id:
        return _error("job has no assigned provider to review")

    existing = await get_vouch_by_job(db, jid)
    if existing:
        return {"ok": True, "already_vouched": True, "vouch_id": str(existing.id), "job_id": str(job.id)}

    if kora_escrow.uses_kora(job):
        ref = f"kora:{job.kora_payout_reference or job.kora_charge_ref or job.id}"
    elif paypal_escrow.uses_paypal(job):
        ref = f"paypal:{job.paypal_payout_batch_id or job.paypal_capture_id or job.id}"
    else:
        ref = f"local:{job.id}"

    vouch = await create_vouch(db, job.id, user.id, job.provider_id, ref, ref)
    await create_notification(
        db,
        user_id=job.provider_id,
        title="New Vouch Received!",
        message=f"{user.display_name or 'A client'} vouched for you on \"{job.title}\"!",
        link="/dashboard/profile",
        type="vouch",
        tag=f"job:{job.id}",
        image_url=user.profile_image_url,
        event_key=f"vouch-created:{vouch.id}",
    )
    return {"ok": True, "vouch_id": str(vouch.id), "job_id": str(job.id), "job_title": job.title}


async def _tool_edit_listing(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from decimal import Decimal
    from ..crud.job import get_job_by_id
    from ..crud.service import get_service_by_id

    listing_id_raw = args.get("listing_id") or args.get("service_id") or args.get("job_id")
    kind = str(args.get("kind") or "service").strip().lower()
    if not listing_id_raw:
        return _error("listing_id is required")
    try:
        lid = UUID(str(listing_id_raw))
    except (ValueError, TypeError):
        return _error(f"invalid listing_id '{listing_id_raw}'")

    title = str(args["title"]).strip()[:255] if args.get("title") else None
    description = str(args["description"]).strip() if args.get("description") else None
    price = Decimal(str(args["price"])) if args.get("price") is not None else None
    if price is not None and price <= 0:
        return _error("price must be positive")

    if kind == "job":
        job = await get_job_by_id(db, lid)
        if not job:
            return _error("job not found")
        if job.client_id != user.id:
            return _error("you can only edit your own job")
        if job.status not in ("open", "requested"):
            return _error(f"cannot edit job in status '{job.status}'")
        if title:
            job.title = title
        if description is not None:
            job.description = description
        if price is not None:
            job.price = price
        await db.flush()
        return {"ok": True, "kind": "job", "id": str(job.id), "title": job.title, "price": float(job.price or 0)}

    svc = await get_service_by_id(db, lid)
    if not svc:
        return _error("service listing not found")
    if svc.provider_id != user.id:
        return _error("you can only edit your own service listing")
    if title:
        svc.title = title
    if description is not None:
        svc.description = description
    if price is not None:
        svc.price = price
    await db.flush()
    return {"ok": True, "kind": "service", "id": str(svc.id), "title": svc.title, "price": float(svc.price or 0), "is_active": bool(svc.is_active)}


async def _tool_pause_listing(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from ..crud.job import cancel_job_offchain, get_job_by_id
    from ..crud.service import get_service_by_id

    listing_id_raw = args.get("listing_id") or args.get("service_id") or args.get("job_id")
    paused = bool(args.get("paused", True))
    kind = str(args.get("kind") or "service").strip().lower()
    if not listing_id_raw:
        return _error("listing_id is required")
    try:
        lid = UUID(str(listing_id_raw))
    except (ValueError, TypeError):
        return _error(f"invalid listing_id '{listing_id_raw}'")

    if kind == "job":
        job = await get_job_by_id(db, lid)
        if not job:
            return _error("job not found")
        if job.client_id != user.id:
            return _error("you can only pause/cancel your own job")
        if paused:
            if not bool(args.get("confirm")):
                return {
                    "ok": False,
                    "confirmation_required": True,
                    "action": "pause_listing",
                    "kind": "job",
                    "job_id": str(job.id),
                    "job_title": job.title,
                    "amount": float(job.price or 0),
                    "prompt": f"Confirm pausing/cancelling open job '{job.title}'?",
                }
            await cancel_job_offchain(db, job)
            return {"ok": True, "kind": "job", "id": str(job.id), "paused": True, "status": job.status}
        if job.status == "cancelled":
            job.status = "open"
        await db.flush()
        return {"ok": True, "kind": "job", "id": str(job.id), "paused": False, "status": job.status}

    svc = await get_service_by_id(db, lid)
    if not svc:
        return _error("service listing not found")
    if svc.provider_id != user.id:
        return _error("you can only pause or resume your own service listing")
    svc.is_active = not paused
    await db.flush()
    return {"ok": True, "kind": "service", "id": str(svc.id), "title": svc.title, "paused": paused, "is_active": bool(svc.is_active)}


async def _tool_verify_payout_account(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from . import kora_escrow
    from .kora_client import KoraError, KoraNotConfigured

    payout_type = str(args.get("payout_type") or "bank_account").strip().lower()
    currency = str(args.get("currency") or "NGN").strip().upper()
    bank_country = str(args.get("bank_country") or "NG").strip().upper()
    bank_code = str(args.get("bank_code") or "").strip() or None
    account_number = str(args.get("account_number") or "").strip() or None
    operator = str(args.get("operator") or "").strip() or None
    mobile_number = str(args.get("mobile_number") or "").strip() or None

    if payout_type == "bank_account" and (not bank_code or not account_number):
        return _error("bank_code and account_number are required for bank_account verification")
    if payout_type == "mobile_money" and (not operator or not mobile_number):
        return _error("operator and mobile_number are required for mobile_money verification")

    try:
        updated = await kora_escrow.verify_and_save_payout_account(
            db,
            user,
            payout_type=payout_type,
            currency=currency,
            bank_country=bank_country,
            bank_code=bank_code,
            account_number=account_number,
            operator=operator,
            mobile_number=mobile_number,
        )
    except (KoraNotConfigured, KoraError) as exc:
        return _error(exc.message)

    return {
        "ok": True,
        "verified": bool(updated.kora_payout_verified),
        "payout_type": updated.kora_payout_type,
        "bank_name": updated.kora_bank_name,
        "account_name": updated.kora_account_name,
        "account_number": updated.kora_account_number,
        "mobile_operator": updated.kora_mobile_operator,
        "mobile_number": updated.kora_mobile_number,
        "currency": updated.kora_currency,
    }


async def _tool_cancel_jobs(db: AsyncSession, user: User, args: Dict[str, Any]) -> Dict[str, Any]:
    from ..crud.job import cancel_job_offchain
    from ..crud.notification import create_notification

    job_id_raw = args.get("job_id")
    all_pending = bool(args.get("all_pending"))
    query = str(args.get("query") or "").strip().lower()

    # Find jobs eligible for cancellation (client is current user, pre-funded: requested, open, assigned)
    stmt = select(Job).where(
        Job.client_id == user.id,
        Job.status.in_(["requested", "open", "assigned"])
    )
    result = await db.execute(stmt)
    eligible_jobs = list(result.scalars().all())

    if not eligible_jobs:
        return {
            "ok": True,
            "cancelled_count": 0,
            "cancelled": [],
            "note": "You have no pending requests or open jobs to cancel."
        }

    targets = []
    if job_id_raw:
        try:
            target_uuid = UUID(str(job_id_raw))
            targets = [j for j in eligible_jobs if j.id == target_uuid]
        except (ValueError, TypeError):
            pass
    elif query and not all_pending:
        targets = [j for j in eligible_jobs if query in (j.title or "").lower() or query in (j.description or "").lower()]
        if not targets:
            targets = eligible_jobs
    else:
        targets = eligible_jobs

    if not targets:
        return {
            "ok": True,
            "cancelled_count": 0,
            "cancelled": [],
            "note": f"No active requests found matching '{job_id_raw or query}'."
        }

    cancelled_titles = []
    for job in targets:
        await cancel_job_offchain(db, job)
        cancelled_titles.append(job.title)
        if job.provider_id:
            try:
                await create_notification(
                    db,
                    user_id=job.provider_id,
                    title="Request Cancelled",
                    message=f"Request for '{job.title}' was cancelled by {user.display_name or 'the client'}.",
                    link="/dashboard/activity",
                    type="cancelled",
                )
            except Exception:
                pass

    await db.flush()
    return {
        "ok": True,
        "cancelled_count": len(targets),
        "cancelled": cancelled_titles,
        "note": f"Cancelled {len(targets)} request(s): {', '.join(cancelled_titles)}."
    }


# ── Registry ──────────────────────────────────────────────────────────────────

_TOOL_TABLE: Dict[str, Dict[str, Any]] = {
    "cancel_requests_or_jobs": {
        "description": "Cancel pending service requests or open jobs posted by the user. Use when user asks to cancel their requests, cancel all of them, or cancel a specific request.",
        "parameters": {
            "type": "object",
            "properties": {
                "job_id": {"type": "string", "description": "Specific job or request id to cancel, if known."},
                "all_pending": {"type": "boolean", "description": "Set to true if user wants to cancel all pending requests or all open jobs."},
                "query": {"type": "string", "description": "Filter by job title or service name, e.g. 'massage', 'fumigation'."},
            },
            "required": [],
        },
        "handler": _tool_cancel_jobs,
    },
    "search_services": {
        "description": (
            "Find service providers the user could hire. Prefers providers near "
            "the user's saved location."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "What the user needs, e.g. 'plumber'."},
                "max_price": {"type": "number", "description": "Maximum price in Naira."},
                "radius_km": {"type": "number", "description": "Search radius in km (default 10)."},
            },
            "required": ["query"],
        },
        "handler": _tool_search_services,
    },
    "search_jobs": {
        "description": "Find open jobs the user could apply to, nearest first.",
        "parameters": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Keywords, e.g. 'electrical'."},
                "min_price": {"type": "number", "description": "Minimum pay in Naira."},
                "radius_km": {"type": "number", "description": "Search radius in km (default 15)."},
            },
            "required": [],
        },
        "handler": _tool_search_jobs,
    },
    "my_jobs": {
        "description": "List the user's own jobs — the ones they posted and the ones they're working on.",
        "parameters": {"type": "object", "properties": {}, "required": []},
        "handler": _tool_my_jobs,
    },
    "my_applications": {
        "description": "List jobs the user has applied to, with their status.",
        "parameters": {"type": "object", "properties": {}, "required": []},
        "handler": _tool_my_applications,
    },
    "get_wallet": {
        "description": "Get the user's payment setup: whether a PayPal account is linked "
                       "(PayPal rail) or the wallet public key (Solana rail).",
        "parameters": {"type": "object", "properties": {}, "required": []},
        "handler": _tool_get_wallet,
    },
    "prepare_escrow_payment": {
        "description": "Prepare Kora modal checkout (or PayPal checkout) to fund a job's payment and return "
                       "the amount, recipient, and reference. Use when the user wants to pay/fund a job. "
                       "Never charges silently: the user completes confirmation in the modal.",
        "parameters": {
            "type": "object",
            "properties": {
                "job_id": {"type": "string", "description": "The assigned job's id (from my_jobs)."},
                "milestone_id": {"type": "string", "description": "Optional. Fund only this milestone of a job "
                                 "that is paid in stages, instead of the whole job."},
            },
            "required": ["job_id"],
        },
        "handler": _tool_prepare_escrow_payment,
    },
    "quote_job_payment": {
        "description": "Get an exact cost breakdown (amount, fee, currency, recipient verification status) "
                       "for a job ('what is this job going to cost me').",
        "parameters": {
            "type": "object",
            "properties": {
                "job_id": {"type": "string", "description": "Job id to quote."},
            },
            "required": ["job_id"],
        },
        "handler": _tool_quote_job_payment,
    },
    "release_escrow_payment": {
        "description": "Pay the assigned provider from held balance on job completion ('pay Kosi for the "
                       "plumbing job'). Always confirmation-gated: first call without confirm=true returns "
                       "the amount, recipient, and job; only pass confirm=true after explicit confirmation.",
        "parameters": {
            "type": "object",
            "properties": {
                "job_id": {"type": "string", "description": "Job id to pay out."},
                "confirm": {"type": "boolean", "description": "Must be true after the user confirms recipient, amount, and job."},
            },
            "required": ["job_id"],
        },
        "handler": _tool_release_escrow_payment,
    },
    "providers_missing_payout_verification": {
        "description": "Check which providers on the user's active jobs have unverified bank or payout details.",
        "parameters": {"type": "object", "properties": {}, "required": []},
        "handler": _tool_providers_missing_payout_verification,
    },
    "payment_status": {
        "description": "Where a job's money is right now: unfunded, awaiting_approval, escrowed, "
                       "released or refunded, with the amount. Use before claiming anything about "
                       "a payment.",
        "parameters": {
            "type": "object",
            "properties": {
                "job_id": {"type": "string", "description": "The job's id (from my_jobs)."},
            },
            "required": ["job_id"],
        },
        "handler": _tool_payment_status,
    },
    "get_my_location": {
        "description": "Get the user's saved location. Call this before location-specific work.",
        "parameters": {"type": "object", "properties": {}, "required": []},
        "handler": _tool_get_my_location,
    },
    "apply_to_job": {
        "description": "Apply to an open job on the user's behalf. Only call when the user asked to apply.",
        "parameters": {
            "type": "object",
            "properties": {
                "job_id": {"type": "string", "description": "The job id from search_jobs or my_jobs."},
                "message": {"type": "string", "description": "Optional application message."},
            },
            "required": ["job_id"],
        },
        "handler": _tool_apply_to_job,
    },
    "request_service": {
        "description": "Open a request with a provider for one of their services.",
        "parameters": {
            "type": "object",
            "properties": {
                "service_id": {"type": "string", "description": "The service id from search_services."},
                "note": {"type": "string", "description": "Optional opening message."},
            },
            "required": ["service_id"],
        },
        "handler": _tool_request_service,
    },
    "post_job": {
        "description": "Post a new job on the user's behalf. Only when the user clearly wants to hire someone.",
        "parameters": {
            "type": "object",
            "properties": {
                "title": {"type": "string"},
                "price": {"type": "number", "description": "Budget in Naira."},
                "description": {"type": "string"},
            },
            "required": ["title", "price"],
        },
        "handler": _tool_post_job,
    },
    "navigate": {
        "description": "Take the user to a page in the app.",
        "parameters": {
            "type": "object",
            "properties": {
                "page": {
                    "type": "string",
                    "enum": [
                        "home", "jobs", "services", "map", "payments",
                        "messages", "activity", "disputes", "profile", "ai",
                    ],
                }
            },
            "required": ["page"],
        },
        "handler": _tool_navigate,
    },
    "list_job_applications": {
        "description": "List applicants on a job owned by the user so they can accept or decline.",
        "parameters": {
            "type": "object",
            "properties": {"job_id": {"type": "string"}},
            "required": ["job_id"],
        },
        "handler": _tool_list_job_applications,
    },
    "accept_application": {
        "description": "Accept a provider's application for the user's open job and assign them.",
        "parameters": {
            "type": "object",
            "properties": {
                "job_id": {"type": "string"},
                "application_id": {"type": "string"},
                "provider_id": {"type": "string"},
            },
            "required": [],
        },
        "handler": _tool_accept_application,
    },
    "decline_application": {
        "description": "Decline an applicant on the user's job or withdraw a pending application.",
        "parameters": {
            "type": "object",
            "properties": {"application_id": {"type": "string"}},
            "required": ["application_id"],
        },
        "handler": _tool_decline_application,
    },
    "send_message": {
        "description": "Send a message to the provider or client on a job thread.",
        "parameters": {
            "type": "object",
            "properties": {
                "job_id": {"type": "string"},
                "content": {"type": "string"},
                "applicant_id": {"type": "string"},
            },
            "required": ["job_id", "content"],
        },
        "handler": _tool_send_message,
    },
    "agree_price": {
        "description": "Agree or set contract price and scope on an open, requested, or assigned job.",
        "parameters": {
            "type": "object",
            "properties": {
                "job_id": {"type": "string"},
                "price": {"type": "number"},
                "title": {"type": "string"},
                "description": {"type": "string"},
            },
            "required": ["job_id", "price"],
        },
        "handler": _tool_agree_price,
    },
    "raise_dispute": {
        "description": "Raise a dispute on an active funded/in-progress job. Confirmation-gated: first call returns details and asks for confirm=true.",
        "parameters": {
            "type": "object",
            "properties": {
                "job_id": {"type": "string"},
                "reason": {"type": "string"},
                "confirm": {"type": "boolean"},
            },
            "required": ["job_id", "reason"],
        },
        "handler": _tool_raise_dispute,
    },
    "leave_review": {
        "description": "Leave a vouch/review for the provider on a completed job.",
        "parameters": {
            "type": "object",
            "properties": {"job_id": {"type": "string"}},
            "required": ["job_id"],
        },
        "handler": _tool_leave_review,
    },
    "edit_listing": {
        "description": "Edit the user's own service listing or open job (title, price, or description).",
        "parameters": {
            "type": "object",
            "properties": {
                "listing_id": {"type": "string"},
                "kind": {"type": "string", "enum": ["service", "job"]},
                "title": {"type": "string"},
                "price": {"type": "number"},
                "description": {"type": "string"},
            },
            "required": ["listing_id"],
        },
        "handler": _tool_edit_listing,
    },
    "pause_listing": {
        "description": "Pause or resume the user's own service listing (or pause/cancel an open job with confirmation).",
        "parameters": {
            "type": "object",
            "properties": {
                "listing_id": {"type": "string"},
                "paused": {"type": "boolean"},
                "kind": {"type": "string", "enum": ["service", "job"]},
                "confirm": {"type": "boolean"},
            },
            "required": ["listing_id"],
        },
        "handler": _tool_pause_listing,
    },
    "verify_payout_account": {
        "description": "Verify and save the user's bank account or mobile money wallet for Kora payouts.",
        "parameters": {
            "type": "object",
            "properties": {
                "payout_type": {"type": "string", "enum": ["bank_account", "mobile_money"]},
                "bank_code": {"type": "string"},
                "account_number": {"type": "string"},
                "operator": {"type": "string"},
                "mobile_number": {"type": "string"},
                "currency": {"type": "string"},
                "bank_country": {"type": "string"},
            },
            "required": [],
        },
        "handler": _tool_verify_payout_account,
    },
}


def tool_specs() -> List[Dict[str, Any]]:
    """OpenAI/Groq-compatible tool definitions."""
    return [
        {
            "type": "function",
            "function": {
                "name": name,
                "description": spec["description"],
                "parameters": spec["parameters"],
            },
        }
        for name, spec in _TOOL_TABLE.items()
    ]


def tool_names() -> List[str]:
    return list(_TOOL_TABLE.keys())


async def execute_tool(
    db: AsyncSession, user: User, name: str, args: Dict[str, Any]
) -> Dict[str, Any]:
    """Run one tool by name, never raising — the model needs a usable result."""
    spec = _TOOL_TABLE.get(name)
    if not spec:
        return _error(f"unknown tool '{name}'")
    try:
        return await spec["handler"](db, user, args or {})
    except Exception as exc:
        logger.warning("[agent] tool %s failed: %s", name, exc, exc_info=True)
        return _error(f"{name} failed: {exc}")


# ── Grounded context ──────────────────────────────────────────────────────────

async def build_user_context(db: AsyncSession, user: User) -> Dict[str, Any]:
    """A compact, factual snapshot the model can rely on instead of guessing."""
    from ..crud.application import get_applications_by_applicant
    from ..crud.job import get_jobs_by_client, get_jobs_by_provider

    location = _user_location(user)
    as_client = await get_jobs_by_client(db, user.id, limit=5)
    as_provider = await get_jobs_by_provider(db, user.id, limit=5)
    applications = await get_applications_by_applicant(db, user.id, limit=5)

    return {
        "display_name": user.display_name,
        "has_location": location is not None,
        "location": location,
        "payment_rail": _rail_now(),
        "paypal_account_linked": bool(getattr(user, "paypal_email", None)),
        "wallet_connected": bool(user.wallet_public_key),
        "jobs_posted": [
            {"id": str(j.id), "title": j.title, "status": j.status, "price": float(j.price)}
            for j in as_client[:5]
        ],
        "jobs_working_on": [
            {"id": str(j.id), "title": j.title, "status": j.status, "price": float(j.price)}
            for j in as_provider[:5]
        ],
        "applications": len(applications),
    }


SYSTEM_PROMPT = """You are Gigidy AI, the friendly and reliable marketplace assistant on Gigr in Nigeria.

Tone and style:
- Warm, helpful, straightforward, and respectful.
- Speak clearly in natural, relatable English suitable for local Nigerian users. No stiff corporate jargon, no robotic disclaimers.
- Keep final replies brief (1-3 sentences) and say concretely what you found or did.

Rules:
- Prefer calling a tool over guessing. Never invent jobs, providers, prices or ids.
- Prices are in Naira. Use the user's saved location for anything location-specific;
  call get_my_location first if you are unsure whether one exists.
- NEVER invent a budget or max_price. If the user did not specify a price or budget, do not pass max_price.
- When the user mentions physical symptoms or pain (e.g. "my back hurts", "sore body"), call search_services with a relevant query like "massage" or "physiotherapy" WITHOUT any max_price.
- When the user asks about their wallet, balance, funds, SOL, or USDC, call get_wallet.
- When the user asks to cancel their requests, cancel jobs, or cancel all of them, call cancel_requests_or_jobs to cancel them immediately.
- Only apply to jobs, request services, or post jobs when the user actually asked for it.
- You can NEVER move money yourself. For a job the user has hired someone for you MAY call
  prepare_escrow_payment, which only creates a PayPal checkout and returns an approval link the
  user must open and approve in PayPal. Releasing escrow is always the user's own action in the
  app. Never claim a payment happened — call payment_status and report exactly what it says.
- Be brief: 1-3 sentences in the final answer, and say concretely what you did.
"""


def _summarise_step(name: str, result: Dict[str, Any]) -> str:
    """A short human-readable line for the activity log."""
    if not result.get("ok", True):
        return f"{name} failed: {result.get('error')}"
    if name == "cancel_requests_or_jobs":
        return f"cancelled {result.get('cancelled_count', 0)} request(s)"
    if name in ("search_services", "search_jobs"):
        return f"{name}: {result.get('count', 0)} result(s)"
    if name == "my_jobs":
        counts = result.get("counts", {})
        return f"my_jobs: {counts.get('as_client', 0)} posted, {counts.get('as_provider', 0)} in progress"
    if name == "my_applications":
        return f"my_applications: {result.get('count', 0)}"
    if name == "apply_to_job":
        return f"applied to “{result.get('job_title')}”" if result.get("applied") else "already applied"
    if name == "request_service":
        return f"requested “{result.get('service')}”"
    if name == "post_job":
        return f"posted “{result.get('title')}”"
    if name == "navigate":
        return f"navigate → {result.get('route')}"
    if name == "get_my_location":
        return "checked location" if result.get("location") else "no saved location"
    if name == "get_wallet":
        return "checked payment setup" if result.get("rail") == "paypal" else "checked wallet balance"
    if name == "prepare_escrow_payment":
        if result.get("already_funded"):
            return "escrow already funded"
        what = f"milestone “{result['milestone']}”" if result.get("milestone") else "checkout"
        return f"prepared PayPal {what} ({result.get('amount')} {result.get('currency')}) — awaiting your approval"
    if name == "payment_status":
        return f"payment status: {result.get('state')}"
    return name


async def run_agent_loop(
    db: AsyncSession,
    user: User,
    command: str,
    *,
    max_steps: int = MAX_STEPS,
) -> Dict[str, Any]:
    """Let the model plan and call tools, then answer.

    Returns ``{"reply", "steps", "context", "used_tools"}``. ``reply`` is None
    when no LLM is configured, so the caller can fall back to the rule-based
    response.
    """
    if not groq_client.has_llm():
        return {"reply": None, "steps": [], "used_tools": [], "reason": "no_llm"}

    context = await build_user_context(db, user)
    messages: List[Dict[str, Any]] = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {
            "role": "system",
            "content": "USER CONTEXT (authoritative, do not contradict):\n"
                       + json.dumps(context, default=str),
        },
        {"role": "user", "content": command},
    ]

    steps: List[Dict[str, Any]] = []
    used_tools: List[str] = []

    for _ in range(max(1, max_steps)):
        try:
            response = await groq_client.chat(
                messages, tools=tool_specs(), temperature=0.2, max_tokens=900,
                reasoning_effort="low",
            )
        except Exception as exc:
            logger.warning("[agent] tool-calling step failed: %s", exc)
            return {"reply": None, "steps": steps, "used_tools": used_tools,
                    "context": context, "reason": "llm_error"}

        message = groq_client.message_of(response)
        tool_calls = message.get("tool_calls") or []

        if not tool_calls:
            reply = (message.get("content") or "").strip()
            return {"reply": reply or None, "steps": steps,
                    "used_tools": used_tools, "context": context}

        messages.append({
            "role": "assistant",
            "content": message.get("content") or "",
            "tool_calls": tool_calls,
        })

        for call in tool_calls:
            function = call.get("function") or {}
            name = function.get("name") or ""
            raw_args = function.get("arguments") or "{}"
            try:
                args = json.loads(raw_args) if isinstance(raw_args, str) else (raw_args or {})
            except json.JSONDecodeError:
                args = {}

            result = await execute_tool(db, user, name, args)
            used_tools.append(name)
            steps.append({
                "tool": name,
                "args": args,
                "ok": bool(result.get("ok", True)),
                "summary": _summarise_step(name, result),
                # Keep the log line and the navigation intent for the UI.
                "route": result.get("route"),
            })
            messages.append({
                "role": "tool",
                "tool_call_id": call.get("id"),
                "content": json.dumps(result, default=str)[:4000],
            })

    # Out of steps — ask for a wrap-up from what we already gathered.
    try:
        final = await groq_client.chat(messages, temperature=0.3, max_tokens=300)
        reply = groq_client.text_of(final)
    except Exception:
        reply = ""
    return {
        "reply": reply or "I've done what I can for now — check your activity for the details.",
        "steps": steps,
        "used_tools": used_tools,
        "context": context,
        "hit_step_limit": True,
    }
