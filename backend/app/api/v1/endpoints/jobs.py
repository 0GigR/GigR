from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel
from decimal import Decimal
from typing import Optional, List
from sqlalchemy import select, and_
from sqlalchemy.ext.asyncio import AsyncSession
from ....models.milestone import JobMilestone
from ....schemas.milestone import MilestoneCreate, MilestoneOut
from ....core.dependencies import get_db, get_current_user
from ....crud.job import (
    get_job_by_id,
    create_job,
    assign_job,
    update_job_status,
    cancel_job_offchain,
    get_jobs_filtered,
    get_open_jobs_nearby,
    transition_job_status,
)
from ....crud.notification import create_notification
from ....crud.user import get_user_by_id
from ....schemas.job import JobCreate, JobOut, JobAssign, PayPalCapture, KoraCheckoutRequest
from ....models.user import User
from ....services import paypal_escrow, kora_escrow
from ....services.solana_client import get_platform_payer, init_escrow, release_escrow, cancel_escrow
from ....services.wallet import get_user_keypair as _get_user_keypair
from ....services.exchange_rate import get_ngn_usd_rate
from ....services.agent_policy import resolve_policy, within_guardrails
from ....core.config import settings
from ....core.rail import current_rail
from solders.pubkey import Pubkey
from solders.keypair import Keypair
from anchorpy import Program, Provider, Wallet, Idl
import uuid
import logging
import asyncio
from datetime import datetime, timedelta, timezone
from ....models.job import Job

logger = logging.getLogger(__name__)
# ------------------------------------------------------------------
# Idempotency helper – check if a Solana account exists
# ------------------------------------------------------------------
from solana.rpc.async_api import AsyncClient as SolanaAsyncClient

async def _get_solana_account(pubkey: Pubkey) -> bool:
    """Return True if the account exists on-chain and has data."""
    try:
        async with SolanaAsyncClient(settings.SOLANA_RPC_URL) as client:
            resp = await client.get_account_info(pubkey)
            if resp.value is not None and resp.value.data:
                return True
    except Exception:
        pass
    return False

# USDC Devnet mint (Solana rail only — unset when Solana is not configured)
USDC_MINT = Pubkey.from_string(settings.USDC_MINT_DEVNET) if settings.USDC_MINT_DEVNET else None

router = APIRouter()


def _frontend_origin(request: Request) -> str:
    """Where PayPal should send the payer back to: this deployment's frontend."""
    from ....main import ALLOWED_ORIGINS  # late import — main imports this module

    origin = (request.headers.get("origin") or "").rstrip("/")
    if origin and origin in ALLOWED_ORIGINS:
        return origin
    return (settings.FRONTEND_URL or "http://localhost:5173").rstrip("/")


# ------------------------------------------------------------------
# Background email helper (C1 fix)
# ------------------------------------------------------------------
def _send_email_background(to_email: str, subject: str, html_content: str):
    """Fire‑and‑forget email sending. Does NOT block or fail the current request."""
    async def _send():
        try:
            from ....services.brevo_client import send_email
            await send_email(to_email, subject, html_content)
        except Exception as e:
            logger.warning(f"Background email failed: {e}")
    asyncio.create_task(_send())


