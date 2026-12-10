from sqlalchemy import select, update, func
from sqlalchemy.ext.asyncio import AsyncSession
from uuid import UUID
from typing import Any, Dict, List, Optional
import json
import asyncio
import logging
import re
import time
from pywebpush import webpush, WebPushException

logger = logging.getLogger(__name__)

from ..models.notification import Notification
from ..models.push_subscription import PushSubscription
from ..core.config import settings

DEFAULT_NOTIFICATION_IMAGE = "/banners/gigr-notification-banner.png"

# In-memory guard preventing duplicate pushes within the same unit/transaction
# window before DB commit settles. Persisted uniqueness also lives in DB `event_key`.
_SEEN_EVENT_KEYS: dict[str, Notification] = {}
_MAX_SEEN_KEYS = 2000


async def get_user_notifications(db: AsyncSession, user_id: UUID, limit: int = 50) -> List[Notification]:
    result = await db.execute(
        select(Notification)
        .where(Notification.user_id == user_id)
        .order_by(Notification.created_at.desc())
        .limit(limit)
    )
    return result.scalars().all()


# Per-type web-push presentation: icon/badge/image are resolved by the service
# worker, and actions define lockscreen buttons / inline replies.
TYPE_PUSH_OPTIONS: dict[str, dict] = {
    "message": {
        "renotify": True,
        "actions": [
            {
                "action": "reply",
                "type": "text",
                "title": "Reply",
                "placeholder": "Reply without opening Gigr...",
            },
            {"action": "open", "kind": "open", "title": "Open chat"},
        ],
    },
    "accepted": {"requireInteraction": True, "renotify": True},
    "payment": {"requireInteraction": True, "renotify": True},
    "work": {"requireInteraction": True, "renotify": True},
    "cancelled": {"vibrate": [200, 80, 200]},
    "dispute": {"requireInteraction": True, "vibrate": [300, 100, 300]},
    "vouch": {"vibrate": [100, 50, 100, 50, 100]},
    "request": {"requireInteraction": True},
    "application": {"requireInteraction": True, "renotify": True},
    "job": {"renotify": True},
    "agent": {
        "requireInteraction": True,
        "renotify": True,
        "actions": [{"action": "open", "kind": "open", "title": "View Results"}],
    },
}

# Types that should group/coalesce per thread/job/task instead of stacking.
TAGGED_TYPES = {"message", "job", "work", "payment", "agent", "accepted"}


def build_push_payload(
    title: str,
    message: str,
    link: str | None = "/",
    type: str = "system",
    tag: str | None = None,
    image_url: str | None = None,
    actions: Optional[List[Dict[str, Any]]] = None,
    extra_data: Optional[Dict[str, Any]] = None,
    event_key: str | None = None,
    renotify: Optional[bool] = None,
    notification_id: str | None = None,
) -> Dict[str, Any]:
    """Build the Web Push JSON payload consumed by `frontend/src/sw.js`."""
    opts = dict(TYPE_PUSH_OPTIONS.get(type, {}))
    resolved_actions: List[Dict[str, Any]] = []
    raw_actions = actions if actions is not None else opts.pop("actions", [])
    if isinstance(raw_actions, list):
        resolved_actions = [dict(a) for a in raw_actions[:2]]

    push_tag = tag
    if push_tag is None and type in TAGGED_TYPES:
        push_tag = f"gigr:{type}"

    data_block: Dict[str, Any] = {
        "url": link or "/",
        "type": type,
        "actions": resolved_actions,
    }
    if notification_id:
        data_block["notification_id"] = notification_id
    if event_key:
        data_block["event_key"] = event_key
    if push_tag:
        data_block["tag"] = push_tag
    if extra_data:
        for k, v in extra_data.items():
            if v is not None:
                data_block[k] = str(v) if isinstance(v, UUID) else v

    payload: Dict[str, Any] = {
        "title": title,
        "body": message,
        "url": link or "/",
        "type": type,
        "icon": "/icon.png",
        "badge": "/icon.png",
        "image": image_url or DEFAULT_NOTIFICATION_IMAGE,
        "vibrate": [100, 50, 100],
        "timestamp": int(time.time() * 1000),
        "actions": resolved_actions,
        "data": data_block,
    }
    payload.update(opts)
    if renotify is not None:
        payload["renotify"] = renotify
    elif push_tag:
        payload["renotify"] = True
    if push_tag:
        payload["tag"] = push_tag
    if event_key:
        payload["event_key"] = event_key
    return payload


