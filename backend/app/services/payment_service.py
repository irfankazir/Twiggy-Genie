"""Secure Razorpay (TEST MODE) & Cash-on-Delivery payment service.

Security guarantees:
- RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET stay strictly on the backend.
- Never stores card numbers, CVV, UPI PINs, or payment credentials.
- Verifies Razorpay payment signatures via HMAC-SHA256 before finalizing orders.
- Enforces idempotency keys & DB transactions to prevent duplicate charges/orders.
- Reuses existing `order_service.place_order` confirmation-ID validation 100%.
"""
from __future__ import annotations

import hashlib
import hmac
from datetime import timezone
from typing import List

from sqlalchemy.orm import Session

from backend.app.core.config import get_settings
from backend.app.core.security import generate_id, utcnow
from backend.app.models.models import Order, OrderConfirmation, Payment, UserProfile
from backend.app.services.commerce import CommerceError
from backend.app.services.notification_service import notify_payment_event
from backend.app.services.order_service import place_order


SUPPORTED_METHODS = [
    {"id": "upi", "label": "UPI", "description": "GPay, PhonePe, Paytm, BHIM", "online": True},
    {"id": "card", "label": "Credit Card", "description": "Visa, Mastercard, RuPay", "online": True},
    {"id": "debit_card", "label": "Debit Card", "description": "All major Indian banks", "online": True},
    {"id": "netbanking", "label": "Net Banking", "description": "HDFC, ICICI, SBI & 50+ banks", "online": True},
    {"id": "cod", "label": "Cash on Delivery", "description": "Pay cash or UPI upon delivery", "online": False},
]
VALID_METHOD_IDS = {m["id"] for m in SUPPORTED_METHODS}


def is_razorpay_configured() -> bool:
    s = get_settings()
    return bool(s.RAZORPAY_KEY_ID.strip() and s.RAZORPAY_KEY_SECRET.strip())


def get_public_payment_config() -> dict:
    s = get_settings()
    configured = is_razorpay_configured()
    return {
        "razorpay_configured": configured,
        "mode": "test" if s.RAZORPAY_KEY_ID.startswith("rzp_test_") else ("live" if configured else "unconfigured"),
        "razorpay_key_id": s.RAZORPAY_KEY_ID.strip() if configured else None,  # Public key only!
        "currency": s.PAYMENT_CURRENCY,
        "supported_methods": [
            {**m, "available": True if not m["online"] else configured}
            for m in SUPPORTED_METHODS
        ],
    }


def serialize_payment(p: Payment) -> dict:
    return {
        "payment_id": p.id,
        "order_id": p.order_id,
        "confirmation_id": p.confirmation_id,
        "gateway": p.gateway,
        "gateway_order_id": p.gateway_order_id,
        "gateway_payment_id": p.gateway_payment_id,
        "signature_verified": bool(p.signature_verified),
        "amount": round(float(p.amount), 2),
        "currency": p.currency,
        "payment_method": p.payment_method,
        "status": p.status,
        "failure_reason": p.failure_reason,
        "created_at": p.created_at,
        "updated_at": p.updated_at,
    }


def _validate_confirmation_for_payment(
    db: Session,
    profile: UserProfile,
    confirmation_id: str,
    high_value_acknowledged: bool,
) -> OrderConfirmation:
    conf = db.query(OrderConfirmation).filter(OrderConfirmation.id == confirmation_id.strip()).first()
    if not conf:
        raise CommerceError("Invalid confirmation ID.", code="invalid_confirmation", status_code=400)
    if conf.user_id != profile.user_id:
        raise CommerceError("Confirmation ID does not belong to the authenticated user.", code="confirmation_forbidden", status_code=403)
    if conf.is_used:
        raise CommerceError("Confirmation ID has already been used.", code="confirmation_used", status_code=409)
    if conf.invalidated:
        raise CommerceError("Cart changed — preview_order again before paying.", code="confirmation_invalidated", status_code=409)
    exp = conf.expires_at if conf.expires_at.tzinfo else conf.expires_at.replace(tzinfo=timezone.utc)
    if exp <= utcnow():
        raise CommerceError("Confirmation ID expired — preview_order again.", code="confirmation_expired", status_code=400)
    if conf.requires_high_value_ack and not (high_value_acknowledged or conf.high_value_acknowledged):
        raise CommerceError(
            "Orders above ₹2,000 require explicit secondary acknowledgement before payment.",
            code="high_value_ack_required",
            status_code=400,
        )
    return conf


