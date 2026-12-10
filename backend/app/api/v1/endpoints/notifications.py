from fastapi import APIRouter, Body, Depends, HTTPException, Header
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Optional
from uuid import UUID
from ....core.dependencies import get_db, get_current_user
from ....crud.notification import create_notification, get_user_notifications, mark_all_as_read
from ....schemas.notification import NotificationActionRequest, NotificationOut
from ....models.notification import Notification
from ....models.user import User

router = APIRouter()

# Bounded idempotency store preventing duplicate mutations when a notification
# action button is double-tapped from a lockscreen or retried by the SW.
_SW_ACTION_RESULTS: dict[str, dict] = {}
_MAX_SW_ACTIONS = 2000


def _record_sw_result(key: str | None, result: dict) -> dict:
    if key:
        if len(_SW_ACTION_RESULTS) >= _MAX_SW_ACTIONS:
            _SW_ACTION_RESULTS.clear()
        _SW_ACTION_RESULTS[key] = result
    return result


@router.get("/", response_model=list[NotificationOut])
async def list_notifications(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Get the 50 most recent notifications for the logged-in user."""
    return await get_user_notifications(db, current_user.id)


@router.post("/read-all", response_model=dict)
async def read_all_notifications(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Mark all unread notifications as read for the logged-in user."""
    await mark_all_as_read(db, current_user.id)
    await db.commit()
    return {"status": "ok"}


@router.post("/{notification_id}/read", response_model=dict)
async def read_one_notification(
    notification_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Mark a single notification as read (e.g. right when the user taps it)."""
    notif = await db.get(Notification, notification_id)
    if not notif or notif.user_id != current_user.id:
        raise HTTPException(status_code=404, detail="Notification not found")
    notif.is_read = True
    await db.commit()
    return {"status": "ok"}


@router.post("/read-conversation", response_model=dict)
async def read_conversation_notifications(
    payload: dict = Body(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Mark every unread message notification for a job's chat as read."""
    job_id = str(payload.get("job_id") or "").strip()
    if not job_id:
        raise HTTPException(status_code=400, detail="job_id is required")
    await db.execute(
        update(Notification)
        .where(Notification.user_id == current_user.id)
        .where(Notification.tag == f"chat:{job_id}")
        .values(is_read=True)
    )
    await db.commit()
    return {"status": "ok"}


@router.post("/sw-action", response_model=dict)
async def execute_sw_notification_action(
    payload: NotificationActionRequest,
    x_idempotency_key: Optional[str] = Header(default=None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Execute a lockscreen notification action directly from the service worker.

    Idempotent across retries and double-taps using `X-Idempotency-Key` or
    `payload.idempotency_key`. Returns confirmation text and target URL so the
    service worker can replace the notification card in place.
    """
    idem_key = (x_idempotency_key or payload.idempotency_key or "").strip() or None
    scoped_key = f"{current_user.id}:{idem_key}" if idem_key else None
    if scoped_key and scoped_key in _SW_ACTION_RESULTS:
        cached = dict(_SW_ACTION_RESULTS[scoped_key])
        cached["idempotent_replay"] = True
        return cached

    action = (payload.action_id or "").strip().lower()

    if payload.notification_id:
        notif = await db.get(Notification, payload.notification_id)
        if notif and notif.user_id == current_user.id:
            notif.is_read = True

    if action in ("dismiss", "mark_read"):
        await db.commit()
        return _record_sw_result(scoped_key, {
            "ok": True,
            "action_id": action,
            "title": "Dismissed",
            "body": "Notification marked as read.",
            "url": "/dashboard",
        })

    if action == "reply":
        reply_text = (payload.reply_text or "").strip()
        if not payload.job_id or not reply_text:
            raise HTTPException(status_code=400, detail="job_id and reply_text are required for reply")
        from ....crud.job import get_job_by_id
        from ....crud.message import create_message
        from ....services.ws_manager import manager
        job = await get_job_by_id(db, payload.job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        if job.client_id != current_user.id and job.provider_id != current_user.id and not payload.applicant_id:
            raise HTTPException(status_code=403, detail="Not a participant on this job")
        msg = await create_message(
            db, job.id, current_user.id, reply_text, applicant_id=payload.applicant_id
        )
        await manager.broadcast_new_message(msg)
        recipient_id = (
            payload.applicant_id if (payload.applicant_id and current_user.id == job.client_id)
            else (job.provider_id if current_user.id == job.client_id else job.client_id)
        )
        if recipient_id:
            await create_notification(
                db,
                user_id=recipient_id,
                title=f"New message from {current_user.display_name or 'Someone'}",
                message=reply_text[:100] + ("..." if len(reply_text) > 100 else ""),
                link=f"/dashboard/messages?jobId={job.id}",
                type="message",
                tag=f"chat:{job.id}",
                image_url=current_user.profile_image_url,
                extra_data={
                    "job_id": str(job.id),
                    "applicant_id": str(payload.applicant_id) if payload.applicant_id else None,
                },
            )
        await db.commit()
        return _record_sw_result(scoped_key, {
            "ok": True,
            "action_id": action,
            "title": "Reply Sent",
            "body": reply_text[:120],
            "url": f"/dashboard/messages?jobId={job.id}",
        })

    if action == "apply_job":
        if not payload.job_id:
            raise HTTPException(status_code=400, detail="job_id is required")
        from ....crud.job import get_job_by_id
        from ....crud.application import create_application, get_application_by_applicant_and_job
        from ....schemas.application import ApplicationCreate
        job = await get_job_by_id(db, payload.job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        existing = await get_application_by_applicant_and_job(db, current_user.id, payload.job_id)
        if existing:
            await db.commit()
            return _record_sw_result(scoped_key, {
                "ok": True,
                "action_id": action,
                "idempotent_replay": True,
                "title": "Already Applied",
                "body": f"Your application for \"{job.title}\" is already active.",
                "url": f"/dashboard/jobs?jobId={job.id}",
            })
        if job.status != "open":
            raise HTTPException(status_code=400, detail="Job is no longer open for applications")
        app_row = await create_application(
            db,
            current_user.id,
            ApplicationCreate(job_id=job.id, message="Applied via quick notification action."),
        )
        if job.client_id:
            await create_notification(
                db,
                user_id=job.client_id,
                title=f"New applicant: {current_user.display_name or 'Someone'}",
                message=f"{current_user.display_name or 'Someone'} applied to \"{job.title}\".",
                link=f"/dashboard/messages?jobId={job.id}",
                type="application",
                tag=f"job:{job.id}",
                image_url=current_user.profile_image_url,
                event_key=f"application-created:{app_row.id}",
                actions=[
                    {
                        "action": "accept_application",
                        "kind": "execute",
                        "title": "Accept",
                        "job_id": str(job.id),
                        "provider_id": str(current_user.id),
                        "application_id": str(app_row.id),
                    },
                    {
                        "action": "decline_application",
                        "kind": "execute",
                        "title": "Decline",
                        "job_id": str(job.id),
                        "application_id": str(app_row.id),
                    },
                ],
                extra_data={
                    "job_id": str(job.id),
                    "provider_id": str(current_user.id),
                    "application_id": str(app_row.id),
                },
            )
            await db.commit()
        return _record_sw_result(scoped_key, {
            "ok": True,
            "action_id": action,
            "title": "Application Submitted",
            "body": f"Applied to \"{job.title}\".",
            "url": f"/dashboard/jobs?jobId={job.id}",
        })

    if action == "accept_application":
        if not payload.job_id or not payload.provider_id:
            raise HTTPException(status_code=400, detail="job_id and provider_id are required")
        from ....crud.job import assign_job, get_job_by_id
        job = await get_job_by_id(db, payload.job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        if job.client_id != current_user.id:
            raise HTTPException(status_code=403, detail="Only the job client can accept an application")
        if job.status != "open":
            if job.provider_id == payload.provider_id:
                await db.commit()
                return _record_sw_result(scoped_key, {
                    "ok": True,
                    "action_id": action,
                    "idempotent_replay": True,
                    "title": "Already Accepted",
                    "body": f"Provider already assigned to \"{job.title}\".",
                    "url": f"/dashboard/messages?jobId={job.id}",
                })
            raise HTTPException(status_code=400, detail="Job is not open")
        await assign_job(db, job, payload.provider_id)
        await create_notification(
            db,
            user_id=payload.provider_id,
            title="You're Hired!",
            message=f"{current_user.display_name or 'The client'} assigned you to \"{job.title}\".",
            link=f"/dashboard/jobs?jobId={job.id}",
            type="accepted",
            tag=f"job:{job.id}",
            image_url=current_user.profile_image_url,
            event_key=f"job-assigned:{job.id}:{payload.provider_id}",
            extra_data={"job_id": str(job.id)},
        )
        await db.commit()
        return _record_sw_result(scoped_key, {
            "ok": True,
            "action_id": action,
            "title": "Applicant Accepted",
            "body": f"Assigned provider to \"{job.title}\".",
            "url": f"/dashboard/messages?jobId={job.id}",
        })

    if action == "decline_application":
        if not payload.application_id:
            raise HTTPException(status_code=400, detail="application_id is required")
        from ....crud.application import delete_application, get_application_by_id
        from ....crud.job import get_job_by_id
        app_row = await get_application_by_id(db, payload.application_id)
        if not app_row:
            await db.commit()
            return _record_sw_result(scoped_key, {
                "ok": True,
                "action_id": action,
                "idempotent_replay": True,
                "title": "Application Declined",
                "body": "Application was already removed.",
                "url": "/dashboard/jobs",
            })
        job = await get_job_by_id(db, app_row.job_id)
        if job and job.client_id != current_user.id:
            raise HTTPException(status_code=403, detail="Only the job client can decline")
        applicant_id = app_row.applicant_id
        await delete_application(db, app_row)
        if job:
            await create_notification(
                db,
                user_id=applicant_id,
                title="Application Update",
                message=f"Your application for \"{job.title}\" was declined.",
                link="/dashboard/jobs",
                type="system",
                tag=f"job:{job.id}",
                event_key=f"application-declined:{payload.application_id}",
            )
            await db.commit()
        return _record_sw_result(scoped_key, {
            "ok": True,
            "action_id": action,
            "title": "Application Declined",
            "body": "The applicant has been updated.",
            "url": "/dashboard/jobs",
        })

    if action == "mark_complete":
        if not payload.job_id:
            raise HTTPException(status_code=400, detail="job_id is required")
        from ....crud.job import get_job_by_id
        job = await get_job_by_id(db, payload.job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        if current_user.id == job.provider_id:
            if job.status == "work_submitted":
                await db.commit()
                return _record_sw_result(scoped_key, {
                    "ok": True,
                    "action_id": action,
                    "idempotent_replay": True,
                    "title": "Already Submitted",
                    "body": f"Work for \"{job.title}\" was already marked complete.",
                    "url": f"/dashboard/jobs?jobId={job.id}",
                })
            if job.status not in ("in_progress", "funded"):
                raise HTTPException(status_code=400, detail=f"Job cannot be marked complete from status '{job.status}'")
            job.status = "work_submitted"
            if job.client_id:
                await create_notification(
                    db,
                    user_id=job.client_id,
                    title="Work Submitted for Review",
                    message=f"{current_user.display_name or 'The provider'} marked \"{job.title}\" complete.",
                    link=f"/dashboard/jobs?jobId={job.id}",
                    type="work",
                    tag=f"job:{job.id}",
                    image_url=current_user.profile_image_url,
                    event_key=f"job-work-submitted:{job.id}",
                    extra_data={"job_id": str(job.id)},
                )
            await db.commit()
            return _record_sw_result(scoped_key, {
                "ok": True,
                "action_id": action,
                "title": "Work Marked Complete",
                "body": f"Submitted \"{job.title}\" for client review.",
                "url": f"/dashboard/jobs?jobId={job.id}",
            })
        elif current_user.id == job.client_id:
            if job.status == "completed":
                await db.commit()
                return _record_sw_result(scoped_key, {
                    "ok": True,
                    "action_id": action,
                    "idempotent_replay": True,
                    "title": "Already Completed",
                    "body": f"\"{job.title}\" is already completed.",
                    "url": f"/dashboard/jobs?jobId={job.id}",
                })
            if job.status not in ("work_submitted", "in_progress"):
                raise HTTPException(status_code=400, detail=f"Job cannot be completed from status '{job.status}'")
            job.status = "completed"
            await db.commit()
            return _record_sw_result(scoped_key, {
                "ok": True,
                "action_id": action,
                "title": "Job Completed",
                "body": f"Marked \"{job.title}\" as completed.",
                "url": f"/dashboard/jobs?jobId={job.id}",
            })
        else:
            raise HTTPException(status_code=403, detail="Not a participant on this job")

    raise HTTPException(status_code=400, detail=f"Unsupported notification action '{action}'")
