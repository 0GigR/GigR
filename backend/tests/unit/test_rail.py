"""The payment rail is chosen per request (X-Payment-Rail), not globally."""
import pytest

from app.core import rail
from app.core.config import settings


@pytest.fixture
def all_rails(monkeypatch):
    monkeypatch.setattr(settings, "KORA_SECRET_KEY", "sk_test_x")
    monkeypatch.setattr(settings, "KORA_PUBLIC_KEY", "pk_test_x")
    monkeypatch.setattr(settings, "PAYPAL_CLIENT_ID", "id")
    monkeypatch.setattr(settings, "PAYPAL_CLIENT_SECRET", "secret")
    for name in ("GIGR_PROGRAM_ID", "SOLANA_RPC_URL", "PLATFORM_KEYPAIR",
                 "WALLET_ENCRYPTION_KEY", "USDC_MINT_DEVNET"):
        monkeypatch.setattr(settings, name, "x")


def test_all_rails_offered_when_configured(all_rails):
    assert set(settings.available_rails) == {"kora", "solana", "paypal"}


def test_default_rail_is_kora_and_accepts_none(all_rails, monkeypatch):
    assert settings.default_rail == "solana"
    monkeypatch.setattr(settings, "PAYMENT_RAIL", "none")
    assert settings.default_rail == "none"
    monkeypatch.setattr(settings, "PAYMENT_RAIL", "solana")
    assert settings.default_rail == "solana"


def test_header_choice_wins_over_default(all_rails):
    for chosen in ("paypal", "solana", "none", "kora"):
        token = rail.set_request_rail(chosen)
        try:
            assert rail.current_rail() == chosen
        finally:
            rail.reset_request_rail(token)
    assert rail.current_rail() == "solana"


def test_unknown_value_falls_back_to_default(all_rails):
    token = rail.set_request_rail("bogus")
    try:
        assert rail.current_rail() == "solana"
    finally:
        rail.reset_request_rail(token)


def test_agent_task_context_is_readopted(all_rails):
    """The agent worker has no request; it restores the rail and frontend the task was queued from."""
    rail.adopt("paypal", "https://pay.example.com/")
    try:
        assert rail.current_rail() == "paypal"
        assert rail.current_frontend_url() == "https://pay.example.com"
    finally:
        rail.adopt(None, None)
    assert rail.current_rail() == "solana"


