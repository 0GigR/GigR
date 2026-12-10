"""Offline unit tests for Kora client, HMAC webhook verifier, and payload builders.

These exercise the cryptographic, arithmetic, validation, and missing-key rules
without live sandbox keys.
"""
import hashlib
import hmac
import json
from decimal import Decimal

import httpx
import pytest
import respx

from app.core.config import settings
from app.services import kora_client


def _sign_data(data_obj: dict, secret: str) -> str:
    payload = json.dumps(data_obj, separators=(",", ":"), ensure_ascii=False)
    return hmac.new(secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()


class TestWebhookSignatureMatrix:
    SECRET = "sk_test_webhook_secret_12345"

    def _event_bytes(self) -> tuple[bytes, dict]:
        data = {
            "reference": "KPY-C-12345",
            "currency": "NGN",
            "amount": "22000",
            "amount_expected": "22000",
            "fee": "25",
            "status": "success",
            "payment_reference": "job-abc-123",
            "transaction_status": "success",
            "metadata": {},
        }
        envelope = {"event": "charge.success", "data": data}
        return json.dumps(envelope, separators=(",", ":")).encode("utf-8"), envelope

    def test_accepts_valid_hmac_over_data(self):
        raw, envelope = self._event_bytes()
        sig = _sign_data(envelope["data"], self.SECRET)
        assert kora_client.verify_webhook_signature(raw, sig, secret_key=self.SECRET) is True

    def test_rejects_signature_over_different_payload(self):
        raw, envelope = self._event_bytes()
        other_data = {**envelope["data"], "amount": "100"}
        sig = _sign_data(other_data, self.SECRET)
        assert kora_client.verify_webhook_signature(raw, sig, secret_key=self.SECRET) is False

    def test_rejects_signature_over_full_body_instead_of_data(self):
        raw, _ = self._event_bytes()
        full_sig = hmac.new(self.SECRET.encode("utf-8"), raw, hashlib.sha256).hexdigest()
        assert kora_client.verify_webhook_signature(raw, full_sig, secret_key=self.SECRET) is False

    def test_rejects_signature_over_reordered_keys(self):
        raw, envelope = self._event_bytes()
        reordered = {k: envelope["data"][k] for k in sorted(envelope["data"].keys())}
        assert list(reordered.keys()) != list(envelope["data"].keys())
        reordered_sig = _sign_data(reordered, self.SECRET)
        assert kora_client.verify_webhook_signature(raw, reordered_sig, secret_key=self.SECRET) is False

    def test_rejects_truncated_signature(self):
        raw, envelope = self._event_bytes()
        sig = _sign_data(envelope["data"], self.SECRET)
        assert kora_client.verify_webhook_signature(raw, sig[:16], secret_key=self.SECRET) is False


class TestMoneyAndPayloads:
    def test_string_amount_parsed_before_arithmetic(self):
        # String addition like "22000" + 25 in JS is "2200025"; Decimal arithmetic yields 22025.00
        gross = kora_client.parse_money("22000")
        fee = kora_client.parse_money("25")
        assert gross == Decimal("22000.00")
        assert gross + fee == Decimal("22025.00")

    def test_disburse_payload_requires_bank_country_for_usd_and_gbp(self):
        with pytest.raises(kora_client.KoraError, match="bank_country"):
            kora_client.build_disburse_payload(
                reference="payout-12345678",
                destination_type="bank_account",
                amount="150.00",
                currency="USD",
                narration="Gigr payout",
                customer_name="Kosi Adeyemi",
                bank_code="033",
                account_number="2158634852",
            )

        body = kora_client.build_disburse_payload(
            reference="payout-12345678",
            destination_type="bank_account",
            amount="15000",
            currency="NGN",
            narration="Gigr job payment",
            customer_name="Kosi Adeyemi",
            bank_code="033",
            account_number="2158634852",
            bank_country="NG",
        )
        assert body == {
            "reference": "payout-12345678",
            "destination": {
                "type": "bank_account",
                "amount": 15000.0,
                "currency": "NGN",
                "customer": {"name": "Kosi Adeyemi"},
                "narration": "Gigr job payment",
                "bank_account": {"bank": "033", "account": "2158634852"},
                "bank_country": "NG",
            },
        }


class TestMissingKeyAndPrefixFallback:
    @pytest.mark.asyncio
    async def test_missing_secret_key_fails_with_exact_sentence_without_leaking(self, monkeypatch):
        monkeypatch.setattr(settings, "KORA_SECRET_KEY", "")
        with pytest.raises(kora_client.KoraNotConfigured) as exc:
            await kora_client.list_banks("NG")
        assert str(exc.value) == "Kora is not configured on this build. Set KORA_SECRET_KEY to enable payments."

    @pytest.mark.asyncio
    async def test_prefix_fallback_retries_alternate_prefix_on_404(self, monkeypatch):
        secret = "sk_test_fake_secret_never_leak"
        monkeypatch.setattr(settings, "KORA_SECRET_KEY", secret)
        monkeypatch.setattr(settings, "KORA_PUBLIC_KEY", "")
        monkeypatch.setattr(settings, "KORA_BASE_URL", "https://api.korapay.com")

        with respx.mock(assert_all_called=True) as mock:
            mock.get("https://api.korapay.com/merchant/api/v1/misc/banks").mock(
                return_value=httpx.Response(404, json={"status": False, "message": "Not found"})
            )
            mock.get("https://api.korapay.com/api/v1/misc/banks").mock(
                return_value=httpx.Response(
                    200,
                    json={"status": True, "data": [{"name": "United Bank for Africa", "code": "033"}]},
                )
            )
            banks = await kora_client.list_banks("NG")
        assert banks == [{"name": "United Bank for Africa", "code": "033"}]

    def test_redacts_secret_in_error_messages(self, monkeypatch):
        secret = "sk_test_ultra_sensitive_999"
        monkeypatch.setattr(settings, "KORA_SECRET_KEY", secret)
        err = kora_client.KoraError(f"failed with {secret}")
        assert secret not in str(err)
        assert "[REDACTED_KORA_SECRET]" in str(err)
