"""Offline unit tests for Gigr Kora escrow lifecycle, tampering, and idempotency."""
from __future__ import annotations

import logging
import uuid
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from app.core.config import settings
from app.models.payment_event import PaymentEvent
from app.services import kora_escrow


class _Result:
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


class FakeAsyncDB:
    """In-memory session supporting PaymentEvent idempotency & Job/Milestone lookups."""

    def __init__(self, jobs=None, milestones=None, users=None):
        self.jobs = list(jobs or [])
        self.milestones = list(milestones or [])
        self.users = {u.id: u for u in (users or [])}
        self.events: list[PaymentEvent] = []
        self.notifications = []
        self.committed = False

    def add(self, obj):
        if isinstance(obj, PaymentEvent):
            self.events.append(obj)
        else:
            self.notifications.append(obj)

    async def flush(self):
        return None

    async def commit(self):
        self.committed = True

    async def rollback(self):
        return None

    async def execute(self, stmt):
        sql = str(stmt)
        where_sql = sql.split("WHERE", 1)[-1] if "WHERE" in sql else ""
        params = stmt.compile().params

        if "FROM job_milestones" in sql:
            if "kora_payout_reference" in where_sql:
                val = next(iter(params.values()), None)
                return _Result([m for m in self.milestones if m.kora_payout_reference == val])
            if "kora_reference" in where_sql:
                val = next(iter(params.values()), None)
                return _Result([m for m in self.milestones if m.kora_reference == val])
            if "job_id" in where_sql:
                val = next(iter(params.values()), None)
                return _Result([m for m in self.milestones if m.job_id == val])
            return _Result([])

        if "FROM jobs" in sql:
            val = next(iter(params.values()), None)
            if "kora_payout_reference" in where_sql:
                return _Result([j for j in self.jobs if j.kora_payout_reference == val])
            if "kora_reference" in where_sql:
                return _Result([j for j in self.jobs if j.kora_reference == val])
            return _Result([j for j in self.jobs if j.id == val])

        if "count(payment_events.id)" in sql.lower():
            return _Result([0])

        if "FROM payment_events" in sql and "kora_event_key" in sql:
            key = next(iter(params.values()), None)
            matches = [e.id for e in self.events if e.kora_event_key == key]
            return _Result(matches)

        return _Result([])


def _make_job(*, price="15000", status="assigned"):
    cid = uuid.uuid4()
    pid = uuid.uuid4()
    job = SimpleNamespace(
        id=uuid.uuid4(),
        client_id=cid,
        provider_id=pid,
        title="Fix kitchen pipe",
        status=status,
        price=Decimal(price),
        payment_rail="kora",
        escrow_address=None,
        paypal_order_id=None,
        paypal_capture_id=None,
        paypal_amount=None,
        paypal_payout_batch_id=None,
        kora_reference=None,
        kora_charge_ref=None,
        kora_amount=None,
        kora_currency="NGN",
        kora_payment_status=None,
        kora_payout_reference=None,
        kora_payout_status=None,
    )
    client = SimpleNamespace(id=cid, display_name="Ada Client", email="ada@example.com", kora_payout_verified=False)
    provider = SimpleNamespace(
        id=pid,
        display_name="Kosi Plumber",
        email="kosi@example.com",
        kora_payout_verified=False,
        kora_payout_type="bank_account",
        kora_bank_code="033",
        kora_bank_name="UBA",
        kora_account_number="2158634852",
        kora_account_name="KOSI ADEYEMI",
        kora_bank_country="NG",
        kora_currency="NGN",
        kora_mobile_operator=None,
        kora_mobile_number=None,
    )
    return job, client, provider


@pytest.mark.asyncio
async def test_checkout_amount_tampering_uses_job_record_and_logs(monkeypatch, caplog):
    monkeypatch.setattr(settings, "KORA_SECRET_KEY", "sk_test_fake")
    monkeypatch.setattr(settings, "KORA_PUBLIC_KEY", "pk_test_fake")
    job, client, provider = _make_job(price="15000")
    db = FakeAsyncDB(jobs=[job], users=[client, provider])

    with caplog.at_level(logging.WARNING):
        payload = await kora_escrow.start_checkout(
            db, job, client, provider, submitted_amount=Decimal("100")
        )

    assert payload["amount"] == 15000.0
    assert job.kora_amount == Decimal("15000.00")
    assert any("mismatch" in rec.message.lower() or "tampering" in rec.message.lower() for rec in caplog.records)


