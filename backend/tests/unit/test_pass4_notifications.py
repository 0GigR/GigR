"""Unit tests for Pass 4 rich push notifications, event_key dedup, and idempotent SW actions."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
import uuid

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.dependencies import get_current_user, get_db
from app.crud.notification import (
    DEFAULT_NOTIFICATION_IMAGE,
    _SEEN_EVENT_KEYS,
    build_push_payload,
    create_notification,
)
from app.api.v1.endpoints.notifications import _SW_ACTION_RESULTS, router as notifications_router


def test_build_push_payload_includes_rich_media_actions_tag_and_reply():
    payload = build_push_payload(
        title="New message from Kosi",
        message="Can you come at 2pm?",
        link="/dashboard/messages?jobId=job-1",
        type="message",
        tag="chat:job-1",
        image_url="https://cdn.example.com/kosi.jpg",
        extra_data={"job_id": "job-1"},
    )
    assert payload["title"] == "New message from Kosi"
    assert payload["body"] == "Can you come at 2pm?"
    assert payload["image"] == "https://cdn.example.com/kosi.jpg"
    assert payload["tag"] == "chat:job-1"
    assert payload["renotify"] is True
    assert payload["data"]["url"] == "/dashboard/messages?jobId=job-1"
    assert payload["data"]["job_id"] == "job-1"
    actions = {a["action"]: a for a in payload["actions"]}
    assert "reply" in actions
    assert actions["reply"]["type"] == "text"
    assert "open" in actions


def test_build_push_payload_uses_default_banner_when_image_omitted():
    payload = build_push_payload(
        title="Nearby Job Match",
        message="Fix cracked iPhone screen · NGN 45,000",
        link="/dashboard/jobs?jobId=job-2",
        type="job",
        tag="job:job-2",
        actions=[
            {"action": "apply_job", "kind": "execute", "title": "Apply", "job_id": "job-2"},
            {"action": "open", "kind": "open", "title": "View"},
        ],
    )
    assert payload["image"] == DEFAULT_NOTIFICATION_IMAGE
    assert [a["title"] for a in payload["actions"]] == ["Apply", "View"]
    assert payload["tag"] == "job:job-2"
    assert payload["renotify"] is True


async def test_create_notification_event_key_deduplicates_duplicate_trigger():
    _SEEN_EVENT_KEYS.clear()
    user_id = uuid.uuid4()
    db = AsyncMock()
    empty_res = MagicMock()
    empty_res.scalar_one_or_none.return_value = None
    db.execute = AsyncMock(return_value=empty_res)
    db.add = MagicMock()

    push_calls = []

    def _fake_create_task(coro):
        push_calls.append(coro)
        coro.close()
        return MagicMock()

    with (
        patch("app.crud.notification.settings.VAPID_PRIVATE_KEY", "fake-vapid"),
        patch("app.crud.notification.settings.VAPID_CLAIM_EMAIL", "mailto:dev@gigr.app"),
        patch("app.crud.notification.asyncio.create_task", side_effect=_fake_create_task),
    ):
        first = await create_notification(
            db,
            user_id=user_id,
            title="New Applicant",
            message="Kosi applied",
            link="/dashboard/jobs?jobId=j1",
            type="application",
            tag="job:j1",
            event_key="application-created:app-99",
        )
        second = await create_notification(
            db,
            user_id=user_id,
            title="New Applicant",
            message="Kosi applied",
            link="/dashboard/jobs?jobId=j1",
            type="application",
            tag="job:j1",
            event_key="application-created:app-99",
        )

    assert first is second
    assert db.add.call_count == 1
    assert len(push_calls) == 1


def test_sw_action_endpoint_idempotency_and_missing_auth():
    _SW_ACTION_RESULTS.clear()
    app = FastAPI()
    app.include_router(notifications_router, prefix="/api/v1/notifications")

    # Without auth override, missing bearer token must return 401 so SW falls back to openWindow.
    unauth_client = TestClient(app)
    resp_unauth = unauth_client.post(
        "/api/v1/notifications/sw-action",
        json={"action_id": "apply_job", "job_id": str(uuid.uuid4())},
    )
    assert resp_unauth.status_code == 401

    user_id = uuid.uuid4()
    job_id = uuid.uuid4()
    fake_user = SimpleNamespace(
        id=user_id,
        display_name="Kosi Provider",
        profile_image_url="https://cdn.example.com/p.jpg",
    )
    fake_job = SimpleNamespace(
        id=job_id,
        title="Emergency Plumbing Repair",
        client_id=uuid.uuid4(),
        provider_id=None,
        status="open",
    )
    db = AsyncMock()
    db.commit = AsyncMock()

    app.dependency_overrides[get_current_user] = lambda: fake_user
    app.dependency_overrides[get_db] = lambda: db

    create_calls = 0

    async def _fake_create_app(_db, _uid, _schema):
        nonlocal create_calls
        create_calls += 1
        return SimpleNamespace(id=uuid.uuid4())

    with (
        patch("app.crud.job.get_job_by_id", new=AsyncMock(return_value=fake_job)),
        patch(
            "app.crud.application.get_application_by_applicant_and_job",
            new=AsyncMock(return_value=None),
        ),
        patch("app.crud.application.create_application", side_effect=_fake_create_app),
        patch("app.api.v1.endpoints.notifications.create_notification", new=AsyncMock()),
    ):
        client = TestClient(app)
        headers = {"X-Idempotency-Key": "tap-apply-123"}
        r1 = client.post(
            "/api/v1/notifications/sw-action",
            headers=headers,
            json={"action_id": "apply_job", "job_id": str(job_id)},
        )
        r2 = client.post(
            "/api/v1/notifications/sw-action",
            headers=headers,
            json={"action_id": "apply_job", "job_id": str(job_id)},
        )

    assert r1.status_code == 200
    assert r1.json()["ok"] is True
    assert r1.json()["title"] == "Application Submitted"
    assert r2.status_code == 200
    assert r2.json()["idempotent_replay"] is True
    assert create_calls == 1