async def test_every_request_carries_the_rail_end_to_end(all_rails, monkeypatch):
    """Middleware -> contextvar -> endpoint, and CORS lets the custom header through."""
    import httpx
    from app.main import app

    monkeypatch.setattr(settings, "PAYPAL_CLIENT_ID", "id")
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
        for want in ("kora", "none", "paypal", "solana"):
            r = await c.get("/api/v1/config/public", headers={"X-Payment-Rail": want})
            assert r.json()["payment_rail"] == want
        pre = await c.options("/api/v1/config/public", headers={
            "Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "x-payment-rail,authorization"})
        assert pre.status_code == 200
        assert "x-payment-rail" in pre.headers["access-control-allow-headers"].lower()


def test_agent_task_stamps_rail_without_a_column_default():
    """The startup migration renders column defaults as SQL, so these must have none."""
    from app.models.agent_task import AgentTask, _stamp_caller_context

    for name in ("payment_rail", "frontend_origin"):
        assert AgentTask.__table__.c[name].default is None

    rail.adopt("paypal", "https://pay.example.com")
    try:
        task = AgentTask(user_id=None, command_text="x")
        _stamp_caller_context(None, None, task)
        assert (task.payment_rail, task.frontend_origin) == ("paypal", "https://pay.example.com")
    finally:
        rail.adopt(None, None)


def test_no_column_in_the_schema_has_a_callable_default_the_migration_would_choke_on():
    """Guard for the crash that took the backend down: ALTER TABLE ... DEFAULT '<function ...>'."""
    from app.core.database import Base
    import app.main  # noqa: F401  (imports every model)

    bad = [f"{t.name}.{c.name}" for t in Base.metadata.tables.values() for c in t.columns
           if c.default is not None and c.default.is_callable and not c.primary_key
           and c.name in ("payment_rail", "frontend_origin")]
    assert bad == []


async def test_none_rail_agent_tools_refuse_without_crashing():
    """On rail='none', agent payment tools explain payments are not configured."""
    from types import SimpleNamespace
    import uuid
    from app.services import agent_tools

    fake_user = SimpleNamespace(id=uuid.uuid4(), paypal_email=None, wallet_public_key=None)
    token = rail.set_request_rail("none")
    try:
        wallet_res = await agent_tools._tool_get_wallet(None, fake_user, {})
        assert wallet_res["ok"] is True
        assert wallet_res["rail"] == "none"
        assert wallet_res["payment_configured"] is False

        fund_res = await agent_tools._tool_prepare_escrow_payment(None, fake_user, {"job_id": str(uuid.uuid4())})
        assert fund_res["ok"] is False
        assert "not configured" in fund_res["error"].lower()

        status_res = await agent_tools._tool_payment_status(None, fake_user, {"job_id": str(uuid.uuid4())})
        assert status_res["ok"] is False
        assert "not configured" in status_res["error"].lower()
    finally:
        rail.reset_request_rail(token)


async def test_none_rail_public_config_disables_all_payment_features(all_rails):
    import httpx
    from app.main import app

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
        r = await c.get("/api/v1/config/public", headers={"X-Payment-Rail": "none"})
        assert r.status_code == 200
        body = r.json()
        assert body["payment_rail"] == "none"
        assert body["kora"]["enabled"] is False
        assert body["kora"]["public_key"] is None
        assert all(v is False for v in body["features"].values())


async def test_none_rail_job_endpoints_refuse_payment_and_allow_completion(monkeypatch):
    """On rail='none', /fund and /release return 503 while /complete marks an assigned job completed."""
    from types import SimpleNamespace
    import uuid
    from unittest.mock import AsyncMock
    import httpx
    from app.main import app
    from app.core.dependencies import get_current_user, get_db
    from app.api.v1.endpoints import jobs as jobs_ep

    client_id = uuid.uuid4()
    provider_id = uuid.uuid4()
    job_id = uuid.uuid4()
    fake_client = SimpleNamespace(id=client_id, display_name="Client", email="c@example.com")
    fake_job = SimpleNamespace(
        id=job_id,
        client_id=client_id,
        provider_id=provider_id,
        title="Fix sink",
        description="Leak",
        status="assigned",
        price=5000,
        min_price=None,
        max_price=None,
        latitude=6.5,
        longitude=3.4,
        escrow_address=None,
        milestones=[],
        created_at="2026-12-10T12:00:00Z",
        updated_at=None,
        image_url=None,
        work_submitted_at=None,
        auto_release_at=None,
        payment_rail=None,
        payment_state="unfunded",
        paypal_amount=None,
        paypal_payout_status=None,
        applications_count=0,
        distance_km=None,
        service_listing_id=None,
        category_id=None,
    )

    fake_db = AsyncMock()
    monkeypatch.setattr(jobs_ep, "get_job_by_id", AsyncMock(return_value=fake_job))
    async def _fake_update_status(_db, job, new_status):
        job.status = new_status
        return job
    monkeypatch.setattr(jobs_ep, "update_job_status", _fake_update_status)
    monkeypatch.setattr(jobs_ep, "create_notification", AsyncMock())

    app.dependency_overrides[get_current_user] = lambda: fake_client
    app.dependency_overrides[get_db] = lambda: fake_db
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
            fund_resp = await c.post(f"/api/v1/jobs/{job_id}/fund", headers={"X-Payment-Rail": "none"})
            assert fund_resp.status_code == 503
            assert "not configured" in fund_resp.json()["detail"].lower()

            rel_resp = await c.post(f"/api/v1/jobs/{job_id}/release", headers={"X-Payment-Rail": "none"})
            assert rel_resp.status_code == 503
            assert "not configured" in rel_resp.json()["detail"].lower()

            comp_resp = await c.post(f"/api/v1/jobs/{job_id}/complete", headers={"X-Payment-Rail": "none"})
            assert comp_resp.status_code == 200
            assert comp_resp.json()["status"] == "completed"
    finally:
        app.dependency_overrides.clear()
