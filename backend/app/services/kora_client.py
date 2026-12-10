"""Async client and webhook verifier for Kora (formerly Korapay) APIs.

Base URLs and path prefixes follow ``.kora/GIGR-KORA-FACTS.md``:
  * ``/merchant/api/v1/...``  banks, mobile money, payouts, availability, beneficiaries
  * ``/api/v1/...``           charges, transactions/disburse, conversions, balances

If Kora answers 404 on one prefix, the request transparently retries the other
prefix once before treating the call as failed. Every error or log message
redacts ``KORA_SECRET_KEY``.
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Dict, List, Optional

import httpx

from ..core.config import settings

logger = logging.getLogger(__name__)

_TIMEOUT = httpx.Timeout(30.0, connect=10.0)
_RETRY_STATUS = {500, 502, 503, 504}
MISSING_KEY_MESSAGE = (
    "Kora is not configured on this build. Set KORA_SECRET_KEY to enable payments."
)
MISSING_PUBLIC_KEY_MESSAGE = (
    "Kora checkout is not configured on this build. Set KORA_PUBLIC_KEY to enable the payment modal."
)


class KoraError(Exception):
    """A Kora API call or validation failed."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int = 0,
        code: str = "",
        data: Optional[Dict[str, Any]] = None,
    ) -> None:
        clean = redact_secret(message)
        super().__init__(clean)
        self.message = clean
        self.status_code = status_code
        self.code = code
        self.data = data or {}


class KoraNotConfigured(KoraError):
    """Raised when KORA_SECRET_KEY (or required Kora key) is missing."""

    def __init__(self, message: str = MISSING_KEY_MESSAGE) -> None:
        super().__init__(message, status_code=503, code="NOT_CONFIGURED")


def redact_secret(text: str, secret_key: Optional[str] = None) -> str:
    """Scrub Kora secret keys out of logs and error strings."""
    out = str(text or "")
    for candidate in (secret_key, settings.KORA_SECRET_KEY):
        if candidate:
            out = out.replace(candidate, "[REDACTED_KORA_SECRET]")
    return out


def parse_money(value: Decimal | int | float | str | None) -> Decimal:
    """Parse a numeric or string amount cleanly into 2-decimal Decimal.

    Never perform string concatenation/arithmetic on raw webhook/API strings.
    """
    if value is None or value == "":
        raise ValueError("Amount is missing")
    try:
        dec = Decimal(str(value).strip())
    except (InvalidOperation, ValueError) as exc:
        raise ValueError(f"Invalid numeric amount: {value!r}") from exc
    if not dec.is_finite():
        raise ValueError("Amount must be finite")
    return dec.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _require_secret_key() -> str:
    key = (settings.KORA_SECRET_KEY or "").strip()
    if not key:
        raise KoraNotConfigured(MISSING_KEY_MESSAGE)
    return key


def _path_candidates(path: str) -> List[str]:
    """Return [documented_path, alternate_prefix_path] so 404 retries the other prefix."""
    clean = path if path.startswith("/") else f"/{path}"
    alts = [clean]
    if clean.startswith("/merchant/api/v1/"):
        alts.append("/api/v1/" + clean[len("/merchant/api/v1/"):])
    elif clean.startswith("/api/v1/"):
        alts.append("/merchant/api/v1/" + clean[len("/api/v1/"):])
    return alts


async def _request(
    method: str,
    path: str,
    *,
    json_body: Any = None,
    params: Optional[Dict[str, Any]] = None,
    bearer_key: Optional[str] = None,
) -> Any:
    secret = bearer_key or _require_secret_key()
    base = (settings.KORA_BASE_URL or "https://api.korapay.com").rstrip("/")
    candidates = _path_candidates(path)

    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        resp: Optional[httpx.Response] = None
        for idx, candidate_path in enumerate(candidates):
            url = f"{base}{candidate_path}"
            attempts = 3
            for attempt in range(1, attempts + 1):
                try:
                    resp = await client.request(
                        method,
                        url,
                        json=json_body,
                        params=params,
                        headers={"Authorization": f"Bearer {secret}"},
                    )
                except httpx.TransportError as exc:
                    if attempt == attempts:
                        raise KoraError(
                            redact_secret(f"Could not reach Kora: {exc}", secret),
                            status_code=503,
                            code="NETWORK",
                        ) from exc
                    await asyncio.sleep(0.35 * attempt)
                    continue

                if resp.status_code in _RETRY_STATUS and attempt < attempts:
                    await asyncio.sleep(0.35 * attempt)
                    continue
                break

            if resp is not None and resp.status_code == 404 and idx + 1 < len(candidates):
                logger.info(
                    "[kora] %s returned 404; retrying alternate prefix %s",
                    candidate_path,
                    candidates[idx + 1],
                )
                continue
            break

    assert resp is not None
    try:
        payload = resp.json() if resp.content else {}
    except ValueError:
        payload = {"message": resp.text}

    if resp.status_code >= 400 or (isinstance(payload, dict) and payload.get("status") is False):
        msg = (
            payload.get("message")
            if isinstance(payload, dict)
            else None
        ) or f"Kora request failed ({resp.status_code})"
        code = str(payload.get("error") or payload.get("code") or "") if isinstance(payload, dict) else ""
        logger.warning("[kora] %s %s failed (%s): %s", method, path, resp.status_code, redact_secret(msg, secret))
        raise KoraError(
            redact_secret(msg, secret),
            status_code=resp.status_code,
            code=code,
            data=payload if isinstance(payload, dict) else {},
        )

    return payload


