"""HTTP-level unit tests for Kora API routes (webhook forgery, checkout, payout verify, release)."""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest

from app.core.config import settings
from app.core.dependencies import get_current_user, get_db
from app.main import app
from app.models.payment_event import PaymentEvent


class _FakeRouteDB:
    def __init__(self, jobs=None, users=None):
        self.jobs = list(jobs or [])
        self.users = {u.id: u for u in (users or [])}
        self.events: list[PaymentEvent] = []
        self.commits = 0

    def add(self, obj):
        if isinstance(obj, PaymentEvent):
            self.events.append(obj)

    async def flush(self):
        return None

    async def commit(self):
        self.commits += 1

    async def rollback(self):
        return None

    async def refresh(self, obj):
        return None

    async def execute(self, stmt):
        sql = str(stmt)
        where_sql = sql.split("WHERE", 1)[-1] if "WHERE" in sql else ""
        params = stmt.compile().params

        class _Res:
            def __init__(self, rows):
                self._rows = list(rows)

            def first(self):
                return self._rows[0] if self._rows else None

            def scalar_one_or_none(self):
                return self._rows[0] if self._rows else None

            def scalar(self):
                return self._rows[0] if self._rows else 0

            def scalars(self):
                return self

            def all(self):
                return list(self._rows)

        if "count(payment_events.id)" in sql.lower():
            return _Res([0])
        if "FROM job_milestones" in sql:
            return _Res([])
        if "FROM payment_events" in sql and "kora_event_key" in where_sql:
            val = next(iter(params.values()), None)
            return _Res([e.id for e in self.events if e.kora_event_key == val])
        if "FROM payment_events" in sql:
            return _Res([e for e in self.events if e.kind != "webhook"])
        if "FROM jobs" in sql:
            val = next(iter(params.values()), None)
            if "kora_reference" in where_sql:
                return _Res([j for j in self.jobs if j.kora_reference == val])
            return _Res([j for j in self.jobs if j.id == val])
        return _Res([])


def _make_job_and_users():
    cid = uuid.uuid4()
    pid = uuid.uuid4()
    client = SimpleNamespace(
        id=cid,
        email="client@example.com",
        display_name="Ada Client",
        role="user",
        is_verified=True,
        created_at=datetime.now(timezone.utc),
        ai_enabled=True,
        location_public=False,
        kora_payout_verified=False,
    )
    provider = SimpleNamespace(
        id=pid,
        email="kosi@example.com",
        display_name="Kosi Plumber",
        role="user",
        is_verified=True,
        created_at=datetime.now(timezone.utc),
        ai_enabled=True,
        location_public=False,
        kora_payout_type=None,
        kora_bank_code=None,
        kora_bank_name=None,
        kora_account_number=None,
        kora_account_name=None,
        kora_bank_country=None,
        kora_currency=None,
        kora_mobile_operator=None,
        kora_mobile_number=None,
        kora_payout_verified=False,
        kora_payout_verified_at=None,
        paypal_email=None,
    )
    job = SimpleNamespace(
        id=uuid.uuid4(),
        client_id=cid,
        provider_id=pid,
        service_listing_id=None,
        category_id=None,
        title="Plumbing inspection",
        description="Fix sink leak",
        status="assigned",
        price=Decimal("15000.00"),
        min_price=None,
        max_price=None,
        latitude=None,
        longitude=None,
        poster_latitude=None,
        poster_longitude=None,
        escrow_address=None,
        milestones=[],
        created_at=datetime.now(timezone.utc),
        updated_at=None,
        image_url=None,
        work_submitted_at=None,
        auto_release_at=None,
        payment_rail="kora",
        payment_state="unfunded",
        paypal_order_id=None,
        paypal_capture_id=None,
        paypal_amount=None,
        paypal_payout_batch_id=None,
        paypal_payout_status=None,
        kora_reference=None,
        kora_charge_ref=None,
        kora_amount=None,
        kora_currency="NGN",
        kora_payment_status=None,
        kora_payout_reference=None,
        kora_payout_status=None,
        applications_count=None,
        distance_km=None,
    )
    return job, client, provider