@pytest.mark.asyncio
async def test_checkout_missing_key_raises_exact_message(monkeypatch):
    monkeypatch.setattr(settings, "KORA_SECRET_KEY", "")
    job, client, provider = _make_job(price="15000")
    db = FakeAsyncDB(jobs=[job], users=[client, provider])

    with pytest.raises(HTTPException) as exc:
        await kora_escrow.start_checkout(db, job, client, provider)
    assert exc.value.status_code == 503
    assert exc.value.detail == "Kora is not configured on this build. Set KORA_SECRET_KEY to enable payments."


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("tx_status", "received_amount", "expected_job_status", "expected_pay_status", "expected_outcome"),
    [
        ("underpaid", "10000", "assigned", "underpaid", "underpaid"),
        ("overpaid", "18000", "funded", "overpaid", "overpaid"),
        ("success", "15000", "funded", "success", "funded"),
    ],
)
async def test_webhook_transaction_statuses(
    monkeypatch, tx_status, received_amount, expected_job_status, expected_pay_status, expected_outcome
):
    monkeypatch.setattr(kora_escrow, "create_notification", AsyncMock())
    job, client, provider = _make_job(price="15000")
    job.kora_reference = "gigr-job-ref-1"
    job.kora_amount = Decimal("15000.00")
    db = FakeAsyncDB(jobs=[job], users=[client, provider])

    event = {
        "event": "charge.success",
        "data": {
            "reference": f"KPY-C-{tx_status}",
            "currency": "NGN",
            "amount": received_amount,
            "amount_expected": "15000",
            "fee": "25",
            "status": "success",
            "payment_reference": "gigr-job-ref-1",
            "transaction_status": tx_status,
            "metadata": {"job_id": str(job.id)},
        },
    }
    outcome = await kora_escrow.handle_webhook_event(db, event)

    assert outcome == expected_outcome
    assert job.status == expected_job_status
    assert job.kora_payment_status == expected_pay_status
    if expected_job_status == "funded":
        assert job.kora_amount == Decimal("15000.00")


@pytest.mark.asyncio
async def test_webhook_double_delivery_is_idempotent(monkeypatch):
    monkeypatch.setattr(kora_escrow, "create_notification", AsyncMock())
    job, client, provider = _make_job(price="22000")
    job.kora_reference = "gigr-job-dup-1"
    job.kora_amount = Decimal("22000.00")
    db = FakeAsyncDB(jobs=[job], users=[client, provider])

    event = {
        "event": "charge.success",
        "data": {
            "reference": "KPY-C-DUP-1",
            "currency": "NGN",
            "amount": "22000",
            "fee": "25",
            "status": "success",
            "payment_reference": "gigr-job-dup-1",
            "transaction_status": "success",
        },
    }

    first = await kora_escrow.handle_webhook_event(db, event)
    # Give the webhook row an id just like Postgres INSERT RETURNING gives it
    for ev in db.events:
        if ev.id is None:
            ev.id = uuid.uuid4()
    second = await kora_escrow.handle_webhook_event(db, event)

    assert first == "funded"
    assert second == "duplicate"
    assert len([e for e in db.events if e.kind == "captured"]) == 1


@pytest.mark.asyncio
async def test_payout_refused_for_unverified_beneficiary(monkeypatch):
    monkeypatch.setattr(settings, "KORA_SECRET_KEY", "sk_test_fake")
    job, client, provider = _make_job(price="15000", status="funded")
    job.kora_reference = "gigr-job-ref-1"
    job.kora_charge_ref = "KPY-C-1"
    job.kora_amount = Decimal("15000.00")
    job.kora_payment_status = "success"
    provider.kora_payout_verified = False

    db = FakeAsyncDB(jobs=[job], users=[client, provider])
    monkeypatch.setattr(kora_escrow, "get_user_by_id", AsyncMock(return_value=provider))
    disburse_mock = AsyncMock()
    monkeypatch.setattr(kora_escrow.kora, "disburse_payout", disburse_mock)

    with pytest.raises(HTTPException) as exc:
        await kora_escrow.release_to_provider(db, job)

    assert exc.value.status_code == 409
    assert "not verified" in exc.value.detail.lower()
    disburse_mock.assert_not_called()


@pytest.mark.asyncio
async def test_verified_beneficiary_payout_and_transfer_webhook(monkeypatch):
    monkeypatch.setattr(settings, "KORA_SECRET_KEY", "sk_test_fake")
    monkeypatch.setattr(settings, "PLATFORM_FEE_PERCENT", 0.0)
    monkeypatch.setattr(kora_escrow, "create_notification", AsyncMock())
    job, client, provider = _make_job(price="15000", status="funded")
    job.kora_reference = "gigr-job-ref-99"
    job.kora_charge_ref = "KPY-C-99"
    job.kora_amount = Decimal("15000.00")
    job.kora_payment_status = "success"
    provider.kora_payout_verified = True

    db = FakeAsyncDB(jobs=[job], users=[client, provider])
    monkeypatch.setattr(kora_escrow, "get_user_by_id", AsyncMock(return_value=provider))
    disburse_mock = AsyncMock(
        return_value={"status": True, "data": {"reference": "payout-gigr-0", "status": "processing"}}
    )
    monkeypatch.setattr(kora_escrow.kora, "disburse_payout", disburse_mock)

    summary = await kora_escrow.release_to_provider(db, job)
    assert job.status == "completed"
    assert job.kora_payout_reference == "payout-gigr-0"
    assert summary["state"] == "released" or job.kora_payout_status == "processing"
    disburse_mock.assert_awaited_once()

    outcome = await kora_escrow.handle_webhook_event(
        db,
        {
            "event": "transfer.success",
            "data": {"reference": "payout-gigr-0", "status": "success", "amount": 15000, "currency": "NGN"},
        },
    )
    assert outcome == "payout_success"
    assert job.kora_payout_status == "success"