async def create_notification(
    db: AsyncSession,
    user_id: UUID,
    title: str,
    message: str,
    link: str | None = None,
    type: str = "system",
    tag: str | None = None,
    image_url: str | None = None,
    actions: Optional[List[Dict[str, Any]]] = None,
    extra_data: Optional[Dict[str, Any]] = None,
    event_key: str | None = None,
    renotify: Optional[bool] = None,
) -> Notification:
    # 1. Event-key deduplication: retried events / double triggers produce ONE notification.
    if event_key:
        if event_key in _SEEN_EVENT_KEYS:
            return _SEEN_EVENT_KEYS[event_key]
        existing_by_key = (
            await db.execute(
                select(Notification).where(Notification.event_key == event_key).limit(1)
            )
        ).scalar_one_or_none()
        if existing_by_key is not None:
            _SEEN_EVENT_KEYS[event_key] = existing_by_key
            return existing_by_key

    # 2. Message notifications coalesce per conversation: instead of stacking one
    # row per message, bump the existing unread notification.
    if type == "message" and tag:
        existing = (
            await db.execute(
                select(Notification)
                .where(Notification.user_id == user_id)
                .where(Notification.type == "message")
                .where(Notification.tag == tag)
                .where(Notification.is_read == False)
                .order_by(Notification.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if existing:
            existing.title = title
            existing.message = message
            existing.link = link
            if image_url:
                existing.image_url = image_url
            existing.created_at = func.now()
            push_payload = build_push_payload(
                title=title,
                message=message,
                link=link,
                type=type,
                tag=tag,
                image_url=image_url,
                actions=actions,
                extra_data=extra_data,
                event_key=event_key,
                renotify=True if renotify is None else renotify,
                notification_id=str(existing.id) if existing.id else None,
            )
            existing.payload_json = json.dumps(push_payload)
            if settings.VAPID_PRIVATE_KEY and settings.VAPID_CLAIM_EMAIL:
                asyncio.create_task(_send_web_push(user_id, push_payload))
            return existing

    push_payload = build_push_payload(
        title=title,
        message=message,
        link=link,
        type=type,
        tag=tag,
        image_url=image_url,
        actions=actions,
        extra_data=extra_data,
        event_key=event_key,
        renotify=renotify,
    )

    notif = Notification(
        user_id=user_id,
        title=title,
        message=message,
        link=link,
        type=type,
        tag=tag,
        event_key=event_key,
        image_url=image_url,
        payload_json=json.dumps(push_payload),
    )
    db.add(notif)

    if event_key:
        if len(_SEEN_EVENT_KEYS) >= _MAX_SEEN_KEYS:
            _SEEN_EVENT_KEYS.clear()
        _SEEN_EVENT_KEYS[event_key] = notif

    if settings.VAPID_PRIVATE_KEY and settings.VAPID_CLAIM_EMAIL:
        asyncio.create_task(_send_web_push(user_id, push_payload))

    return notif


async def _send_web_push(user_id: UUID, base_payload: Dict[str, Any]):
    """Send rich web pushes using a fresh DB session."""
    from ..core.database import async_session

    try:
        async with async_session() as db:
            result = await db.execute(
                select(PushSubscription).where(PushSubscription.user_id == user_id)
            )
            subs = result.scalars().all()
            if not subs:
                return

            for sub in subs:
                sub_info = {
                    "endpoint": sub.endpoint,
                    "keys": sub.keys,
                }
                payload = dict(base_payload)
                payload["platform"] = _platform_from_ua(sub.user_agent)
                data_section = dict(payload.get("data") or {})
                data_section["platform"] = payload["platform"]
                payload["data"] = data_section
                payload_json = json.dumps(payload)
                try:
                    await asyncio.to_thread(
                        webpush,
                        subscription_info=sub_info,
                        data=payload_json,
                        vapid_private_key=settings.VAPID_PRIVATE_KEY,
                        vapid_claims={"sub": settings.VAPID_CLAIM_EMAIL},
                    )
                except WebPushException as ex:
                    logger.warning("[WebPush] Failed for endpoint %s: %s", sub.endpoint, ex)
                    if ex.response and ex.response.status_code == 410:
                        await db.delete(sub)
                        await db.commit()
    except Exception as e:
        logger.error(
            "[WebPush] Error triggering push: %s. If this mentions deserializing "
            "the key, VAPID_PRIVATE_KEY is truncated or in the old SEC1 format — "
            "regenerate it and update the env var.",
            e,
        )


def _platform_from_ua(ua: str | None) -> str:
    """Best-effort platform detection for the notification-click behaviour."""
    if not ua:
        return "desktop"
    u = ua.lower()
    if "android" in u:
        return "android"
    if re.search(r"iphone|ipad|ipod", u):
        return "ios"
    return "desktop"


async def mark_all_as_read(db: AsyncSession, user_id: UUID) -> None:
    await db.execute(
        update(Notification)
        .where(Notification.user_id == user_id)
        .where(Notification.is_read == False)
        .values(is_read=True)
    )