@router.post("/", response_model=JobOut, status_code=status.HTTP_201_CREATED)
async def create_job_route(
    job_in: JobCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    job = await create_job(db, current_user.id, job_in)
    await db.commit()
    job = (await get_job_by_id(db, job.id)) or job
    if isinstance(job.location, str):
        from ....core.geo import to_wkt_element
        job.location = to_wkt_element(job.location)

    # Proactive agent: notify nearby providers with matching services (non-blocking)
    asyncio.create_task(_notify_matching_providers(str(job.id), current_user.display_name))

    return job


async def _notify_matching_providers(job_id: str, poster_name: str):
    """Find providers with matching services and send them a proactive notification."""
    try:
        from ....core.database import engine
        from sqlalchemy.ext.asyncio import AsyncSession
        from ....crud.job import get_job_by_id as _get_job
        from ....crud.notification import create_notification
        from ....models.service import ServiceListing
        from ....models.user import User as _User
        import re as _re
        

        async with AsyncSession(engine) as db:
            from sqlalchemy import select as _sel, or_ as _or
            job = await _get_job(db, __import__('uuid').UUID(job_id))
            if not job:
                return

            # Text-match against service titles and descriptions
            words = [w for w in _re.split(r'\W+', job.title.lower()) if len(w) > 3]
            if not words:
                return

            conditions = _or(*[
                ServiceListing.title.ilike(f"%{w}%") for w in words[:5]
            ])
            result = await db.execute(
                _sel(ServiceListing)
                .where(conditions)
                .where(ServiceListing.is_active == True)
                .where(ServiceListing.provider_id != job.client_id)
                .limit(10)
            )
            services = result.scalars().all()

            notified: set = set()
            for svc in services:
                if svc.provider_id in notified:
                    continue
                notified.add(svc.provider_id)
                
                provider = await get_user_by_id(db, svc.provider_id)
                policy = resolve_policy(provider.ai_settings if provider else None)

                if policy.can_auto_apply and await within_guardrails(
                    db, provider.id, feature="auto_apply", cap=policy.daily_apply_cap
                ):
                    # A real, typed task with structured params. This used to be
                    # task_type="generic" with the text "select_job:<id>", which
                    # the executor never parsed — it answered conversationally
                    # instead of applying, so "high" autonomy did nothing.
                    from ....models.agent_task import AgentTask
                    from ....services.agent_policy import AUTONOMY_MARKER
                    db.add(AgentTask(
                        user_id=provider.id,
                        command_text=f"Apply to “{job.title}”",
                        task_type="apply_job",
                        params={
                            "job_id": str(job_id),
                            "title": job.title,
                            AUTONOMY_MARKER: "auto_apply",
                        },
                        status="queued",
                    ))
                    logger.info(
                        "[proactive] queued auto-apply for provider=%s job=%s",
                        provider.id, job_id,
                    )
                else:
                    await create_notification(
                        db,
                        user_id=svc.provider_id,
                        title="New job matching your services",
                        message=f'{poster_name} posted a job: "{job.title}" for ₦{float(job.price):,.0f}. You might be a great fit!',
                        link=f"/dashboard/jobs?jobId={job_id}",
                        type="job",
                    )
            if notified:
                await db.commit()
                logger.info("[proactive] Notified %d providers about job %s", len(notified), job_id)
    except Exception as exc:
        logger.warning("[proactive] Failed to notify providers: %s", exc)


@router.post("/request-service/{service_id}", response_model=JobOut, status_code=status.HTTP_201_CREATED)
async def request_service(
    service_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    from ....crud.service import get_service_by_id
    service = await get_service_by_id(db, service_id)
    if not service:
        raise HTTPException(status_code=404, detail="Service not found")
    if service.provider_id == current_user.id:
        raise HTTPException(status_code=400, detail="You cannot request your own service")

    # Redundancy guard: return existing active job for this service
    from sqlalchemy import select as _select
    existing_result = await db.execute(
        _select(Job)
        .where(Job.client_id == current_user.id)
        .where(Job.service_listing_id == service.id)
        .where(Job.status.notin_(["completed", "cancelled"]))
        .order_by(Job.created_at.asc())
    )
    existing_job = existing_result.scalars().first()
    if existing_job:
        return existing_job

    # Carry the listing's location onto the job so requested jobs appear on the
    # map and in radius search. These jobs used to be created location-less and
    # were therefore invisible to every geo feature.
    request_location = None
    if service.latitude is not None and service.longitude is not None:
        from ....core.geo import to_wkt_point
        request_location = to_wkt_point(service.latitude, service.longitude)

    job = Job(
        client_id=current_user.id,
        provider_id=service.provider_id,
        title=service.title,
        description=f"Request for service: {service.title}",
        price=service.price,
        status="requested",
        service_listing_id=service.id,
        category_id=service.category_id,
        location=request_location,
        contract_job_id=hex(uuid.uuid4().int & 0xFFFFFFFFFFFFFFFF)
    )
    db.add(job)
    await db.commit()
    await db.refresh(job)

    # Auto‑message in the chat room
    from ....crud.message import create_message
    from ....services.ws_manager import manager
    auto = await create_message(
        db, job.id, current_user.id,
        f"{current_user.display_name or 'Someone'} requested this service. Let's discuss the details!"
    )
    await manager.broadcast_new_message(auto)

    # Notify the provider so both the message-nav badge AND the bell light up.
    # (Only reached for a freshly-created job — the redundancy guard returns early.)
    await create_notification(
        db,
        user_id=service.provider_id,
        title=f"New request from {current_user.display_name or 'Someone'}",
        message=f"Someone requested your service “{service.title}”.",
        link=f"/dashboard/messages?jobId={job.id}",
        type="request",
    )
    await db.commit()

    # Background email
    provider = await get_user_by_id(db, service.provider_id)
    if provider and provider.email:
        from ....core.config import settings
        frontend_url = settings.FRONTEND_URL.rstrip('/') if settings.FRONTEND_URL else "https://gigrr.vercel.app"
        _send_email_background(
            to_email=provider.email,
            subject=f"New request for {service.title}",
            html_content=f"<p>{current_user.display_name} has requested your service <strong>{service.title}</strong>. <a href='{frontend_url}/dashboard/jobs/{job.id}'>View request</a></p>"
        )

    return (await get_job_by_id(db, job.id)) or job


@router.post("/direct-inquiry/{target_user_id}", response_model=JobOut)
async def direct_inquiry(
    target_user_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Find or create an active direct conversation / inquiry with another user."""
    if target_user_id == current_user.id:
        raise HTTPException(status_code=400, detail="Cannot start a conversation with yourself")

    target_user = await get_user_by_id(db, target_user_id)
    if not target_user:
        raise HTTPException(status_code=404, detail="User not found")

    # Check for an existing active direct conversation between these two users (price == 0)
    from sqlalchemy import select as _select, or_ as _or, and_ as _and
    from sqlalchemy.orm import selectinload as _selectinload
    existing_result = await db.execute(
        _select(Job)
        .options(_selectinload(Job.milestones))
        .where(
            _or(
                _and(Job.client_id == current_user.id, Job.provider_id == target_user_id),
                _and(Job.client_id == target_user_id, Job.provider_id == current_user.id),
            )
        )
        .where(Job.price == 0)
        .where(Job.status.notin_(["completed", "cancelled"]))
        .order_by(Job.created_at.desc())
    )
    existing_job = existing_result.scalars().first()
    if existing_job:
        return (await get_job_by_id(db, existing_job.id)) or existing_job

    # Create a new inquiry job room
    inquiry_job = Job(
        client_id=current_user.id,
        provider_id=target_user.id,
        title=f"Chat with {target_user.display_name or 'Provider'}",
        description=f"Direct discussion between {current_user.display_name or 'Client'} and {target_user.display_name or 'Provider'}",
        price=0,
        status="requested",
        contract_job_id=hex(uuid.uuid4().int & 0xFFFFFFFFFFFFFFFF),
    )
    db.add(inquiry_job)
    await db.commit()
    await db.refresh(inquiry_job)

    # Initial friendly message so conversation appears in both inboxes
    from ....crud.message import create_message
    from ....services.ws_manager import manager
    auto = await create_message(
        db, inquiry_job.id, current_user.id,
        f"Hi {target_user.display_name or 'there'}! I would like to discuss working with you."
    )
    await manager.broadcast_new_message(auto)

    await create_notification(
        db,
        user_id=target_user.id,
        title=f"New message from {current_user.display_name or 'Someone'}",
        message=f"{current_user.display_name or 'Someone'} started a direct discussion with you.",
        link=f"/dashboard/messages?jobId={inquiry_job.id}",
        type="message",
    )
    await db.commit()

    return (await get_job_by_id(db, inquiry_job.id)) or inquiry_job


@router.post("/{job_id}/link-service/{service_id}", response_model=JobOut)
async def link_service_to_job(
    job_id: uuid.UUID,
    service_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Tag or request a specific service listing inside an existing conversation."""
    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job.client_id != current_user.id and job.provider_id != current_user.id:
        raise HTTPException(status_code=403, detail="You are not a participant in this conversation")
    if job.status not in ("requested", "open"):
        raise HTTPException(status_code=400, detail="Cannot change service on an active contract or funded job")

    from ....crud.service import get_service_by_id
    service = await get_service_by_id(db, service_id)
    if not service:
        raise HTTPException(status_code=404, detail="Service not found")

    job.service_listing_id = service.id
    job.title = service.title
    job.description = f"Request for service: {service.title}"
    job.price = service.price
    job.category_id = service.category_id
    if service.latitude is not None and service.longitude is not None:
        from ....core.geo import to_wkt_point
        job.location = to_wkt_point(service.latitude, service.longitude)

    await db.commit()
    await db.refresh(job)

    # Post an announcement message into the chat room
    from ....crud.message import create_message
    from ....services.ws_manager import manager
    auto = await create_message(
        db, job.id, current_user.id,
        f"Service tagged: \"{service.title}\" for NGN {float(service.price):,.0f}. Terms updated!"
    )
    await manager.broadcast_new_message(auto)

    other_user_id = job.provider_id if current_user.id == job.client_id else job.client_id
    if other_user_id:
        await create_notification(
            db,
            user_id=other_user_id,
            title="Service linked in conversation",
            message=f"{current_user.display_name or 'User'} tagged \"{service.title}\" in your chat.",
            link=f"/dashboard/messages?jobId={job.id}",
            type="request",
        )
        await db.commit()

    return (await get_job_by_id(db, job.id)) or job


@router.post("/{job_id}/accept-request", response_model=JobOut)
async def accept_request(
    job_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job.provider_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only the provider can accept")
    if job.status != "requested":
        raise HTTPException(status_code=400, detail="This job is not in a requested state")

    job.status = "assigned"
    await db.commit()
    job = (await get_job_by_id(db, job.id)) or job

    # In‑app notification via chat
    from ....crud.message import create_message
    from ....services.ws_manager import manager
    auto = await create_message(
        db, job.id, current_user.id,
        f">> {current_user.display_name or 'The provider'} accepted your request for \"{job.title}\". You can now fund the escrow."   
        )
    await manager.broadcast_new_message(auto)

    # Bell Notification to the client
    await create_notification(
        db,
        user_id=job.client_id,
        title="Request Accepted",
        message=f"{current_user.display_name or 'A provider'} accepted your request for \"{job.title}\". You can now fund the escrow.",
        link=f"/dashboard/activity",
        type="accepted",
    )

    # Background email
    client = await get_user_by_id(db, job.client_id)
    if client and client.email:
        _send_email_background(
            to_email=client.email,
            subject="Your service request was accepted",
            html_content=f"<p>{current_user.display_name} accepted your request for <strong>{job.title}</strong>. You can now fund the escrow.</p>"
        )

    return job


class ProposeContractIn(BaseModel):
    title: str
    price: float
    description: Optional[str] = None


@router.post("/{job_id}/propose-contract", response_model=JobOut)
async def propose_contract(
    job_id: uuid.UUID,
    data: ProposeContractIn,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Convert a direct message inquiry or discussion into an agreed contract ready for escrow funding."""
    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job.client_id != current_user.id and job.provider_id != current_user.id:
        raise HTTPException(status_code=403, detail="You are not a participant in this conversation")
    if job.status not in ("requested", "open", "assigned"):
        raise HTTPException(status_code=400, detail="Cannot alter terms of an already funded or active contract")
    if data.price <= 0:
        raise HTTPException(status_code=400, detail="Contract price must be greater than zero")

    job.title = data.title.strip()
    job.price = Decimal(str(data.price))
    if data.description:
        job.description = data.description.strip()
    job.status = "assigned"

    await db.commit()
    await db.refresh(job)

    # Post an announcement message into the chat room
    from ....crud.message import create_message
    from ....services.ws_manager import manager
    auto = await create_message(
        db, job.id, current_user.id,
        f"Contract terms set: \"{job.title}\" for NGN {float(job.price):,.2f}. The customer can now fund escrow."
    )
    await manager.broadcast_new_message(auto)

    other_user_id = job.provider_id if current_user.id == job.client_id else job.client_id
    if other_user_id:
        await create_notification(
            db,
            user_id=other_user_id,
            title="Contract Terms Set",
            message=f"{current_user.display_name or 'The other person'} set contract terms for \"{job.title}\" (NGN {float(job.price):,.2f}).",
            link=f"/dashboard/messages?jobId={job.id}",
            type="work",
        )
        await db.commit()

    return (await get_job_by_id(db, job.id)) or job


@router.get("/exchange-rate")
async def get_exchange_rate():
    """Returns the current NGN/USD exchange rate (cached 60 min)."""
    rate = await get_ngn_usd_rate()
    logger.info(f"[jobs] Exchange rate endpoint: {rate} NGN/USD")
    return {"ngn_per_usd": rate}


@router.get("/my-conversations", response_model=list[JobOut])
async def my_conversations(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """All jobs the user has a chat in.
    Completed or cancelled contract rooms are archived after 7 days to keep the inbox clean.
    Direct messages (status == 'requested' and price == 0) remain permanent.
    """
    from datetime import datetime, timezone, timedelta
    from sqlalchemy import select as _select, or_ as _or, and_ as _and
    from ....models.message import Message

    cutoff = datetime.now(timezone.utc) - timedelta(days=7)
    msg_jobs = _select(Message.job_id).where(Message.sender_id == current_user.id)

    lifecycle_condition = _or(
        Job.status.notin_(["completed", "cancelled"]),
        _and(Job.status == "requested", Job.price == 0),
        Job.updated_at >= cutoff,
        Job.created_at >= cutoff,
    )

    result = await db.execute(
        _select(Job).where(
            _or(
                Job.client_id == current_user.id,
                Job.provider_id == current_user.id,
                Job.id.in_(msg_jobs),
            ),
            lifecycle_condition,
        ).order_by(Job.created_at.desc())
    )
    return result.scalars().unique().all()


@router.get("/{job_id}", response_model=JobOut)
async def get_job_route(
    job_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
):
    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    await _attach_application_counts(db, [job])
    return job


@router.delete("/{job_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_my_job(
    job_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Let the owner delete their OWN job — users own their data. Only allowed
    before any money is in escrow (open / requested / cancelled), and it cleans
    up the attached applications, messages, and scope amendments."""
    from sqlalchemy import delete as _delete
    from ....models.message import Message
    from ....models.application import Application
    from ....models.scope_amendment import ScopeAmendment
    from ....models.notification import Notification

    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    if job.client_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the job owner can delete it")
    if job.status not in ("open", "requested", "cancelled"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only jobs without funds in escrow can be deleted — cancel it first if it's active",
        )

    for model in (Message, Application, ScopeAmendment):
        await db.execute(_delete(model).where(model.job_id == job_id))
    # Drop notifications pointing at this job's chat room.
    await db.execute(_delete(Notification).where(Notification.tag == f"chat:{job_id}"))
    await db.delete(job)
    await db.commit()
    return None


@router.get("/search/nearby", response_model=list[JobOut])
async def search_nearby_jobs(
    lat: float = Query(..., ge=-90, le=90, description="Latitude"),
    lon: float = Query(..., ge=-180, le=180, description="Longitude"),
    radius: float = Query(10.0, ge=0, le=500, description="Radius in km; 0 means no limit"),
    category_id: Optional[str] = Query(None),
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    include_unlocated: bool = Query(False, description="Include open jobs with no resolvable coordinates"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Open jobs within a radius of a point, nearest first.

    The job-side twin of ``/services/search/nearby``. ``radius`` is in
    KILOMETRES (the map used to send 100000 here, which disabled filtering
    entirely). The caller's own jobs are excluded — they belong under "My Jobs".
    """
    try:
        cat = uuid.UUID(category_id) if category_id else None
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid category_id")

    return await get_open_jobs_nearby(
        db,
        latitude=lat,
        longitude=lon,
        radius_km=radius,
        exclude_user_id=current_user.id,
        category_id=cat,
        limit=limit,
        offset=offset,
        include_unlocated=include_unlocated,
    )


@router.get("/", response_model=list[JobOut])
async def list_jobs(
    status_filter: Optional[str] = Query(None, alias="status"),
    lat: Optional[float] = Query(None),
    lon: Optional[float] = Query(None),
    radius: float = Query(10.0),
    category_id: Optional[str] = Query(None),
    my: Optional[str] = Query(None),
    min_price: Optional[float] = Query(None),
    max_price: Optional[float] = Query(None),
    search: Optional[str] = Query(None, alias="search"),
    q: Optional[str] = Query(None, alias="q"),
    sort: Optional[str] = Query(None),
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    client_id = None
    provider_id = None
    if my == "client":
        client_id = current_user.id
    elif my == "provider":
        provider_id = current_user.id

    result = await get_jobs_filtered(
        db,
        client_id=client_id,
        provider_id=provider_id,
        # Public browse (no "my" filter): hide the caller's own jobs — they
        # belong under "My Jobs", not in the open marketplace.
        exclude_user_id=None if (client_id or provider_id) else current_user.id,
        status=status_filter,
        category_id=uuid.UUID(category_id) if category_id else None,
        min_price=min_price,
        max_price=max_price,
        latitude=lat,
        longitude=lon,
        radius_km=radius,
        search_text=search or q,
        sort_by=sort,
        limit=limit,
        offset=offset,
    )
    # The hotness path already attached counts; fill them in for the others
    # (search, geo, "my") so the client always gets the applicant badge.
    if any(getattr(j, "applications_count", None) is None for j in result):
        await _attach_application_counts(db, result)
    return result


async def _attach_application_counts(db: AsyncSession, jobs: list) -> None:
    """Set ``applications_count`` on each job in one aggregate query."""
    from sqlalchemy import func as _func
    from ....models.application import Application
    if not jobs:
        return
    rows = (await db.execute(
        select(Application.job_id, _func.count(Application.id))
        .where(Application.job_id.in_([j.id for j in jobs]))
        .group_by(Application.job_id)
    )).all()
    counts = dict(rows)
    for j in jobs:
        j.applications_count = counts.get(j.id, 0)


@router.post("/{job_id}/assign", response_model=JobOut)
async def assign_job_route(
    job_id: uuid.UUID,
    assign_data: JobAssign,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    if job.client_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the client can assign")
    if job.status != "open":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Job is not open")

    job = await assign_job(db, job, assign_data.provider_id)
    await db.commit()
    job = (await get_job_by_id(db, job.id)) or job

    from ....crud.application import get_applications_for_job
    from ....crud.message import create_message
    from ....services.ws_manager import manager

    # In‑app notification for the hired provider
    auto = await create_message(
        db, job.id, current_user.id,
        f">> {current_user.display_name or 'The client'} hired you for \"{job.title}\"! Once they fund the escrow you can begin work."    
        )
    await manager.broadcast_new_message(auto)

    # Bell Notification to provider
    await create_notification(
        db,
        user_id=assign_data.provider_id,
        title="You're Hired!",
        message=f"{current_user.display_name or 'The client'} assigned you to \"{job.title}\".",
        link=f"/dashboard/activity",
        type="accepted",
    )

    # Background notifications & emails to rejected applicants
    try:
        all_apps = await get_applications_for_job(db, job_id)
        for app in all_apps:
            if app.applicant_id != assign_data.provider_id:
                await create_notification(
                    db,
                    user_id=app.applicant_id,
                    title="Application Update",
                    message=f'Another provider was chosen for "{job.title}". Keep browsing other gigs!',
                    link="/dashboard/jobs",
                    type="system",
                )
                applicant = await get_user_by_id(db, app.applicant_id)
                if applicant and applicant.email:
                    _send_email_background(
                        to_email=applicant.email,
                        subject="Job update – you were not selected",
                        html_content=f"<p>Unfortunately, another provider was chosen for the job <strong>{job.title}</strong>. Keep browsing other jobs!</p>"
                    )
        await db.commit()
    except Exception:
        pass  # non‑critical

    return job

@router.post("/{job_id}/fund", response_model=JobOut)
async def fund_job_route(
    job_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job.client_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only the client can fund")
    if job.status not in ("assigned", "funded"):
        raise HTTPException(status_code=400, detail="Job must be assigned before funding")
    if job.status == "funded":
        return job

    rail = current_rail()
    if rail == "none":
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Payments are not configured on this deployment.",
        )
    if rail == "kora" or kora_escrow.uses_kora(job):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Funding runs through the Kora modal checkout: POST /jobs/{id}/kora/checkout.",
        )

    if paypal_escrow.uses_paypal(job) or rail == "paypal":
        # PayPal escrow is funded by approving a checkout, not by a single call.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Funding runs through PayPal checkout: POST /jobs/{id}/paypal/checkout.",
        )

    client_user = current_user
    client_kp = _get_user_keypair(client_user)
    # Capture what we need as plain locals up front — never touch ORM lazy
    # attributes after a commit/refresh (that caused MissingGreenlet 500s).
    provider_id = job.provider_id
    job_title = job.title
    provider_user = await get_user_by_id(db, provider_id)
    if not provider_user:
        raise HTTPException(status_code=404, detail="Provider not found")
    provider_pubkey = Pubkey.from_string(provider_user.wallet_public_key)

    # Guard: contract_job_id must be set
    if not job.contract_job_id:
        raise HTTPException(
            status_code=400,
            detail="This job has no contract_job_id — it was created before the Solana "
                   "integration. Please delete it and post a new job."
        )

    # Derive escrow PDA using same seeds as contract
    job_id_int = int(job.contract_job_id, 16)
    escrow_pubkey, escrow_bump = Pubkey.find_program_address(
        [b"escrow", bytes(client_kp.pubkey()), job_id_int.to_bytes(8, "little")],
        Pubkey.from_string(settings.GIGR_PROGRAM_ID)
    )

    async def _mark_funded_and_return():
        """Idempotently flip the DB to funded, notify, and return the fresh job.
        Safe to call whether or not the row was already funded."""
        await transition_job_status(db, job_id, ["assigned", "funded"], "funded", str(escrow_pubkey))
        await create_notification(
            db,
            user_id=provider_id,
            title="Escrow Funded",
            message=f'The client has funded the escrow for "{job_title}". You can begin working!',
            link="/dashboard/activity",
            type="payment",
        )
        await db.commit()
        return (await get_job_by_id(db, job_id)) or job

    # --- IDEMPOTENCY CHECK ---
    # If the escrow PDA already exists on-chain, the money is already escrowed.
    if await _get_solana_account(escrow_pubkey):
        return await _mark_funded_and_return()

    # Derive vault ATA
    vault_ata, _ = Pubkey.find_program_address(
        [b"vault", bytes(escrow_pubkey)],
        Pubkey.from_string(settings.GIGR_PROGRAM_ID)
    )

    # Client ATA (source of USDC)
    client_ata, _ = Pubkey.find_program_address(
        [bytes(client_kp.pubkey()), bytes(Pubkey.from_string("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")), bytes(USDC_MINT)],
        Pubkey.from_string("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL")
    )

    # Convert job price (Naira) → USDC micro-units (6 decimals)
    ngn_rate = await get_ngn_usd_rate()
    usd_amount = float(job.price) / ngn_rate
    amount = int(usd_amount * 1_000_000)
    logger.info(f"[fund] NGN rate={ngn_rate:.2f}, price=₦{job.price}, usd={usd_amount:.4f}, lamports={amount}")

    try:
        tx_sig = await init_escrow(
            client_kp=client_kp,
            client_ata=str(client_ata),
            vault_ata=str(vault_ata),
            provider_pubkey=str(provider_pubkey),
            mint=str(USDC_MINT),
            job_id=job_id_int,
            amount=amount,
            escrow_pubkey=str(escrow_pubkey),
        )
    except Exception as e:
        err_str = str(e)
        # The escrow was already created on-chain (a prior attempt succeeded
        # on-chain but failed to save). init fails with "already in use" /
        # custom program error 0x0. The money is escrowed — sync DB and succeed.
        if "already in use" in err_str or "custom program error: 0x0" in err_str:
            if await _get_solana_account(escrow_pubkey):
                return await _mark_funded_and_return()
        if "3012" in err_str or "AccountNotInitialized" in err_str or "AccountNotFound" in err_str:
            detail = "Insufficient USDC: Your wallet lacks the required USDC or the token account is not initialized. Please fund your wallet."
        elif "insufficient lamports" in err_str.lower() or "0x1" in err_str:
            detail = "Transaction failed: Insufficient SOL for network gas fees (platform wallet)."
        elif "3006" in err_str or "ConstraintSeeds" in err_str:
            detail = "Transaction failed: Incorrect PDA derivation for escrow accounts."
        elif "11001" in err_str or "getaddrinfo failed" in err_str or "ConnectError" in err_str:
            detail = "Network error: Unable to connect to the Solana network. Please try again."
        else:
            detail = f"Solana transaction failed: {err_str}"
        raise HTTPException(status_code=400, detail=detail)

    return await _mark_funded_and_return()


def _kora_webhook_url(request: Request) -> str:
    base = (settings.PUBLIC_BASE_URL or "").strip().rstrip("/")
    if not base:
        proto = request.headers.get("x-forwarded-proto") or request.url.scheme
        host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
        base = f"{proto}://{host}" if host else ""
    return f"{base}/api/v1/payments/kora/webhook" if base else "/api/v1/payments/kora/webhook"


@router.post("/{job_id}/kora/checkout")
async def kora_checkout_route(
    job_id: uuid.UUID,
    request: Request,
    body: Optional[KoraCheckoutRequest] = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Prepare Kora modal checkout parameters for a job using authoritative job.price."""
    rail = current_rail()
    if rail == "none":
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Payments are not configured on this deployment.",
        )
    if rail != "kora":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Kora checkout is only available on the Kora rail.",
        )

    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job.client_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only the client can fund")
    if not job.provider_id:
        raise HTTPException(status_code=400, detail="Assign a provider before funding")

    provider = await get_user_by_id(db, job.provider_id)
    if not provider:
        raise HTTPException(status_code=404, detail="Provider not found")

    submitted_amount = body.amount if body else None
    result = await kora_escrow.start_checkout(
        db,
        job,
        current_user,
        provider,
        submitted_amount=submitted_amount,
        notification_url=_kora_webhook_url(request),
    )
    await db.commit()
    return result


@router.post("/{job_id}/paypal/checkout")
async def paypal_checkout_route(
    job_id: uuid.UUID,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Start funding escrow: create a PayPal order and return the approval link.

    The caller (the web app, or an AI agent acting for the client) sends the human
    to ``approval_url``; PayPal brings them back and ``/paypal/capture`` moves the
    money into escrow. Nothing is charged until the client approves in PayPal.
    """
    if current_rail() == "none":
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Payments are not configured on this deployment.",
        )
    if current_rail() != "paypal":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="PayPal checkout is only available on the PayPal rail.",
        )

    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job.client_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only the client can fund")
    if not job.provider_id:
        raise HTTPException(status_code=400, detail="Assign a provider before funding")

    provider = await get_user_by_id(db, job.provider_id)
    if not provider:
        raise HTTPException(status_code=404, detail="Provider not found")

    if not provider.paypal_email:
        # Tell the provider what's blocking the job, then stop.
        await create_notification(
            db,
            user_id=provider.id,
            title="Add your PayPal to get paid",
            message=f'The client is ready to fund "{job.title}" but you have no PayPal account linked.',
            link="/dashboard/profile",
            type="payment",
        )
        await db.commit()

    origin = _frontend_origin(request)
    result = await paypal_escrow.start_checkout(
        db, job, provider,
        client_id=current_user.id,
        return_url=f"{origin}/dashboard/paypal/return?job={job.id}",
        cancel_url=f"{origin}/dashboard/activity?paypal=cancelled&job={job.id}",
    )
    await db.commit()
    return result


@router.post("/{job_id}/paypal/capture", response_model=JobOut)
async def paypal_capture_route(
    job_id: uuid.UUID,
    body: PayPalCapture,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Finish funding: capture the approved PayPal order into escrow (idempotent)."""
    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job.client_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only the client can fund")

    # The same PayPal return link serves both: an order belongs either to the
    # whole job or to one of its milestones.
    milestone = await paypal_escrow.milestone_for_order(db, job.id, body.order_id)
    if milestone:
        await paypal_escrow.capture_milestone_checkout(
            db, job, milestone, body.order_id, actor_id=current_user.id
        )
    else:
        await paypal_escrow.capture_checkout(db, job, body.order_id, actor_id=current_user.id)
    await db.commit()
    await db.refresh(job)
    return job


@router.get("/{job_id}/payment")
async def job_payment_route(
    job_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Where this job's money is, plus the ledger of every PayPal step (client/provider only)."""
    from ....models.payment_event import PaymentEvent

    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if current_user.id not in (job.client_id, job.provider_id):
        raise HTTPException(status_code=403, detail="Not your job")

    rows = (await db.execute(
        select(PaymentEvent)
        .where(PaymentEvent.job_id == job.id, PaymentEvent.kind != "webhook")
        .order_by(PaymentEvent.created_at.asc())
    )).scalars().all()
    if kora_escrow.uses_kora(job):
        stages = await kora_escrow.milestones_of(db, job)
        summary = kora_escrow.payment_summary(job)
        paid_stages = [m for m in stages if m.kora_charge_ref]
        if paid_stages:
            if any(kora_escrow.milestone_held(m) for m in paid_stages):
                summary["state"] = "escrowed"
            elif any(m.status == "released" for m in paid_stages):
                summary["state"] = "released"
            else:
                summary["state"] = "refunded"
            summary["amount"] = float(sum((m.kora_amount or 0) for m in paid_stages))
        return {
            **summary,
            "fee_percent": settings.PLATFORM_FEE_PERCENT,
            "milestones": [
                {
                    "id": str(m.id),
                    "title": m.title,
                    "status": m.status,
                    "amount_usd": None,
                    "amount_ngn": float(m.kora_amount) if m.kora_amount is not None else float(m.amount),
                    "payout_status": m.kora_payout_status,
                }
                for m in stages
                if m.kora_reference or m.kora_charge_ref
            ],
            "events": [
                {
                    "kind": e.kind,
                    "rail": e.rail or "kora",
                    "paypal_id": e.paypal_id or e.kora_reference,
                    "kora_reference": e.kora_reference,
                    "amount": float(e.amount) if e.amount is not None else None,
                    "currency": e.currency,
                    "status": e.status,
                    "detail": e.detail,
                    "created_at": e.created_at.isoformat() if e.created_at else None,
                }
                for e in rows
            ],
        }

    stages = await paypal_escrow.milestones_of(db, job)
    summary = paypal_escrow.payment_summary(job)
    paid_stages = [m for m in stages if m.paypal_capture_id]
    if paid_stages:
        # A staged job has no single capture — summarise from its milestones.
        if any(paypal_escrow.milestone_held(m) for m in paid_stages):
            summary["state"] = "escrowed"
        elif any(m.status == "released" for m in paid_stages):
            summary["state"] = "released"
        else:
            summary["state"] = "refunded"
        summary["amount"] = float(sum((m.paypal_amount or 0) for m in paid_stages))
    return {
        **summary,
        "fee_percent": settings.PLATFORM_FEE_PERCENT,
        "milestones": [
            {
                "id": str(m.id),
                "title": m.title,
                "status": m.status,
                "amount_usd": float(m.paypal_amount) if m.paypal_amount is not None else None,
                "payout_status": m.paypal_payout_status,
            }
            for m in stages
            if m.paypal_order_id or m.paypal_capture_id
        ],
        "events": [
            {
                "kind": e.kind,
                "paypal_id": e.paypal_id,
                "amount": float(e.amount) if e.amount is not None else None,
                "currency": e.currency,
                "status": e.status,
                "detail": e.detail,
                "created_at": e.created_at.isoformat() if e.created_at else None,
            }
            for e in rows
        ],
    }


@router.post("/{job_id}/release", response_model=JobOut)
async def release_job_route(
    job_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if current_rail() == "none":
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Payments are not configured on this deployment. Use POST /jobs/{id}/complete to complete an unfunded job.",
        )

    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    if job.client_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the client can release")
    if job.status not in ("funded", "in_progress", "completed"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Job is not in a releasable state")
    if job.status == "completed":
        return job

    if kora_escrow.uses_kora(job):
        await kora_escrow.release_to_provider(db, job, reason="client_release")
        await db.commit()
        await db.refresh(job)
        return job

    if paypal_escrow.uses_paypal(job):
        await paypal_escrow.release_to_provider(db, job, reason="client_release")
        await db.commit()
        await db.refresh(job)
        return job

    client_user = current_user
    provider_id = job.provider_id
    job_title = job.title
    provider_user = await get_user_by_id(db, provider_id)
    provider_pubkey = Pubkey.from_string(provider_user.wallet_public_key)

    # Guard: contract_job_id must be set
    if not job.contract_job_id:
        raise HTTPException(
            status_code=400,
            detail="This job has no contract_job_id — it was created before the Solana "
                   "integration. Please cancel it and create a new job."
        )

    # Derive escrow PDA and vault ATA
    job_id_int = int(job.contract_job_id, 16)
    escrow_pubkey, _ = Pubkey.find_program_address(
        [b"escrow", bytes(Pubkey.from_string(client_user.wallet_public_key)), job_id_int.to_bytes(8, 'little')],
        Pubkey.from_string(settings.GIGR_PROGRAM_ID)
    )
    vault_ata, _ = Pubkey.find_program_address(
        [b"vault", bytes(escrow_pubkey)],
        Pubkey.from_string(settings.GIGR_PROGRAM_ID)
    )

    async def _mark_completed_and_return():
        """Idempotently flip the DB to completed, notify, and return the fresh job."""
        # Guard: if the job uses staged milestones, the full-release route must not
        # complete it. Each milestone must be released individually so the platform
        # can accurately track partial payments. Attempting a full release on a
        # milestone job is a sign the client is trying to bypass the milestone flow.
        from sqlalchemy import select as _select
        from ....models.milestone import JobMilestone
        ms_res = await db.execute(
            _select(JobMilestone).where(JobMilestone.job_id == job_id)
        )
        milestones = ms_res.scalars().all()
        if milestones:
            unreleased = [m for m in milestones if m.status != "released"]
            if unreleased:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"This job has {len(unreleased)} unreleased milestone(s). "
                        "Each milestone must be released individually before the job "
                        "can be marked as completed."
                    ),
                )
        # All milestones released (or no milestones) — safe to complete.
        await transition_job_status(db, job_id, ["funded", "in_progress"], "completed")
        await create_notification(
            db,
            user_id=provider_id,
            title="Payment Released",
            message=f'The payment for "{job_title}" has been released to your wallet.',
            link="/dashboard/activity",
            type="payment",
        )
        await db.commit()
        return (await get_job_by_id(db, job_id)) or job

    # --- IDEMPOTENCY CHECK ---
    # If the escrow PDA no longer exists, the funds were already released.
    if not await _get_solana_account(escrow_pubkey):
        return await _mark_completed_and_return()

    # Provider ATA – derive and ensure it exists
    from spl.token.instructions import get_associated_token_address
    from ....services.solana_client import ensure_ata_exists

    provider_ata_pubkey = get_associated_token_address(provider_pubkey, USDC_MINT)
    await ensure_ata_exists(get_platform_payer(), provider_pubkey, USDC_MINT)

    try:
        client_kp = _get_user_keypair(client_user)
        tx_sig = await release_escrow(
            client_kp=client_kp,
            provider_ata=str(provider_ata_pubkey),
            vault_ata=str(vault_ata),
            escrow_address=str(escrow_pubkey),
            platform_kp=get_platform_payer()
        )
    except Exception as e:
        err_str = str(e)
        # Escrow already closed => already released on-chain. Sync DB and succeed.
        if "3012" in err_str or "AccountNotInitialized" in err_str or "AccountNotFound" in err_str:
            return await _mark_completed_and_return()
        elif "insufficient lamports" in err_str.lower() or "0x1" in err_str:
            detail = "Transaction failed: Insufficient SOL for network gas/rent fees in your wallet."
        elif "11001" in err_str or "getaddrinfo failed" in err_str or "ConnectError" in err_str:
            detail = "Network error: Unable to connect to the Solana network. Please try again."
        else:
            detail = f"Solana transaction failed: {err_str}"
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)

    return await _mark_completed_and_return()

@router.post("/{job_id}/submit-work", response_model=JobOut)
async def submit_work_route(
    job_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Provider marks the job's work as completed. This moves the job to
    in_progress and starts the auto-release timer: if the client doesn't release
    or dispute within AUTO_RELEASE_SECONDS, the background scanner releases the
    escrow to the provider automatically."""
    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job.provider_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only the provider can submit work")
    rail = current_rail()
    allowed_statuses = ("assigned", "funded", "in_progress") if rail == "none" else ("funded", "in_progress")
    if job.status not in allowed_statuses:
        raise HTTPException(status_code=400, detail="Job must be funded or in progress before submitting work")

    now = datetime.now(timezone.utc)
    was_unfunded = job.status == "assigned" and rail == "none"
    job.status = "in_progress"
    job.work_submitted_at = now
    if not was_unfunded:
        job.auto_release_at = now + timedelta(seconds=settings.AUTO_RELEASE_SECONDS)
    await db.commit()
    job = (await get_job_by_id(db, job.id)) or job

    # In-app + email notification to the client
    from ....crud.message import create_message
    from ....services.ws_manager import manager
    completion_note = (
        f">> {current_user.display_name or 'The provider'} marked \"{job.title}\" as complete. Please review and mark the job completed."
        if was_unfunded
        else f">> {current_user.display_name or 'The provider'} marked \"{job.title}\" as complete. Please review and release the escrow -- it will auto-release if no action is taken."
    )
    auto = await create_message(
        db, job.id, current_user.id,
        completion_note,
    )
    await manager.broadcast_new_message(auto)

    # Notification to client
    await create_notification(
        db,
        user_id=job.client_id,
        title="Work Submitted",
        message=f"{current_user.display_name or 'The provider'} submitted work for \"{job.title}\". Please review it.",
        link=f"/dashboard/activity",
        type="work",
    )

    # from ....services.brevo_client import send_email
    # Background email
    client = await get_user_by_id(db, job.client_id)
    if client and client.email:
        _send_email_background(
            to_email=client.email,
            subject=f"Work submitted for {job.title}",
            html_content=f"<p>{current_user.display_name} marked <strong>{job.title}</strong> as complete. "
                         + ("Review and mark the job completed." if was_unfunded else "Review and release the escrow, or it will auto-release after the review window.")
                         + "</p>"
        )
    return job


@router.post("/{job_id}/complete", response_model=JobOut)
async def complete_job_route(
    job_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Complete a job without moving money when no payment rail is configured."""
    if current_rail() != "none":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Use POST /jobs/{id}/release to complete a job when a payment rail is active.",
        )
    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    if job.client_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the client can mark a job completed")
    if job.status == "completed":
        return job
    if job.status not in ("assigned", "in_progress", "submitted"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Job cannot be completed from status '{job.status}'.",
        )
    job = await update_job_status(db, job, "completed")
    if job.provider_id:
        await create_notification(
            db,
            user_id=job.provider_id,
            title="Job Completed",
            message=f'"{job.title}" was marked completed by the client.',
            link="/dashboard/activity",
            type="job",
        )
    await db.commit()
    return (await get_job_by_id(db, job.id)) or job

@router.post("/{job_id}/cancel", response_model=JobOut)
async def cancel_job_route(
    job_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job.client_id != current_user.id and job.provider_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only involved parties can cancel")
    if job.status in ("completed", "cancelled", "disputed"):
        raise HTTPException(status_code=400, detail="Job cannot be cancelled")

    # Pre‑funding cancellation (either party)
    if job.status not in ("funded", "in_progress"):
        job = await cancel_job_offchain(db, job)

        # Notify the other party
        other_party_id = job.provider_id if current_user.id == job.client_id else job.client_id
        if other_party_id:
            await create_notification(
                db,
                user_id=other_party_id,
                title="Job Cancelled",
                message=f"\"{job.title}\" was cancelled by {current_user.display_name or 'the other party'}.",
                link=f"/dashboard/activity",
                type="cancelled",
            )

        await db.commit()
        return (await get_job_by_id(db, job.id)) or job

    # Post‑funding: only client can cancel (and get the escrow back)
    if job.client_id != current_user.id:
        raise HTTPException(status_code=400, detail="Only client can cancel after funding")

    if kora_escrow.uses_kora(job):
        await kora_escrow.refund_to_client(db, job, reason="cancelled_by_client")
        if job.provider_id:
            await create_notification(
                db,
                user_id=job.provider_id,
                title="Job Cancelled & Payment Refunded",
                message=f'"{job.title}" was cancelled by the client. The held payment was refunded.',
                link="/dashboard/activity",
                type="cancelled",
            )
        await db.commit()
        await db.refresh(job)
        return job

    if paypal_escrow.uses_paypal(job):
        await paypal_escrow.refund_to_client(db, job, reason="cancelled_by_client")
        if job.provider_id:
            await create_notification(
                db,
                user_id=job.provider_id,
                title="Job Cancelled & Escrow Refunded",
                message=f'"{job.title}" was cancelled by the client. The escrow was refunded.',
                link="/dashboard/activity",
                type="cancelled",
            )
        await db.commit()
        await db.refresh(job)
        return job

    client_user = current_user

    # Guard: contract_job_id must be set
    if not job.contract_job_id:
        raise HTTPException(
            status_code=400,
            detail="This job has no contract_job_id — it was created before the Solana "
                   "integration. Please delete it and post a new job."
        )

    job_id_int = int(job.contract_job_id, 16)
    escrow_pubkey, _ = Pubkey.find_program_address(
        [b"escrow", bytes(Pubkey.from_string(client_user.wallet_public_key)), job_id_int.to_bytes(8, "little")],
        Pubkey.from_string(settings.GIGR_PROGRAM_ID)
    )
    vault_ata, _ = Pubkey.find_program_address(
        [b"vault", bytes(escrow_pubkey)],
        Pubkey.from_string(settings.GIGR_PROGRAM_ID)
    )
    from spl.token.instructions import get_associated_token_address
    client_ata = get_associated_token_address(
        Pubkey.from_string(client_user.wallet_public_key), USDC_MINT
    )

    try:
        # await cancel_escrow(
        #     client_pubkey=str(Pubkey.from_string(client_user.wallet_public_key)),
        #     client_ata=str(client_ata),
        #     vault_ata=str(vault_ata),
        #     escrow_address=str(escrow_pubkey),
        # )
        client_kp = _get_user_keypair(client_user)
        await cancel_escrow(
            client_kp=client_kp,
            client_ata=str(client_ata),
            vault_ata=str(vault_ata),
            escrow_address=str(escrow_pubkey),
            platform_kp=get_platform_payer(),      #
        )
    except Exception as e:
        err_str = str(e)
        if "3012" in err_str or "AccountNotInitialized" in err_str or "AccountNotFound" in err_str:
            detail = "Account error: One of the token accounts is missing or not initialized."
        elif "insufficient lamports" in err_str.lower() or "0x1" in err_str:
            detail = "Transaction failed: Insufficient SOL for network gas fees (platform wallet)."
        elif "11001" in err_str or "getaddrinfo failed" in err_str or "ConnectError" in err_str:
            detail = "Network error: Unable to connect to the Solana network. Please try again."
        else:
            detail = f"Solana transaction failed: {err_str}"
        raise HTTPException(status_code=400, detail=detail)

    job = await update_job_status(db, job, "cancelled")
    if job.provider_id:
        await create_notification(
            db,
            user_id=job.provider_id,
            title="Job Cancelled & Escrow Refunded",
            message=f'"{job.title}" was cancelled by the client. The escrow was refunded.',
            link="/dashboard/activity",
            type="cancelled",
        )
    await db.commit()
    return (await get_job_by_id(db, job.id)) or job



# ── Milestone / Incremental Escrow Endpoints ─────────────────────────────────

@router.get("/{job_id}/milestones", response_model=List[MilestoneOut])
async def list_job_milestones(
    job_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """List all milestone escrows for a given job."""
    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    result = await db.execute(
        select(JobMilestone)
        .where(JobMilestone.job_id == job_id)
        .order_by(JobMilestone.milestone_index.asc())
    )
    return result.scalars().all()


@router.post("/{job_id}/milestones", response_model=MilestoneOut, status_code=status.HTTP_201_CREATED)
async def create_job_milestone(
    job_id: uuid.UUID,
    milestone_in: MilestoneCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Create a new staged milestone escrow for a job."""
    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if current_user.id not in (job.client_id, job.provider_id):
        raise HTTPException(status_code=403, detail="Only parties to the job can add milestones")

    new_amount = Decimal(str(milestone_in.amount))
    if new_amount <= 0:
        raise HTTPException(status_code=400, detail="Milestone amount must be greater than zero")

    # Guard: prevent overfunding beyond agreed job price
    job_price = Decimal(str(job.price or 0))
    existing_ms_res = await db.execute(
        select(JobMilestone).where(
            JobMilestone.job_id == job_id,
            JobMilestone.status != "cancelled",
        )
    )
    existing_ms = existing_ms_res.scalars().all()
    current_ms_total = sum(Decimal(str(m.amount or 0)) for m in existing_ms)
    if job_price > 0 and (current_ms_total + new_amount) > job_price:
        remaining_balance = max(Decimal(0), job_price - current_ms_total)
        raise HTTPException(
            status_code=400,
            detail=f"Milestone amount (NGN {float(new_amount):,.2f}) exceeds remaining job balance (NGN {float(remaining_balance):,.2f}).",
        )

    existing_res = await db.execute(
        select(JobMilestone.milestone_index).where(JobMilestone.job_id == job_id)
    )
    indices = existing_res.scalars().all()
    next_index = max(indices, default=0) + 1
    idx = milestone_in.milestone_index or next_index

    milestone = JobMilestone(
        job_id=job_id,
        milestone_index=idx,
        title=milestone_in.title,
        description=milestone_in.description,
        amount=milestone_in.amount,
        status="pending",
        contract_milestone_id=hex(uuid.uuid4().int & 0xFFFFFFFFFFFFFFFF),
    )
    db.add(milestone)
    await db.commit()
    await db.refresh(milestone)

    other_user_id = job.provider_id if current_user.id == job.client_id else job.client_id
    if other_user_id:
        await create_notification(
            db,
            user_id=other_user_id,
            title="New Milestone Added",
            message=f'Milestone "{milestone.title}" (₦{float(milestone.amount):,.0f}) added to "{job.title}".',
            link=f"/dashboard/jobs",
            type="job",
        )
        await db.commit()

    return milestone


@router.post("/{job_id}/milestones/{milestone_id}/fund", response_model=MilestoneOut)
async def fund_job_milestone(
    job_id: uuid.UUID,
    milestone_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Fund an incremental milestone escrow on Solana."""
    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job.client_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only the client can fund a milestone")
    if not job.provider_id:
        raise HTTPException(status_code=400, detail="Job must be assigned to a provider before funding milestones")

    result = await db.execute(
        select(JobMilestone).where(and_(JobMilestone.id == milestone_id, JobMilestone.job_id == job_id))
    )
    milestone = result.scalar_one_or_none()
    if not milestone:
        raise HTTPException(status_code=404, detail="Milestone not found")
    if milestone.status == "funded":
        return milestone
    if milestone.status != "pending":
        raise HTTPException(status_code=400, detail=f"Cannot fund milestone with status '{milestone.status}'")

    rail = current_rail()
    if rail == "none":
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Payments are not configured on this deployment.",
        )
    if rail == "kora" or kora_escrow.uses_kora(job):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Fund this milestone through the Kora modal checkout "
                   f"(POST /jobs/{job_id}/milestones/{milestone_id}/kora/checkout).",
        )

    if paypal_escrow.uses_paypal(job) or rail == "paypal":
        # PayPal milestones are funded by approving a PayPal checkout, which this
        # JSON endpoint can't do — point the caller at the checkout route.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Fund this milestone through PayPal checkout "
                   f"(POST /jobs/{job_id}/milestones/{milestone_id}/paypal/checkout).",
        )

    client_kp = _get_user_keypair(current_user)
    provider_user = await get_user_by_id(db, job.provider_id)
    if not provider_user or not provider_user.wallet_public_key:
        raise HTTPException(status_code=404, detail="Provider wallet not configured")
    provider_pubkey = Pubkey.from_string(provider_user.wallet_public_key)

    milestone_id_int = int(milestone.contract_milestone_id, 16)
    escrow_pubkey, _ = Pubkey.find_program_address(
        [b"escrow", bytes(client_kp.pubkey()), milestone_id_int.to_bytes(8, "little")],
        Pubkey.from_string(settings.GIGR_PROGRAM_ID),
    )

    vault_ata, _ = Pubkey.find_program_address(
        [b"vault", bytes(escrow_pubkey)],
        Pubkey.from_string(settings.GIGR_PROGRAM_ID),
    )

    client_ata, _ = Pubkey.find_program_address(
        [bytes(client_kp.pubkey()), bytes(Pubkey.from_string("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")), bytes(USDC_MINT)],
        Pubkey.from_string("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"),
    )

    ngn_rate = await get_ngn_usd_rate()
    usd_amount = float(milestone.amount) / ngn_rate
    amount = int(usd_amount * 1_000_000)

    account_exists = await _get_solana_account(escrow_pubkey)
    if not account_exists:
        try:
            await init_escrow(
                client_kp=client_kp,
                client_ata=str(client_ata),
                vault_ata=str(vault_ata),
                provider_pubkey=str(provider_pubkey),
                mint=str(USDC_MINT),
                job_id=milestone_id_int,
                amount=amount,
                escrow_pubkey=str(escrow_pubkey),
            )
        except Exception as e:
            err_str = str(e)
            if "already in use" in err_str or "custom program error: 0x0" in err_str:
                pass
            elif "3012" in err_str or "AccountNotInitialized" in err_str or "AccountNotFound" in err_str:
                raise HTTPException(status_code=400, detail="Insufficient USDC: Your wallet lacks the required USDC. Please fund your wallet.")
            elif "insufficient lamports" in err_str.lower() or "0x1" in err_str:
                raise HTTPException(status_code=400, detail="Transaction failed: Insufficient SOL for network gas fees.")
            else:
                raise HTTPException(status_code=400, detail=f"Solana transaction failed: {err_str}")

    milestone.status = "funded"
    milestone.escrow_address = str(escrow_pubkey)
    milestone.funded_at = datetime.now(timezone.utc)

    if job.status in ("open", "assigned"):
        job.status = "in_progress"

    await create_notification(
        db,
        user_id=job.provider_id,
        title="Milestone Escrow Funded",
        message=f'Milestone "{milestone.title}" (₦{float(milestone.amount):,.0f}) has been funded on-chain!',
        link="/dashboard/jobs",
        type="payment",
    )
    await db.commit()
    await db.refresh(milestone)
    return milestone


@router.post("/{job_id}/milestones/{milestone_id}/kora/checkout")
async def kora_milestone_checkout_route(
    job_id: uuid.UUID,
    milestone_id: uuid.UUID,
    request: Request,
    body: Optional[KoraCheckoutRequest] = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Prepare Kora modal checkout parameters for a milestone."""
    rail = current_rail()
    if rail == "none":
        raise HTTPException(status_code=503, detail="Payments are not configured on this deployment.")
    if rail != "kora":
        raise HTTPException(status_code=409, detail="Kora checkout is only available on the Kora rail.")

    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job.client_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only the client can fund a milestone")
    if not job.provider_id:
        raise HTTPException(status_code=400, detail="Assign a provider before funding milestones")

    milestone = (await db.execute(
        select(JobMilestone).where(and_(JobMilestone.id == milestone_id, JobMilestone.job_id == job_id))
    )).scalar_one_or_none()
    if not milestone:
        raise HTTPException(status_code=404, detail="Milestone not found")

    provider = await get_user_by_id(db, job.provider_id)
    if not provider:
        raise HTTPException(status_code=404, detail="Provider not found")

    submitted_amount = body.amount if body else None
    result = await kora_escrow.start_milestone_checkout(
        db,
        job,
        milestone,
        current_user,
        provider,
        submitted_amount=submitted_amount,
        notification_url=_kora_webhook_url(request),
    )
    await db.commit()
    return result


@router.post("/{job_id}/milestones/{milestone_id}/paypal/checkout")
async def paypal_milestone_checkout_route(
    job_id: uuid.UUID,
    milestone_id: uuid.UUID,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Start the PayPal checkout that funds one milestone; the client approves it in PayPal."""
    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job.client_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only the client can fund a milestone")
    if not job.provider_id:
        raise HTTPException(status_code=400, detail="Assign a provider before funding milestones")

    milestone = (await db.execute(
        select(JobMilestone).where(and_(JobMilestone.id == milestone_id, JobMilestone.job_id == job_id))
    )).scalar_one_or_none()
    if not milestone:
        raise HTTPException(status_code=404, detail="Milestone not found")

    provider = await get_user_by_id(db, job.provider_id)
    if not provider:
        raise HTTPException(status_code=404, detail="Provider not found")
    if not provider.paypal_email:
        await create_notification(
            db,
            user_id=provider.id,
            title="Add your PayPal to get paid",
            message=f'The client is ready to fund milestone "{milestone.title}" of "{job.title}" '
                    "but you have no PayPal account linked.",
            link="/dashboard/profile",
            type="payment",
        )
        await db.commit()

    origin = _frontend_origin(request)
    result = await paypal_escrow.start_milestone_checkout(
        db, job, milestone, provider,
        client_id=current_user.id,
        return_url=f"{origin}/dashboard/paypal/return?job={job.id}",
        cancel_url=f"{origin}/dashboard/activity?paypal=cancelled&job={job.id}",
    )
    await db.commit()
    return result


@router.post("/{job_id}/milestones/{milestone_id}/release", response_model=MilestoneOut)
async def release_job_milestone(
    job_id: uuid.UUID,
    milestone_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Release an individual milestone escrow on Solana to the provider."""
    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job.client_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only the client can release milestone payments")

    result = await db.execute(
        select(JobMilestone).where(and_(JobMilestone.id == milestone_id, JobMilestone.job_id == job_id))
    )
    milestone = result.scalar_one_or_none()
    if not milestone:
        raise HTTPException(status_code=404, detail="Milestone not found")
    if milestone.status == "released":
        return milestone
    if milestone.status not in ("funded", "under_review", "submitted") or not milestone.escrow_address:
        raise HTTPException(status_code=400, detail=f"Milestone is not in funded or review state (status={milestone.status})")

    if milestone.kora_charge_ref:
        await kora_escrow.release_milestone(db, job, milestone, reason="client_release")
        await db.commit()
        await db.refresh(milestone)
        return milestone

    if milestone.paypal_capture_id:
        # Funded through PayPal: pay the provider out of the captured escrow.
        await paypal_escrow.release_milestone(db, job, milestone, reason="client_release")
        await db.commit()
        await db.refresh(milestone)
        return milestone

    if current_rail() in ("paypal", "kora"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This milestone was funded on Solana; switch the payment toggle to Solana to release it.",
        )

    client_kp = _get_user_keypair(current_user)
    provider_user = await get_user_by_id(db, job.provider_id)
    provider_pubkey = Pubkey.from_string(provider_user.wallet_public_key)

    from spl.token.instructions import get_associated_token_address
    provider_ata = get_associated_token_address(provider_pubkey, USDC_MINT)
    escrow_pubkey = Pubkey.from_string(milestone.escrow_address)
    vault_ata, _ = Pubkey.find_program_address(
        [b"vault", bytes(escrow_pubkey)],
        Pubkey.from_string(settings.GIGR_PROGRAM_ID),
    )

    if await _get_solana_account(escrow_pubkey):
        try:
            await release_escrow(
                client_kp=client_kp,
                platform_kp=get_platform_payer(),
                provider_ata=str(provider_ata),
                vault_ata=str(vault_ata),
                escrow_address=str(escrow_pubkey),
            )
        except Exception as e:
            err_str = str(e)
            if "already closed" in err_str.lower() or "not found" in err_str.lower():
                pass
            else:
                raise HTTPException(status_code=400, detail=f"Solana release failed: {err_str}")

    milestone.status = "released"
    milestone.released_at = datetime.now(timezone.utc)

    # Check if all milestones are released and the released sum covers the full job price
    all_milestones_res = await db.execute(select(JobMilestone).where(JobMilestone.job_id == job_id))
    all_milestones = all_milestones_res.scalars().all()
    from decimal import Decimal
    total_released = sum(Decimal(str(m.amount or 0)) for m in all_milestones if m.status == "released")
    job_price = Decimal(str(job.price or 0))
    if all_milestones and all(m.status == "released" for m in all_milestones) and (job_price <= 0 or total_released >= job_price):
        job.status = "completed"

    await create_notification(
        db,
        user_id=job.provider_id,
        title="Milestone Released",
        message=f'Milestone "{milestone.title}" (₦{float(milestone.amount):,.0f}) released to your wallet!',
        link="/dashboard/jobs",
        type="payment",
    )
    await db.commit()
    await db.refresh(milestone)
    return milestone


@router.post("/{job_id}/milestones/{milestone_id}/submit-work", response_model=MilestoneOut)
async def submit_milestone_work_route(
    job_id: uuid.UUID,
    milestone_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Provider marks a specific milestone as delivered.

    Moves the milestone to `under_review` and starts the 1-hour auto-release timer:
    during this 1 hour, the client can either release immediately or open a dispute.
    If the review window lapses with no dispute, the background scanner auto-releases
    the milestone escrow to the provider.
    """
    job = await get_job_by_id(db, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if job.provider_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only the provider can deliver work for this milestone")

    result = await db.execute(
        select(JobMilestone).where(and_(JobMilestone.id == milestone_id, JobMilestone.job_id == job_id))
    )
    milestone = result.scalar_one_or_none()
    if not milestone:
        raise HTTPException(status_code=404, detail="Milestone not found")
    if milestone.status not in ("funded", "under_review", "submitted"):
        raise HTTPException(status_code=400, detail="Milestone must be funded before delivering work")

    now = datetime.now(timezone.utc)
    milestone.status = "under_review"
    milestone.work_submitted_at = now
    milestone.auto_release_at = now + timedelta(seconds=settings.AUTO_RELEASE_SECONDS)
    job.status = "in_progress"
    await db.commit()
    await db.refresh(milestone)

    # In-app chat announcement
    from ....crud.message import create_message
    from ....services.ws_manager import manager
    amount_str = f"${milestone.paypal_amount:.2f}" if milestone.paypal_amount else f"₦{float(milestone.amount):,.0f}"
    auto = await create_message(
        db, job.id, current_user.id,
        f">> {current_user.display_name or 'The provider'} delivered milestone \"{milestone.title}\" ({amount_str}). The 1-hour review timer has started. Please review and approve release or dispute."
    )
    await manager.broadcast_new_message(auto)

    # In-app bell notification to client
    await create_notification(
        db,
        user_id=job.client_id,
        title="Milestone Delivered · 1h Review Window",
        message=f"{current_user.display_name or 'The provider'} delivered milestone \"{milestone.title}\". Please review within 1 hour before auto-release.",
        link=f"/dashboard/messages?jobId={job.id}",
        type="work",
    )

    # Email notification to client via Brevo
    client = await get_user_by_id(db, job.client_id)
    if client and client.email:
        frontend_url = settings.FRONTEND_URL.rstrip('/') if settings.FRONTEND_URL else "https://gigrr.vercel.app"
        _send_email_background(
            to_email=client.email,
            subject=f"Milestone Delivered: {milestone.title} ({job.title}) — 1 Hour Review Window",
            html_content=(
                f"<div style='font-family: -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif; line-height: 1.6; color: #111; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #eaeaea; rounded: 12px;'>"
                f"<h2 style='margin-top: 0; font-size: 20px;'>Deliverable Submitted for Review</h2>"
                f"<p><strong>{current_user.display_name}</strong> has delivered the work for milestone: "
                f"<strong>{milestone.title}</strong> ({amount_str}) on project <strong>{job.title}</strong>.</p>"
                f"<div style='background: #f8f9fa; border-left: 4px solid #000; padding: 14px 16px; margin: 20px 0; border-radius: 4px;'>"
                f"<p style='margin: 0 0 8px 0; font-weight: bold;'>⏳ 1-Hour Review Window Active</p>"
                f"<p style='margin: 0; font-size: 13px; color: #555;'>In this window, you can either <strong>Approve & Release</strong> the payment or <strong>Open a Dispute</strong> if revisions or fixes are needed. If no action is taken within 1 hour, the held funds will automatically release to the provider.</p>"
                f"</div>"
                f"<p style='margin-top: 24px;'><a href='{frontend_url}/dashboard/messages?jobId={job.id}' "
                f"style='display: inline-block; background: #000; color: #fff; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-size: 14px; font-weight: 600;'>"
                f"Review Deliverable in Contract Room →</a></p>"
                f"</div>"
            ),
        )

    return milestone