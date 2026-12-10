"""End-to-end Kora flow against a real PostgreSQL+PostGIS database (CI smoke suite).

External Kora HTTP calls are replaced by an in-memory fake, while routes, SQLAlchemy
models, unique constraints on ``payment_events.kora_event_key``, and ledger totals run
against Postgres.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import uuid
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import func, select

from conftest import auth_headers, register_user
from app.core.config import settings
from app.core.database import engine
from app.models.job import Job
from app.models.payment_event import PaymentEvent
from app.services import kora_client as kora


def _sign_kora_event(data_obj: dict, secret: str) -> str:
    payload = json.dumps(data_obj, separators=(",", ":"), ensure_ascii=False)
    return hmac.new(secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()


@pytest.fixture
def kora_test_env(monkeypatch):
    monkeypatch.setattr(settings, "KORA_SECRET_KEY", "sk_test_smoke_secret_key")
    monkeypatch.setattr(settings, "KORA_PUBLIC_KEY", "pk_test_smoke_public_key")
    monkeypatch.setattr(settings, "PAYMENT_RAIL", "kora")
    monkeypatch.setattr(
        kora,
        "resolve_bank_account",
        AsyncMock(return_value={
            "bank_name": "United Bank for Africa",
            "bank_code": "033",
            "account_number": "2158634852",
            "account_name": "KOSI ADEYEMI",
        }),
    )
    monkeypatch.setattr(
        kora,
        "disburse_payout",
        AsyncMock(return_value={
            "status": True,
            "data": {"reference": f"payout-smoke-{uuid.uuid4().hex[:8]}", "status": "processing"},
        }),
    )
    return settings


async def test_kora_end_to_end_and_webhook_idempotency(client, kora_test_env):
    c = await register_user(client, role="client")
    p = await register_user(client, role="provider")
    ch = {**auth_headers(c["token"]), "X-Payment-Rail": "kora"}
    ph = {**auth_headers(p["token"]), "X-Payment-Rail": "kora"}

    created = await client.post("/api/v1/jobs/", headers=ch, json={
        "title": "Kora smoke plumbing job",
        "description": "Install kitchen sink faucet",
        "price": 15000,
    })
    assert created.status_code == 201, created.text
    job_id = created.json()["id"]

    await client.post("/api/v1/applications/", headers=ph, json={"job_id": job_id, "message": "Ready"})
    assigned = await client.post(f"/api/v1/jobs/{job_id}/assign", headers=ch, json={"provider_id": p["user_id"]})
    assert assigned.status_code == 200

    # Amount tampering test against live app route: client sends 100, job record 15000 wins.
    checkout = await client.post(f"/api/v1/jobs/{job_id}/kora/checkout", headers=ch, json={"amount": 100})
    assert checkout.status_code == 200, checkout.text
    co_data = checkout.json()
    assert co_data["amount"] == 15000.0
    pay_ref = co_data["reference"]

    # Signed charge.success webhook delivered twice -> single DB effect.
    webhook_body = {
        "event": "charge.success",
        "data": {
            "reference": f"KPY-C-{uuid.uuid4().hex[:10]}",
            "currency": "NGN",
            "amount": "15000",
            "amount_expected": "15000",
            "fee": "25",
            "status": "success",
            "payment_reference": pay_ref,
            "transaction_status": "success",
            "metadata": {"job_id": job_id},
        },
    }
    raw = json.dumps(webhook_body, separators=(",", ":")).encode("utf-8")
    sig = _sign_kora_event(webhook_body["data"], settings.KORA_SECRET_KEY)

    w1 = await client.post(
        "/api/v1/payments/kora/webhook",
        content=raw,
        headers={"Content-Type": "application/json", "x-korapay-signature": sig},
    )
    assert w1.status_code == 200 and w1.json()["outcome"] == "funded"

    w2 = await client.post(
        "/api/v1/payments/kora/webhook",
        content=raw,
        headers={"Content-Type": "application/json", "x-korapay-signature": sig},
    )
    assert w2.status_code == 200 and w2.json()["outcome"] == "duplicate"

    async with engine.connect() as conn:
        cap_count = (await conn.execute(
            select(func.count(PaymentEvent.id)).where(
                PaymentEvent.job_id == uuid.UUID(job_id),
                PaymentEvent.kind == "captured",
            )
        )).scalar()
        assert cap_count == 1

    # Unverified beneficiary -> release refused with 409.
    refused = await client.post(f"/api/v1/jobs/{job_id}/release", headers=ch)
    assert refused.status_code == 409

    # Provider verifies bank details -> release succeeds.
    ver = await client.post("/api/v1/users/me/payout-account/verify", headers=ph, json={
        "payout_type": "bank_account",
        "bank_code": "033",
        "bank_name": "United Bank for Africa",
        "account_number": "2158634852",
        "bank_country": "NG",
        "currency": "NGN",
    })
    assert ver.status_code == 200 and ver.json()["kora_payout_verified"] is True

    rel = await client.post(f"/api/v1/jobs/{job_id}/release", headers=ch)
    assert rel.status_code == 200 and rel.json()["status"] == "completed"
