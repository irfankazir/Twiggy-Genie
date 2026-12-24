"""Password hashing, JWT bearer token generation/verification, and confirmation IDs."""
from __future__ import annotations

import hashlib
import json
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

import bcrypt
import jwt

from backend.app.core.config import get_settings


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def hash_password(password: str) -> str:
    pw_bytes = password.encode("utf-8")
    salt = bcrypt.gensalt(rounds=10)
    return bcrypt.hashpw(pw_bytes, salt).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except Exception:
        return False


def create_access_token(
    user_id: str,
    email: str,
    extra_claims: Optional[Dict[str, Any]] = None,
    expires_delta: Optional[timedelta] = None,
) -> str:
    settings = get_settings()
    now = utcnow()
    expire = now + (expires_delta if expires_delta is not None else timedelta(hours=settings.TOKEN_TTL_HOURS))
    payload: Dict[str, Any] = {
        "sub": user_id,
        "email": email,
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
        "jti": secrets.token_hex(12),
    }
    if extra_claims:
        payload.update(extra_claims)
    return jwt.encode(payload, settings.JWT_SECRET, algorithm=settings.JWT_ALGORITHM)


def decode_access_token(token: str) -> Dict[str, Any]:
    settings = get_settings()
    return jwt.decode(
        token,
        settings.JWT_SECRET,
        algorithms=[settings.JWT_ALGORITHM],
        options={"require": ["sub", "exp"]},
    )


def generate_confirmation_id() -> str:
    """Cryptographically random opaque order confirmation token."""
    return f"CFM-{secrets.token_urlsafe(18)}"


def generate_order_id() -> str:
    return f"ORD-{secrets.token_hex(5).upper()}"


def generate_id(prefix: str = "ID") -> str:
    return f"{prefix}-{secrets.token_hex(8)}"


def compute_cart_hash(restaurant_id: str | None, items: list[dict], total_amount: float) -> str:
    """Stable SHA-256 fingerprint of cart contents + restaurant + total."""
    normalized_items = sorted(
        [
            {
                "dish_id": str(item["dish_id"]),
                "quantity": int(item["quantity"]),
                "unit_price": round(float(item["unit_price"]), 2),
            }
            for item in items
        ],
        key=lambda x: x["dish_id"],
    )
    payload = {
        "restaurant_id": restaurant_id or "",
        "items": normalized_items,
        "total_amount": round(float(total_amount), 2),
    }
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()