@pytest.mark.asyncio
async def test_webhook_rejects_forged_signature_and_logs(monkeypatch, caplog):
    monkeypatch.setattr(settings, "KORA_SECRET_KEY", "sk_test_webhook_secret_abc")
    db = _FakeRouteDB()
    app.dependency_overrides[get_db] = lambda: db
    try:
        body = json.dumps({
            "event": "charge.success",
            "data": {"reference": "KPY-C-1", "amount": "15000", "currency": "NGN"},
        }).encode("utf-8")
        with caplog.at_level(logging.WARNING):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                r = await client.post(
                    "/api/v1/payments/kora/webhook",
                    content=body,
                    headers={"Content-Type": "application/json", "x-korapay-signature": "forged-sig"},
                )
        assert r.status_code == 400
        assert "Invalid webhook signature" in r.json()["detail"]
        assert any("forged or invalid webhook rejected" in rec.message for rec in caplog.records)
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_kora_banks_route_returns_missing_key_message(monkeypatch):
    monkeypatch.setattr(settings, "KORA_SECRET_KEY", "")
    _, client_user, _ = _make_job_and_users()
    db = _FakeRouteDB(users=[client_user])
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_user] = lambda: client_user
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            r = await client.get("/api/v1/payments/kora/banks?country=NG")
        assert r.status_code == 503
        assert r.json()["detail"] == "Kora is not configured on this build. Set KORA_SECRET_KEY to enable payments."
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_checkout_endpoint_ignores_tampered_amount_and_returns_modal_payload(monkeypatch, caplog):
    from app.api.v1.endpoints import jobs as jobs_ep

    monkeypatch.setattr(settings, "KORA_SECRET_KEY", "sk_test_secret_123")
    monkeypatch.setattr(settings, "KORA_PUBLIC_KEY", "pk_test_public_123")
    job, client_user, provider = _make_job_and_users()
    db = _FakeRouteDB(jobs=[job], users=[client_user, provider])

    monkeypatch.setattr(jobs_ep, "get_job_by_id", AsyncMock(return_value=job))
    monkeypatch.setattr(jobs_ep, "get_user_by_id", AsyncMock(return_value=provider))
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_user] = lambda: client_user
    try:
        with caplog.at_level(logging.WARNING):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                r = await client.post(
                    f"/api/v1/jobs/{job.id}/kora/checkout",
                    json={"amount": 100},
                    headers={"X-Payment-Rail": "kora"},
                )
        assert r.status_code == 200, r.text
        data = r.json()
        assert data["mode"] == "modal"
        assert data["amount"] == 15000.0
        assert data["public_key"] == "pk_test_public_123"
        assert data["currency"] == "NGN"
        assert any("mismatch" in rec.message.lower() for rec in caplog.records)
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_verify_payout_account_endpoint_saves_resolved_bank_details(monkeypatch):
    from app.services import kora_escrow

    monkeypatch.setattr(settings, "KORA_SECRET_KEY", "sk_test_secret_123")
    _, _, provider = _make_job_and_users()
    db = _FakeRouteDB(users=[provider])

    monkeypatch.setattr(
        kora_escrow.kora,
        "resolve_bank_account",
        AsyncMock(return_value={
            "bank_name": "United Bank for Africa",
            "bank_code": "033",
            "account_number": "2158634852",
            "account_name": "KOSI ADEYEMI",
        }),
    )
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_user] = lambda: provider
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            r = await client.post(
                "/api/v1/users/me/payout-account/verify",
                json={
                    "payout_type": "bank_account",
                    "bank_code": "033",
                    "bank_name": "United Bank for Africa",
                    "account_number": "2158634852",
                    "bank_country": "NG",
                    "currency": "NGN",
                },
                headers={"X-Payment-Rail": "kora"},
            )
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["kora_payout_verified"] is True
        assert body["kora_account_name"] == "KOSI ADEYEMI"
        assert body["kora_bank_code"] == "033"
    finally:
        app.dependency_overrides.clear()