# ── Webhook verification ──────────────────────────────────────────────────────

def verify_webhook_signature(
    raw_body: bytes,
    signature: Optional[str],
    *,
    secret_key: Optional[str] = None,
) -> bool:
    """Verify ``x-korapay-signature`` against ``HMAC_SHA256(secret, JSON.stringify(body.data))``.

    Three explicit invariants enforced per `.kora/GIGR-KORA-FACTS.md`:
      1. Sign ``body.data`` alone, never the full payload envelope.
      2. Preserve the received key order inside ``data`` without re-sorting keys,
         serialising compactly like JS ``JSON.stringify`` (``,`` / ``:``).
      3. Constant-time comparison via ``hmac.compare_digest``.
    """
    key = (secret_key if secret_key is not None else settings.KORA_SECRET_KEY) or ""
    key = key.strip()
    if not key or not signature or not raw_body:
        return False

    try:
        parsed = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return False

    if not isinstance(parsed, dict):
        return False
    data = parsed.get("data")
    if not isinstance(data, dict):
        return False

    # Preserve received insertion key order; compact JSON matches JSON.stringify(body.data).
    serialized = json.dumps(data, separators=(",", ":"), ensure_ascii=False)
    expected = hmac.new(
        key.encode("utf-8"),
        serialized.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(expected.lower(), signature.strip().lower())


# ── Collect ───────────────────────────────────────────────────────────────────

async def create_charge(
    *,
    amount: Decimal,
    currency: str,
    reference: str,
    customer_email: str,
    customer_name: Optional[str] = None,
    notification_url: Optional[str] = None,
    redirect_url: Optional[str] = None,
    metadata: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Server-side charge initialisation (``POST /api/v1/charges/``)."""
    parsed_amount = parse_money(amount)
    body: Dict[str, Any] = {
        "amount": float(parsed_amount),
        "currency": currency.upper(),
        "reference": reference,
        "customer": {
            "email": customer_email,
            **({"name": customer_name} if customer_name else {}),
        },
    }
    if notification_url:
        body["notification_url"] = notification_url
    if redirect_url:
        body["redirect_url"] = redirect_url
    if metadata:
        body["metadata"] = metadata
    return await _request("POST", "/api/v1/charges/", json_body=body)


# ── Verification: banks & mobile money ────────────────────────────────────────

async def list_banks(country_code: str = "NG") -> List[Dict[str, Any]]:
    """GET /merchant/api/v1/misc/banks?countryCode=NG"""
    _require_secret_key()
    key = (settings.KORA_PUBLIC_KEY or settings.KORA_SECRET_KEY).strip()
    resp = await _request(
        "GET",
        "/merchant/api/v1/misc/banks",
        params={"countryCode": country_code.upper()},
        bearer_key=key,
    )
    return list(resp.get("data") or [])


async def resolve_bank_account(
    *,
    bank_code: str,
    account_number: str,
    currency: str = "NG",
) -> Dict[str, Any]:
    """POST /merchant/api/v1/misc/banks/resolve"""
    _require_secret_key()
    key = (settings.KORA_PUBLIC_KEY or settings.KORA_SECRET_KEY).strip()
    resp = await _request(
        "POST",
        "/merchant/api/v1/misc/banks/resolve",
        json_body={
            "bank": bank_code.strip(),
            "account": account_number.strip(),
            "currency": currency.strip().upper(),
        },
        bearer_key=key,
    )
    return dict(resp.get("data") or {})


async def list_mobile_money(country_code: str = "GH") -> List[Dict[str, Any]]:
    """GET /merchant/api/v1/misc/mobile-money?countryCode=GH"""
    _require_secret_key()
    key = (settings.KORA_PUBLIC_KEY or settings.KORA_SECRET_KEY).strip()
    resp = await _request(
        "GET",
        "/merchant/api/v1/misc/mobile-money",
        params={"countryCode": country_code.upper()},
        bearer_key=key,
    )
    return list(resp.get("data") or [])


async def resolve_mobile_money(
    *,
    operator: str,
    mobile_number: str,
    currency: str = "GH",
) -> Dict[str, Any]:
    """POST /merchant/api/v1/misc/mobile-money/resolve"""
    _require_secret_key()
    key = (settings.KORA_PUBLIC_KEY or settings.KORA_SECRET_KEY).strip()
    resp = await _request(
        "POST",
        "/merchant/api/v1/misc/mobile-money/resolve",
        json_body={
            "operator": operator.strip(),
            "mobile_number": mobile_number.strip(),
            "currency": currency.strip().upper(),
        },
        bearer_key=key,
    )
    return dict(resp.get("data") or {})


# ── Payouts & balances ────────────────────────────────────────────────────────

def build_disburse_payload(
    *,
    reference: str,
    destination_type: str,
    amount: Decimal | float | str,
    currency: str,
    narration: str,
    customer_name: Optional[str] = None,
    bank_code: Optional[str] = None,
    account_number: Optional[str] = None,
    bank_country: Optional[str] = None,
    mobile_operator: Optional[str] = None,
    mobile_number: Optional[str] = None,
) -> Dict[str, Any]:
    """Build the documented ``POST /api/v1/transactions/disburse`` request body."""
    ref = (reference or "").strip()
    if len(ref) < 8:
        raise KoraError("Payout reference must be at least 8 characters.", status_code=400)

    cur = (currency or "NGN").strip().upper()
    amt = parse_money(amount)
    if amt <= Decimal("0.00"):
        raise KoraError("Payout amount must be greater than zero.", status_code=400)

    dest_type = (destination_type or "").strip().lower()
    if dest_type not in ("bank_account", "mobile_money"):
        raise KoraError("destination.type must be 'bank_account' or 'mobile_money'.", status_code=400)

    destination: Dict[str, Any] = {
        "type": dest_type,
        "amount": float(amt),
        "currency": cur,
        "customer": {"name": (customer_name or "Gigr Provider").strip()},
    }
    if narration:
        destination["narration"] = narration.strip()

    if dest_type == "bank_account":
        if not bank_code or not account_number:
            raise KoraError("Bank code and account number are required for bank payouts.", status_code=400)
        destination["bank_account"] = {
            "bank": bank_code.strip(),
            "account": account_number.strip(),
        }
        # Conditional rule from GIGR-KORA-FACTS.md: required for USD/GBP, harmless for NGN.
        if cur in ("USD", "GBP") and not (bank_country or "").strip():
            raise KoraError(
                f"bank_country is required when currency is {cur} and destination.type is bank_account.",
                status_code=400,
            )
        if bank_country and bank_country.strip():
            destination["bank_country"] = bank_country.strip().upper()
    else:
        if not mobile_operator or not mobile_number:
            raise KoraError("Operator and mobile number are required for mobile money payouts.", status_code=400)
        destination["mobile_money"] = {
            "operator": mobile_operator.strip(),
            "mobile_number": mobile_number.strip(),
        }

    return {"reference": ref, "destination": destination}


async def disburse_payout(**kwargs: Any) -> Dict[str, Any]:
    """POST /api/v1/transactions/disburse"""
    body = build_disburse_payload(**kwargs)
    return await _request("POST", "/api/v1/transactions/disburse", json_body=body)


async def list_payouts() -> List[Dict[str, Any]]:
    """GET /merchant/api/v1/payouts"""
    resp = await _request("GET", "/merchant/api/v1/payouts")
    return list(resp.get("data") or [])


async def payout_availability() -> Dict[str, Any]:
    """GET /merchant/api/v1/payouts/availability"""
    return await _request("GET", "/merchant/api/v1/payouts/availability")


async def get_balances() -> Dict[str, Any]:
    """GET /api/v1/balances"""
    return await _request("GET", "/api/v1/balances")


async def list_beneficiaries() -> List[Dict[str, Any]]:
    """GET /merchant/api/v1/payouts/beneficiaries"""
    resp = await _request("GET", "/merchant/api/v1/payouts/beneficiaries")
    return list(resp.get("data") or [])


async def create_beneficiary(payload: Dict[str, Any]) -> Dict[str, Any]:
    """POST /merchant/api/v1/payouts/beneficiaries"""
    return await _request("POST", "/merchant/api/v1/payouts/beneficiaries", json_body=payload)
