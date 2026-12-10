"""Offline unit tests for Kora agent tools and confirmation gates."""
from __future__ import annotations

import uuid
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.core.config import settings
from app.services import agent_tools


class _Res:
    def __init__(self, rows):
        self._rows = list(rows)

    def scalars(self):
        return self

    def all(self):
        return list(self._rows)


class _DummyDB:
    def __init__(self, jobs):
        self._jobs = list(jobs)

    async def execute(self, stmt):
        return _Res(self._jobs)

    async def commit(self):
        return None

    async def rollback(self):
        return None


def _fixture(*, verified=True, status="assigned"):
    cid = uuid.uuid4()
    pid = uuid.uuid4()
    client = SimpleNamespace(
        id=cid, display_name="Ada Client", email="ada@example.com", kora_payout_verified=False
    )
    provider = SimpleNamespace(
        id=pid,
        display_name="Kosi Plumber",
        email="kosi@example.com",
        kora_payout_verified=verified,
        kora_payout_type="bank_account",
        kora_bank_code="033",
        kora_bank_name="UBA",
        kora_account_number="2158634852",
        kora_account_name="KOSI ADEYEMI",
        kora_bank_country="NG",
        kora_currency="NGN",
        kora_mobile_operator=None,
        kora_mobile_number=None,
        paypal_email=None,
    )
    job = SimpleNamespace(
        id=uuid.uuid4(),
        client_id=cid,
        provider_id=pid,
        title="Plumbing job",
        status=status,
        price=Decimal("15000.00"),
        payment_rail="kora",
        escrow_address=None,
        paypal_order_id=None,
        paypal_capture_id=None,
        paypal_amount=None,
        paypal_payout_batch_id=None,
        kora_reference="gigr-job-ref-1",
        kora_charge_ref="KPY-C-1" if status in ("funded", "in_progress", "completed") else None,
        kora_amount=Decimal("15000.00") if status in ("funded", "in_progress", "completed") else None,
        kora_currency="NGN",
        kora_payment_status="success" if status in ("funded", "in_progress", "completed") else None,
        kora_payout_reference="payout-123" if status == "completed" else None,
        kora_payout_status="success" if status == "completed" else None,
    )
    return job, client, provider


@pytest.mark.asyncio
async def test_kora_quote_and_prepare_modal_checkout(monkeypatch):
    monkeypatch.setattr(settings, "KORA_SECRET_KEY", "sk_test_fake")
    monkeypatch.setattr(settings, "KORA_PUBLIC_KEY", "pk_test_fake")
    monkeypatch.setattr(settings, "PAYMENT_RAIL", "kora")

    job, client, provider = _fixture(status="assigned", verified=False)
    monkeypatch.setattr("app.crud.job.get_job_by_id", AsyncMock(return_value=job))
    monkeypatch.setattr("app.crud.user.get_user_by_id", AsyncMock(return_value=provider))

    db = _DummyDB([job])
    quote = await agent_tools._tool_quote_job_payment(db, client, {"job_id": str(job.id)})
    assert quote["ok"] is True
    assert quote["amount"] == 15000.0
    assert quote["currency"] == "NGN"
    assert quote["provider_name"] == "Kosi Plumber"
    assert quote["provider_payout_verified"] is False

    from app.services import kora_escrow
    monkeypatch.setattr(
        kora_escrow,
        "start_checkout",
        AsyncMock(return_value={
            "mode": "modal",
            "rail": "kora",
            "amount": 15000.0,
            "currency": "NGN",
            "reference": "gigr-job-modal-1",
            "public_key": "pk_test_fake",
            "provider_payout_verified": False,
        }),
    )
    prep = await agent_tools._tool_prepare_escrow_payment(db, client, {"job_id": str(job.id)})
    assert prep["ok"] is True
    assert prep["mode"] == "modal"
    assert prep["requires_human_approval"] is True
    assert prep["recipient"] == "Kosi Plumber"
    assert prep["amount"] == 15000.0


@pytest.mark.asyncio
async def test_kora_release_tool_is_confirmation_gated(monkeypatch):
    monkeypatch.setattr(settings, "PAYMENT_RAIL", "kora")
    job, client, provider = _fixture(status="funded", verified=True)
    monkeypatch.setattr("app.crud.job.get_job_by_id", AsyncMock(return_value=job))
    monkeypatch.setattr("app.crud.user.get_user_by_id", AsyncMock(return_value=provider))

    from app.services import kora_escrow
    release_mock = AsyncMock(return_value={"state": "released", "kora_payout_reference": "payout-abc"})
    monkeypatch.setattr(kora_escrow, "release_to_provider", release_mock)

    db = _DummyDB([job])
    # Step 1: no confirm -> must name recipient, amount, and job and NOT move money.
    first = await agent_tools._tool_release_escrow_payment(db, client, {"job_id": str(job.id)})
    assert first["ok"] is True
    assert first["requires_confirmation"] is True
    assert first["payment_moved"] is False
    assert first["recipient"] == "Kosi Plumber"
    assert first["amount"] == 15000.0
    assert first["job_title"] == "Plumbing job"
    release_mock.assert_not_called()

    # Step 2: confirm=True -> executes release
    confirmed = await agent_tools._tool_release_escrow_payment(
        db, client, {"job_id": str(job.id), "confirm": True}
    )
    assert confirmed["ok"] is True
    assert confirmed["payment_moved"] is True
    release_mock.assert_awaited_once()


@pytest.mark.asyncio
async def test_kora_status_and_unverified_providers(monkeypatch):
    monkeypatch.setattr(settings, "PAYMENT_RAIL", "kora")
    job, client, provider = _fixture(status="completed", verified=False)
    monkeypatch.setattr("app.crud.job.get_job_by_id", AsyncMock(return_value=job))
    monkeypatch.setattr("app.crud.user.get_user_by_id", AsyncMock(return_value=provider))

    db = _DummyDB([job])
    st = await agent_tools._tool_payment_status(db, client, {"job_id": str(job.id)})
    assert st["ok"] is True
    assert st["provider_paid"] is True
    assert st["provider_name"] == "Kosi Plumber"

    job.status = "funded"
    missing = await agent_tools._tool_providers_missing_payout_verification(db, client, {})
    assert missing["ok"] is True
    assert missing["count"] == 1
    assert missing["providers"][0]["provider_name"] == "Kosi Plumber"