def create_payment_order(
    db: Session,
    profile: UserProfile,
    confirmation_id: str,
    payment_method: str,
    idempotency_key: str | None = None,
    high_value_acknowledged: bool = False,
) -> dict:
    method = (payment_method or "").strip().lower()
    if method not in VALID_METHOD_IDS:
        raise CommerceError(f"Unsupported payment method '{payment_method}'.", code="invalid_payment_method", status_code=400)

    conf = _validate_confirmation_for_payment(db, profile, confirmation_id, high_value_acknowledged)
    idem_key = (idempotency_key or f"{profile.user_id}:{conf.id}:{method}").strip()[:120]

    # Idempotency check: return existing CREATED/PENDING/SUCCESS payment if same key submitted twice
    existing = db.query(Payment).filter(Payment.idempotency_key == idem_key).first()
    if existing:
        if existing.user_id != profile.user_id:
            raise CommerceError("Idempotency key belongs to another user.", code="forbidden", status_code=403)
        return {
            "payment": serialize_payment(existing),
            "razorpay_key_id": get_settings().RAZORPAY_KEY_ID.strip() if is_razorpay_configured() else None,
            "duplicate_prevented": True,
        }

    settings = get_settings()
    amount = round(float(conf.total_amount), 2)
    amount_paise = int(round(amount * 100))

    if method == "cod":
        pay = Payment(
            id=generate_id("PAY"),
            user_id=profile.user_id,
            confirmation_id=conf.id,
            gateway="cod",
            amount=amount,
            currency=settings.PAYMENT_CURRENCY,
            payment_method="cod",
            status="CREATED",
            idempotency_key=idem_key,
        )
        db.add(pay)
        if high_value_acknowledged:
            conf.high_value_acknowledged = True
        db.commit()
        db.refresh(pay)
        return {"payment": serialize_payment(pay), "razorpay_key_id": None, "duplicate_prevented": False}

    # Online payment requires real Razorpay credentials (never fake online gateway success)
    if not is_razorpay_configured():
        raise CommerceError(
            "Online payments (UPI/Card/Net Banking) require RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET "
            "in backend .env (Test Mode). You can select Cash on Delivery right now or add Razorpay test keys.",
            code="razorpay_not_configured",
            status_code=503,
        )

    import razorpay

    client = razorpay.Client(auth=(settings.RAZORPAY_KEY_ID.strip(), settings.RAZORPAY_KEY_SECRET.strip()))
    try:
        rzp_order = client.order.create(
            {
                "amount": amount_paise,
                "currency": settings.PAYMENT_CURRENCY,
                "receipt": conf.id[:40],
                "notes": {"confirmation_id": conf.id, "user_id": profile.user_id, "method": method},
            }
        )
    except Exception as exc:
        raise CommerceError(f"Razorpay order creation failed: {exc}", code="gateway_error", status_code=502)

    pay = Payment(
        id=generate_id("PAY"),
        user_id=profile.user_id,
        confirmation_id=conf.id,
        gateway="razorpay",
        gateway_order_id=rzp_order["id"],
        amount=amount,
        currency=settings.PAYMENT_CURRENCY,
        payment_method=method,
        status="CREATED",
        idempotency_key=idem_key,
    )
    db.add(pay)
    if high_value_acknowledged:
        conf.high_value_acknowledged = True
    db.commit()
    db.refresh(pay)
    return {
        "payment": serialize_payment(pay),
        "razorpay_key_id": settings.RAZORPAY_KEY_ID.strip(),
        "amount_paise": amount_paise,
        "duplicate_prevented": False,
    }


def verify_razorpay_signature(order_id: str, payment_id: str, signature: str, secret: str) -> bool:
    """Verify Razorpay HMAC-SHA256 payment signature."""
    if not (order_id and payment_id and signature and secret):
        return False
    msg = f"{order_id}|{payment_id}".encode("utf-8")
    expected = hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature.strip())


