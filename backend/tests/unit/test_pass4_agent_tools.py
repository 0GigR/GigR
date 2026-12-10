"""Unit tests covering Pass 4 agent tools, confirmation gates, and task completion push."""

from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
import uuid

from app.api.v1.endpoints.ai import notify_agent_task_completed
from app.services.agent_tools import execute_tool, tool_names


def test_tool_inventory_covers_every_pass4_user_action():
    names = set(tool_names())
    expected = {
        "post_job",
        "search_services",
        "apply_to_job",
        "list_job_applications",
        "accept_application",
        "decline_application",
        "send_message",
        "agree_price",
        "prepare_escrow_payment",
        "quote_job_payment",
        "release_escrow_payment",
        "raise_dispute",
        "leave_review",
        "edit_listing",
        "pause_listing",
        "verify_payout_account",
        "payment_status",
        "navigate",
    }
    missing = expected - names
    assert not missing, f"Missing tools: {missing}"


async def test_navigate_includes_map_and_payments():
    db = AsyncMock()
    user = SimpleNamespace(id=uuid.uuid4())
    r_map = await execute_tool(db, user, "navigate", {"page": "map"})
    r_pay = await execute_tool(db, user, "navigate", {"page": "payments"})
    assert r_map == {"ok": True, "route": "/dashboard/map", "page": "map"}
    assert r_pay == {"ok": True, "route": "/dashboard/payments", "page": "payments"}


async def test_accept_and_decline_application_tools():
    client_id = uuid.uuid4()
    provider_id = uuid.uuid4()
    job_id = uuid.uuid4()
    app_id = uuid.uuid4()

    client_user = SimpleNamespace(id=client_id, display_name="Ada", profile_image_url=None)
    provider_user = SimpleNamespace(id=provider_id, display_name="Kosi", profile_image_url=None)
    fake_job = SimpleNamespace(
        id=job_id, title="Fix Sink", client_id=client_id, provider_id=None, status="open", price=Decimal("15000")
    )
    fake_app = SimpleNamespace(id=app_id, job_id=job_id, applicant_id=provider_id, proposed_price=Decimal("14000"))

    db = AsyncMock()
    db.flush = AsyncMock()

    async def _assign(_db, job, pid):
        job.provider_id = pid
        job.status = "assigned"
        return job

    with (
        patch("app.crud.application.get_application_by_id", new=AsyncMock(return_value=fake_app)),
        patch("app.crud.job.get_job_by_id", new=AsyncMock(return_value=fake_job)),
        patch("app.crud.job.assign_job", side_effect=_assign),
        patch("app.crud.user.get_user_by_id", new=AsyncMock(return_value=provider_user)),
        patch("app.crud.message.create_message", new=AsyncMock(return_value=SimpleNamespace(id=uuid.uuid4()))),
        patch("app.services.ws_manager.manager.broadcast_new_message", new=AsyncMock()),
        patch("app.crud.notification.create_notification", new=AsyncMock()),
    ):
        res_accept = await execute_tool(db, client_user, "accept_application", {"application_id": str(app_id)})

    assert res_accept["ok"] is True
    assert res_accept["provider_name"] == "Kosi"
    assert res_accept["status"] == "assigned"
    assert fake_job.price == Decimal("14000")

    with (
        patch("app.crud.application.get_application_by_id", new=AsyncMock(return_value=fake_app)),
        patch("app.crud.job.get_job_by_id", new=AsyncMock(return_value=fake_job)),
        patch("app.crud.application.delete_application", new=AsyncMock()) as del_mock,
        patch("app.crud.notification.create_notification", new=AsyncMock()),
    ):
        res_decline = await execute_tool(db, client_user, "decline_application", {"application_id": str(app_id)})

    assert res_decline["ok"] is True
    assert res_decline["declined"] is True
    del_mock.assert_awaited_once()