def verify_and_finalize_payment(
    db: Session,
    profile: UserProfile,
    payment_id: str,
    razorpay_order_id: str,
    razorpay_payment_id: str,
    razorpay_signature: str,
    high_value_acknowledged: bool = False,
) -> dict:
    """Verify Razorpay signature strictly on the backend, then atomically place the order."""
    pay = db.query(Payment).filter(Payment.id == payment_id).first()
    if not pay or pay.user_id != profile.user_id:
        raise CommerceError("Payment record not found.", code="payment_not_found", status_code=404)

    if pay.status == "SUCCESS" and pay.order_id:
        order = db.query(Order).filter(Order.id == pay.order_id).first()
        return {
            "verified": True,
            "duplicate_prevented": True,
            "payment": serialize_payment(pay),
            "order_id": pay.order_id,
            "order_status": order.status if order else None,
        }

    if pay.gateway_order_id != razorpay_order_id.strip():
        raise CommerceError("Gateway order ID mismatch.", code="order_id_mismatch", status_code=400)

    settings = get_settings()
    secret = settings.RAZORPAY_KEY_SECRET.strip()
    if not secret:
        raise CommerceError("Razorpay secret is not configured on backend.", code="razorpay_not_configured", status_code=503)

    if not verify_razorpay_signature(razorpay_order_id.strip(), razorpay_payment_id.strip(), razorpay_signature.strip(), secret):
        pay.status = "FAILED"
        pay.failure_reason = "Invalid payment signature."
        pay.updated_at = utcnow()
        db.commit()
        try:
            notify_payment_event(
                db,
                user_id=profile.user_id,
                payment_id=pay.id,
                event_type="payment_failed",
                amount=float(pay.amount),
                reason="Invalid payment signature.",
            )
        except Exception:
            pass
        raise CommerceError("Payment signature verification failed.", code="invalid_signature", status_code=400)

    # Atomically place order using existing confirmation-ID rules
    order = place_order(
        db,
        profile,
        pay.confirmation_id,
        high_value_acknowledged=high_value_acknowledged,
    )

    pay.gateway_payment_id = razorpay_payment_id.strip()
    pay.signature_verified = True
    pay.status = "SUCCESS"
    pay.order_id = order["order_id"]
    pay.failure_reason = None
    pay.updated_at = utcnow()
    db.commit()
    db.refresh(pay)
    try:
        notify_payment_event(
            db,
            user_id=profile.user_id,
            payment_id=pay.id,
            event_type="payment_success",
            amount=float(pay.amount),
            order_id=order["order_id"],
            restaurant_name=order.get("restaurant_name"),
        )
    except Exception:
        pass

    return {
        "verified": True,
        "duplicate_prevented": False,
        "payment": serialize_payment(pay),
        "order": order,
    }


def confirm_cod_payment(
    db: Session,
    profile: UserProfile,
    confirmation_id: str,
    high_value_acknowledged: bool = False,
    idempotency_key: str | None = None,
) -> dict:
    """Confirm Cash on Delivery payment explicitly and place order with status=PENDING."""
    idem_key = (idempotency_key or f"{profile.user_id}:{confirmation_id.strip()}:cod").strip()[:120]

    existing = db.query(Payment).filter(Payment.idempotency_key == idem_key).first()
    if existing and existing.order_id:
        if existing.user_id != profile.user_id:
            raise CommerceError("Idempotency key belongs to another user.", code="forbidden", status_code=403)
        return {
            "confirmed": True,
            "duplicate_prevented": True,
            "payment": serialize_payment(existing),
            "order_id": existing.order_id,
        }

    conf = _validate_confirmation_for_payment(db, profile, confirmation_id, high_value_acknowledged)

    order = place_order(db, profile, conf.id, high_value_acknowledged=high_value_acknowledged)
    if existing:
        existing.order_id = order["order_id"]
        existing.status = "PENDING"
        existing.updated_at = utcnow()
        pay = existing
    else:
        pay = Payment(
            id=generate_id("PAY"),
            user_id=profile.user_id,
            order_id=order["order_id"],
            confirmation_id=conf.id,
            gateway="cod",
            amount=round(float(order["total"]), 2),
            currency=get_settings().PAYMENT_CURRENCY,
            payment_method="cod",
            status="PENDING",
            idempotency_key=idem_key,
        )
        db.add(pay)

    db.commit()
    db.refresh(pay)
    return {
        "confirmed": True,
        "duplicate_prevented": False,
        "payment": serialize_payment(pay),
        "order": order,
    }


def mark_payment_failed(db: Session, profile: UserProfile, payment_id: str, reason: str = "Payment cancelled or failed") -> dict:
    pay = db.query(Payment).filter(Payment.id == payment_id).first()
    if not pay or pay.user_id != profile.user_id:
        raise CommerceError("Payment record not found.", code="payment_not_found", status_code=404)
    if pay.status == "SUCCESS":
        return serialize_payment(pay)
    pay.status = "FAILED"
    pay.failure_reason = reason[:280]
    pay.updated_at = utcnow()
    db.commit()
    db.refresh(pay)
    try:
        notify_payment_event(
            db,
            user_id=profile.user_id,
            payment_id=pay.id,
            event_type="payment_failed",
            amount=float(pay.amount),
            order_id=pay.order_id,
            reason=pay.failure_reason,
        )
    except Exception:
        pass
    return serialize_payment(pay)


def list_user_payments(db: Session, profile: UserProfile) -> List[dict]:
    rows = (
        db.query(Payment)
        .filter(Payment.user_id == profile.user_id)
        .order_by(Payment.created_at.desc())
        .all()
    )
    return [serialize_payment(p) for p in rows]


def get_user_payment(db: Session, profile: UserProfile, payment_id: str) -> dict:
    pay = db.query(Payment).filter(Payment.id == payment_id).first()
    if not pay or pay.user_id != profile.user_id:
        raise CommerceError("Payment record not found.", code="payment_not_found", status_code=404)
    return serialize_payment(pay)


def verify_webhook_signature(raw_body: bytes, signature_header: str, secret: str) -> bool:
    if not (raw_body and signature_header and secret):
        return False
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature_header.strip())