async def test_raise_dispute_is_confirmation_gated_and_review_creates_vouch():
    client_id = uuid.uuid4()
    provider_id = uuid.uuid4()
    job_id = uuid.uuid4()

    client_user = SimpleNamespace(id=client_id, display_name="Ada", profile_image_url=None)
    provider_user = SimpleNamespace(id=provider_id, display_name="Kosi")
    active_job = SimpleNamespace(
        id=job_id,
        title="Electrical Rewiring",
        client_id=client_id,
        provider_id=provider_id,
        status="funded",
        price=Decimal("32000"),
    )

    db = AsyncMock()
    db.flush = AsyncMock()

    with (
        patch("app.crud.job.get_job_by_id", new=AsyncMock(return_value=active_job)),
        patch("app.crud.dispute.get_dispute_by_job", new=AsyncMock(return_value=None)),
        patch("app.crud.user.get_user_by_id", new=AsyncMock(return_value=provider_user)),
        patch("app.crud.dispute.create_dispute", new=AsyncMock()) as create_disp,
    ):
        # Without confirm=True -> asks for confirmation naming amount, recipient, and job.
        gate = await execute_tool(
            db, client_user, "raise_dispute", {"job_id": str(job_id), "reason": "Incomplete work"}
        )
        assert gate["ok"] is False
        assert gate["confirmation_required"] is True
        assert gate["recipient"] == "Kosi"
        assert gate["amount"] == 32000.0
        assert "Electrical Rewiring" in gate["prompt"]
        create_disp.assert_not_awaited()

        # With confirm=True -> creates dispute cleanly.
        fake_dispute = SimpleNamespace(id=uuid.uuid4())
        create_disp.return_value = fake_dispute
        with patch("app.crud.notification.create_notification", new=AsyncMock()):
            confirmed = await execute_tool(
                db,
                client_user,
                "raise_dispute",
                {"job_id": str(job_id), "reason": "Incomplete work", "confirm": True},
            )
        assert confirmed["ok"] is True
        assert confirmed["status"] == "disputed"
        assert active_job.status == "disputed"

    # leave_review creates a Kora vouch on a completed job
    completed_job = SimpleNamespace(
        id=job_id,
        title="Electrical Rewiring",
        client_id=client_id,
        provider_id=provider_id,
        status="completed",
        payment_rail="kora",
        kora_reference="job-ref-1",
        kora_charge_ref="chg-1",
        kora_payout_reference="pay-1",
        escrow_address="kora:chg-1",
    )
    with (
        patch("app.crud.job.get_job_by_id", new=AsyncMock(return_value=completed_job)),
        patch("app.crud.vouch.get_vouch_by_job", new=AsyncMock(return_value=None)),
        patch("app.crud.vouch.create_vouch", new=AsyncMock(return_value=SimpleNamespace(id=uuid.uuid4()))) as vouch_mock,
        patch("app.crud.notification.create_notification", new=AsyncMock()),
    ):
        rev = await execute_tool(db, client_user, "leave_review", {"job_id": str(job_id)})
    assert rev["ok"] is True
    vouch_mock.assert_awaited_once()


async def test_edit_pause_message_agree_and_verify_payout_tools():
    uid = uuid.uuid4()
    other_id = uuid.uuid4()
    svc_id = uuid.uuid4()
    job_id = uuid.uuid4()

    user = SimpleNamespace(id=uid, display_name="Kosi", profile_image_url=None)
    svc = SimpleNamespace(id=svc_id, provider_id=uid, title="Old Title", description="Desc", price=Decimal("5000"), is_active=True)
    job = SimpleNamespace(id=job_id, title="Fix Door", client_id=other_id, provider_id=uid, status="assigned", price=Decimal("10000"))

    db = AsyncMock()
    db.flush = AsyncMock()

    with patch("app.crud.service.get_service_by_id", new=AsyncMock(return_value=svc)):
        ed = await execute_tool(db, user, "edit_listing", {"listing_id": str(svc_id), "title": "New Title", "price": 7500})
        assert ed["ok"] is True
        assert ed["title"] == "New Title"
        assert ed["price"] == 7500.0

        ps = await execute_tool(db, user, "pause_listing", {"listing_id": str(svc_id), "paused": True})
        assert ps["ok"] is True
        assert ps["paused"] is True
        assert svc.is_active is False

    with (
        patch("app.crud.job.get_job_by_id", new=AsyncMock(return_value=job)),
        patch("app.crud.message.create_message", new=AsyncMock(return_value=SimpleNamespace(id=uuid.uuid4()))),
        patch("app.services.ws_manager.manager.broadcast_new_message", new=AsyncMock()),
        patch("app.crud.notification.create_notification", new=AsyncMock()),
    ):
        msg_res = await execute_tool(db, user, "send_message", {"job_id": str(job_id), "content": "On my way"})
        assert msg_res["ok"] is True

        agree_res = await execute_tool(db, user, "agree_price", {"job_id": str(job_id), "price": 12000})
        assert agree_res["ok"] is True
        assert agree_res["price"] == 12000.0

    verified_user = SimpleNamespace(
        id=uid,
        kora_payout_verified=True,
        kora_payout_type="bank_account",
        kora_bank_name="UBA",
        kora_account_name="Kosi Adeyemi",
        kora_account_number="1234567890",
        kora_mobile_operator=None,
        kora_mobile_number=None,
        kora_currency="NGN",
    )
    with patch("app.services.kora_escrow.verify_and_save_payout_account", new=AsyncMock(return_value=verified_user)):
        vp = await execute_tool(
            db, user, "verify_payout_account", {"payout_type": "bank_account", "bank_code": "033", "account_number": "1234567890"}
        )
    assert vp["ok"] is True
    assert vp["verified"] is True
    assert vp["account_name"] == "Kosi Adeyemi"


async def test_long_agent_run_notifies_on_completion():
    tid = uuid.uuid4()
    uid = uuid.uuid4()
    task = SimpleNamespace(
        id=tid,
        user_id=uid,
        status="completed",
        task_type="find_service",
        command_text="find a plumber near lekki",
        result={
            "message": "Found 2 plumbers near Lekki Phase 1.",
            "services": [{"id": "s1", "title": "Emergency Plumbing"}],
        },
        completed_at=datetime.now(timezone.utc),
    )
    db = AsyncMock()
    with patch("app.crud.notification.create_notification", new=AsyncMock()) as notif_mock:
        await notify_agent_task_completed(db, task)

    notif_mock.assert_awaited_once()
    kwargs = notif_mock.call_args.kwargs
    assert kwargs["type"] == "agent"
    assert kwargs["tag"] == f"agent-task:{tid}"
    assert kwargs["event_key"] == f"agent-task-done:{tid}"
    assert kwargs["link"] == "/dashboard/map"
    assert "Shortlist Ready" in kwargs["title"]
