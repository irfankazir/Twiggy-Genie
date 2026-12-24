"""Coupons, Offers & Loyalty Rewards service.

Security & correctness guarantees:
- All coupon validation & discount calculations run strictly on the backend.
- Discounts never make payable totals negative.
- Coupon reuse & concurrent redemptions are protected via DB row locking & unique constraints.
- Loyalty points are awarded ONCE per DELIVERED order (never for cancelled/failed/refunded).
- Cancelled orders restore redeemed points; refunded orders reverse earned points proportionally.
- Admin coupon mutations require `User.is_admin` or email in `ADMIN_EMAILS`.
"""
from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import List, Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.core.config import get_settings
from backend.app.core.security import generate_id, utcnow
from backend.app.models.models import (
    Cart,
    Coupon,
    CouponUsage,
    LoyaltyAccount,
    LoyaltyTransaction,
    Order,
    Restaurant,
    User,
)
from backend.app.services.commerce import CommerceError


def _ensure_aware(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def is_admin_user(user: User) -> bool:
    if getattr(user, "is_admin", False):
        return True
    s = get_settings()
    admin_emails = {e.strip().lower() for e in (s.ADMIN_EMAILS or "").split(",") if e.strip()}
    return bool(user.email and user.email.lower() in admin_emails)


def seed_default_coupons(db: Session) -> int:
    """Idempotently seed starter promotional coupons only if coupons table is empty."""
    if db.query(Coupon).count() > 0:
        return 0
    now = utcnow()
    samples = [
        Coupon(
            id=generate_id("CPN"),
            code="WELCOME10",
            description="10% off on orders above ₹250 (up to ₹100)",
            discount_type="percentage",
            discount_value=10.0,
            minimum_order_amount=250.0,
            maximum_discount=100.0,
            usage_limit=500,
            per_user_limit=2,
            applicable_restaurant_ids=[],
            applicable_cuisines=[],
            start_date=now - timedelta(days=1),
            expiry_date=now + timedelta(days=90),
            is_active=True,
        ),
        Coupon(
            id=generate_id("CPN"),
            code="SAVE100",
            description="Flat ₹100 off on orders above ₹500",
            discount_type="fixed",
            discount_value=100.0,
            minimum_order_amount=500.0,
            maximum_discount=100.0,
            usage_limit=300,
            per_user_limit=1,
            applicable_restaurant_ids=[],
            applicable_cuisines=[],
            start_date=now - timedelta(days=1),
            expiry_date=now + timedelta(days=60),
            is_active=True,
        ),
        Coupon(
            id=generate_id("CPN"),
            code="FREEDEL",
            description="Free delivery on orders above ₹199",
            discount_type="free_delivery",
            discount_value=35.0,
            minimum_order_amount=199.0,
            maximum_discount=35.0,
            usage_limit=1000,
            per_user_limit=3,
            applicable_restaurant_ids=[],
            applicable_cuisines=[],
            start_date=now - timedelta(days=1),
            expiry_date=now + timedelta(days=90),
            is_active=True,
        ),
        Coupon(
            id=generate_id("CPN"),
            code="FIRSTORDER",
            description="20% off your first order (up to ₹150)",
            discount_type="first_order",
            discount_value=20.0,
            minimum_order_amount=150.0,
            maximum_discount=150.0,
            usage_limit=1000,
            per_user_limit=1,
            applicable_restaurant_ids=[],
            applicable_cuisines=[],
            start_date=now - timedelta(days=1),
            expiry_date=now + timedelta(days=120),
            is_active=True,
        ),
        Coupon(
            id=generate_id("CPN"),
            code="BIRYANI50",
            description="Flat ₹50 off on Biryani orders above ₹249",
            discount_type="fixed",
            discount_value=50.0,
            minimum_order_amount=249.0,
            maximum_discount=50.0,
            usage_limit=250,
            per_user_limit=2,
            applicable_restaurant_ids=[],
            applicable_cuisines=["Biryani"],
            start_date=now - timedelta(days=1),
            expiry_date=now + timedelta(days=45),
            is_active=True,
        ),
        Coupon(
            id=generate_id("CPN"),
            code="CHAAT15",
            description="15% off at Chaat Hub 1 (R001) up to ₹80",
            discount_type="percentage",
            discount_value=15.0,
            minimum_order_amount=180.0,
            maximum_discount=80.0,
            usage_limit=200,
            per_user_limit=2,
            applicable_restaurant_ids=["R001"],
            applicable_cuisines=[],
            start_date=now - timedelta(days=1),
            expiry_date=now + timedelta(days=45),
            is_active=True,
        ),
    ]
    for c in samples:
        db.add(c)
    db.commit()
    return len(samples)


def serialize_coupon(c: Coupon, *, include_stats: bool = False) -> dict:
    data = {
        "coupon_id": c.id,
        "code": c.code,
        "description": c.description,
        "discount_type": c.discount_type,
        "discount_value": round(float(c.discount_value), 2),
        "minimum_order_amount": round(float(c.minimum_order_amount), 2),
        "maximum_discount": round(float(c.maximum_discount), 2) if c.maximum_discount is not None else None,
        "usage_limit": c.usage_limit,
        "per_user_limit": int(c.per_user_limit),
        "applicable_restaurant_ids": list(c.applicable_restaurant_ids or []),
        "applicable_cuisines": list(c.applicable_cuisines or []),
        "start_date": _ensure_aware(c.start_date).isoformat(),
        "expiry_date": _ensure_aware(c.expiry_date).isoformat(),
        "is_active": bool(c.is_active),
    }
    if include_stats:
        data["total_used"] = int(c.total_used or 0)
        data["total_discount_granted"] = round(float(c.total_discount_granted or 0.0), 2)
    return data


def list_public_coupons(db: Session, restaurant_id: Optional[str] = None) -> List[dict]:
    now = utcnow()
    rows = db.query(Coupon).filter(Coupon.is_active.is_(True)).order_by(Coupon.expiry_date.asc()).all()
    out = []
    rid_filter = restaurant_id.strip().upper() if restaurant_id else None
    for c in rows:
        if _ensure_aware(c.start_date) > now or _ensure_aware(c.expiry_date) < now:
            continue
        if c.usage_limit is not None and c.total_used >= c.usage_limit:
            continue
        if rid_filter and c.applicable_restaurant_ids:
            if rid_filter not in [x.upper() for x in c.applicable_restaurant_ids]:
                continue
        out.append(serialize_coupon(c))
    return out


def compute_coupon_discount(coupon: Coupon, subtotal: float, delivery_fee: float) -> float:
    dtype = coupon.discount_type
    if dtype == "free_delivery":
        disc = min(delivery_fee, float(coupon.maximum_discount or delivery_fee))
    elif dtype in ("percentage", "first_order"):
        disc = subtotal * (float(coupon.discount_value) / 100.0)
        if coupon.maximum_discount is not None:
            disc = min(disc, float(coupon.maximum_discount))
    elif dtype == "fixed":
        disc = float(coupon.discount_value)
        if coupon.maximum_discount is not None:
            disc = min(disc, float(coupon.maximum_discount))
    else:
        disc = 0.0
    # Never exceed subtotal (+ delivery fee for free_delivery)
    cap = (subtotal + delivery_fee) if dtype == "free_delivery" else subtotal
    return round(max(0.0, min(disc, cap)), 2)


def validate_coupon_for_cart(
    db: Session,
    user_id: str,
    code: str,
    *,
    restaurant_id: Optional[str],
    cuisine: Optional[str],
    subtotal: float,
    delivery_fee: float,
    lock_row: bool = False,
) -> tuple[Coupon, float]:
    norm_code = (code or "").strip().upper()
    if not norm_code:
        raise CommerceError("Please enter a coupon code.", code="invalid_coupon", status_code=400)

    q = db.query(Coupon).filter(Coupon.code == norm_code)
    if lock_row:
        q = q.with_for_update()
    coupon = q.first()
    if not coupon:
        raise CommerceError(f"Coupon '{norm_code}' does not exist.", code="coupon_not_found", status_code=404)
    if not coupon.is_active:
        raise CommerceError(f"Coupon '{norm_code}' is currently inactive.", code="coupon_inactive", status_code=400)

    now = utcnow()
    if _ensure_aware(coupon.start_date) > now:
        raise CommerceError(f"Coupon '{norm_code}' is not active yet.", code="coupon_not_started", status_code=400)
    if _ensure_aware(coupon.expiry_date) < now:
        raise CommerceError(f"Coupon '{norm_code}' has expired.", code="coupon_expired", status_code=400)

    if coupon.usage_limit is not None and int(coupon.total_used or 0) >= int(coupon.usage_limit):
        raise CommerceError(f"Coupon '{norm_code}' has reached its usage limit.", code="coupon_limit_reached", status_code=400)

    user_uses = (
        db.query(CouponUsage)
        .filter(CouponUsage.coupon_id == coupon.id, CouponUsage.user_id == user_id)
        .count()
    )
    if user_uses >= int(coupon.per_user_limit or 1):
        raise CommerceError(
            f"You have already reached the per-customer limit for '{norm_code}'.",
            code="coupon_user_limit",
            status_code=400,
        )

    if subtotal < float(coupon.minimum_order_amount or 0.0):
        raise CommerceError(
            f"Minimum order of ₹{float(coupon.minimum_order_amount):.0f} required for '{norm_code}'.",
            code="min_order_not_met",
            status_code=400,
        )

    if coupon.discount_type == "first_order":
        prior_orders = (
            db.query(Order)
            .filter(Order.user_id == user_id, Order.status != "CANCELLED")
            .count()
        )
        if prior_orders > 0:
            raise CommerceError(
                f"Coupon '{norm_code}' is valid only on your first order.",
                code="first_order_only",
                status_code=400,
            )

    if coupon.applicable_restaurant_ids:
        allowed_rids = [r.upper() for r in coupon.applicable_restaurant_ids]
        if not restaurant_id or restaurant_id.upper() not in allowed_rids:
            raise CommerceError(
                f"Coupon '{norm_code}' is not valid for the selected restaurant.",
                code="restaurant_not_eligible",
                status_code=400,
            )

    if coupon.applicable_cuisines:
        allowed_cuisines = [c.strip().lower() for c in coupon.applicable_cuisines]
        if not cuisine or cuisine.strip().lower() not in allowed_cuisines:
            raise CommerceError(
                f"Coupon '{norm_code}' applies only to: {', '.join(coupon.applicable_cuisines)}.",
                code="cuisine_not_eligible",
                status_code=400,
            )

    discount = compute_coupon_discount(coupon, subtotal, delivery_fee)
    return coupon, discount


# ---------- Loyalty Rewards ----------

def get_or_create_loyalty_account(db: Session, user_id: str) -> LoyaltyAccount:
    acct = db.query(LoyaltyAccount).filter(LoyaltyAccount.user_id == user_id).first()
    if acct:
        return acct
    acct = LoyaltyAccount(
        id=generate_id("LOY"),
        user_id=user_id,
        points_balance=0,
        total_points_earned=0,
        total_points_redeemed=0,
    )
    db.add(acct)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        acct = db.query(LoyaltyAccount).filter(LoyaltyAccount.user_id == user_id).first()
        if acct:
            return acct
        raise
    db.refresh(acct)
    return acct


def compute_loyalty_discount(points: int, balance: int, max_payable: float) -> tuple[int, float]:
    """Enforce configurable block redemption (default: 100 pts = ₹50 off), never negative."""
    s = get_settings()
    block = max(1, int(s.LOYALTY_REDEEM_POINTS_BLOCK))
    block_val = max(0.0, float(s.LOYALTY_REDEEM_VALUE_INR))
    if points <= 0:
        return 0, 0.0
    if points > balance:
        raise CommerceError(
            f"Insufficient points. You have {balance} points available.",
            code="insufficient_points",
            status_code=400,
        )
    if points < block:
        raise CommerceError(
            f"Minimum {block} points required to redeem (worth ₹{block_val:.0f} off).",
            code="min_points_required",
            status_code=400,
        )
    blocks = points // block
    used_points = blocks * block
    raw_value = blocks * block_val
    discount = round(min(raw_value, max(0.0, max_payable)), 2)
    return used_points, discount


def get_loyalty_balance_payload(db: Session, user_id: str) -> dict:
    s = get_settings()
    acct = get_or_create_loyalty_account(db, user_id)
    block = max(1, int(s.LOYALTY_REDEEM_POINTS_BLOCK))
    block_val = float(s.LOYALTY_REDEEM_VALUE_INR)
    earn_rate = float(s.LOYALTY_EARN_RUPEES_PER_POINT)
    bal = int(acct.points_balance or 0)
    next_milestone = ((bal // block) + 1) * block
    progress_pct = round(((bal % block) / block) * 100, 1) if bal < next_milestone else 100.0
    redeemable_blocks = bal // block
    return {
        "account_id": acct.id,
        "points_balance": bal,
        "total_points_earned": int(acct.total_points_earned or 0),
        "total_points_redeemed": int(acct.total_points_redeemed or 0),
        "earn_rule": f"Earn 1 point per ₹{earn_rate:.0f} on completed orders",
        "redeem_rule": f"Redeem {block} points for ₹{block_val:.0f} off",
        "redeem_points_block": block,
        "redeem_value_inr": block_val,
        "redeemable_discount_inr": round(redeemable_blocks * block_val, 2),
        "next_milestone_points": next_milestone,
        "progress_to_next_pct": progress_pct,
        "points_needed_for_next": max(0, next_milestone - bal),
    }


def list_loyalty_transactions(db: Session, user_id: str, limit: int = 30) -> List[dict]:
    rows = (
        db.query(LoyaltyTransaction)
        .filter(LoyaltyTransaction.user_id == user_id)
        .order_by(LoyaltyTransaction.created_at.desc())
        .limit(max(1, min(limit, 100)))
        .all()
    )
    return [
        {
            "transaction_id": t.id,
            "order_id": t.order_id,
            "transaction_type": t.transaction_type,
            "points": int(t.points),
            "description": t.description,
            "created_at": _ensure_aware(t.created_at).isoformat(),
        }
        for t in rows
    ]


def record_discounts_on_order_placed(db: Session, user_id: str, order: Order, cart: Cart) -> None:
    """Atomically record CouponUsage & deduct redeemed loyalty points during order placement."""
    if order.coupon_code and order.coupon_discount > 0:
        coupon = db.query(Coupon).filter(Coupon.code == order.coupon_code).with_for_update().first()
        if coupon:
            coupon.total_used = int(coupon.total_used or 0) + 1
            coupon.total_discount_granted = round(float(coupon.total_discount_granted or 0.0) + float(order.coupon_discount), 2)
            db.add(
                CouponUsage(
                    id=generate_id("CU"),
                    coupon_id=coupon.id,
                    user_id=user_id,
                    order_id=order.id,
                    discount_amount=round(float(order.coupon_discount), 2),
                )
            )

    if order.loyalty_points_redeemed and order.loyalty_points_redeemed > 0:
        acct = db.query(LoyaltyAccount).filter(LoyaltyAccount.user_id == user_id).with_for_update().first()
        if acct and acct.points_balance >= order.loyalty_points_redeemed:
            acct.points_balance -= int(order.loyalty_points_redeemed)
            acct.total_points_redeemed += int(order.loyalty_points_redeemed)
            db.add(
                LoyaltyTransaction(
                    id=generate_id("LTX"),
                    user_id=user_id,
                    order_id=order.id,
                    transaction_type="redeem",
                    points=-int(order.loyalty_points_redeemed),
                    description=f"Redeemed {order.loyalty_points_redeemed} pts on order {order.id} (₹{order.loyalty_discount:.0f} off)",
                    dedupe_key=f"loyalty:redeem:{order.id}",
                )
            )

    cart.applied_coupon_code = None
    cart.applied_loyalty_points = 0


def award_loyalty_points_for_delivered_order(db: Session, order: Order) -> int:
    """Award loyalty points once when an order reaches DELIVERED."""
    if order.status != "DELIVERED":
        return 0
    s = get_settings()
    rate = max(1.0, float(s.LOYALTY_EARN_RUPEES_PER_POINT))
    pts = int(math.floor(float(order.total_amount) / rate))
    if pts <= 0:
        return 0
    dedupe = f"loyalty:earn:{order.id}"
    if db.query(LoyaltyTransaction).filter(LoyaltyTransaction.dedupe_key == dedupe).first():
        return 0

    acct = get_or_create_loyalty_account(db, order.user_id)
    acct.points_balance += pts
    acct.total_points_earned += pts
    db.add(
        LoyaltyTransaction(
            id=generate_id("LTX"),
            user_id=order.user_id,
            order_id=order.id,
            transaction_type="earn",
            points=pts,
            description=f"Earned {pts} pt(s) from delivered order {order.id} (₹{order.total_amount:.0f})",
            dedupe_key=dedupe,
        )
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        return 0
    return pts


def handle_order_cancel_loyalty(db: Session, order: Order) -> None:
    """Restore redeemed points if an order is cancelled before delivery."""
    if not order.loyalty_points_redeemed or order.loyalty_points_redeemed <= 0:
        return
    dedupe = f"loyalty:restore:{order.id}"
    if db.query(LoyaltyTransaction).filter(LoyaltyTransaction.dedupe_key == dedupe).first():
        return
    acct = get_or_create_loyalty_account(db, order.user_id)
    acct.points_balance += int(order.loyalty_points_redeemed)
    acct.total_points_redeemed = max(0, int(acct.total_points_redeemed) - int(order.loyalty_points_redeemed))
    db.add(
        LoyaltyTransaction(
            id=generate_id("LTX"),
            user_id=order.user_id,
            order_id=order.id,
            transaction_type="cancel_restore",
            points=int(order.loyalty_points_redeemed),
            description=f"Restored {order.loyalty_points_redeemed} pts from cancelled order {order.id}",
            dedupe_key=dedupe,
        )
    )


def reverse_loyalty_points_on_refund(db: Session, order: Order, refund_ratio: float = 1.0) -> int:
    """Reverse earned loyalty points proportionally for refunded orders."""
    ratio = max(0.0, min(1.0, float(refund_ratio)))
    earned_tx = (
        db.query(LoyaltyTransaction)
        .filter(LoyaltyTransaction.order_id == order.id, LoyaltyTransaction.transaction_type == "earn")
        .first()
    )
    if not earned_tx or earned_tx.points <= 0:
        return 0
    revoke = int(math.ceil(earned_tx.points * ratio))
    dedupe = f"loyalty:refund_rev:{order.id}:{int(ratio*100)}"
    if db.query(LoyaltyTransaction).filter(LoyaltyTransaction.dedupe_key == dedupe).first():
        return 0
    acct = get_or_create_loyalty_account(db, order.user_id)
    acct.points_balance = max(0, acct.points_balance - revoke)
    db.add(
        LoyaltyTransaction(
            id=generate_id("LTX"),
            user_id=order.user_id,
            order_id=order.id,
            transaction_type="refund_reversal",
            points=-revoke,
            description=f"Reversed {revoke} pt(s) due to refund on order {order.id}",
            dedupe_key=dedupe,
        )
    )
    return revoke


# ---------- Admin Coupon Management ----------

def admin_list_coupons(db: Session) -> List[dict]:
    rows = db.query(Coupon).order_by(Coupon.created_at.desc()).all()
    return [serialize_coupon(c, include_stats=True) for c in rows]


def admin_create_coupon(db: Session, payload: dict) -> dict:
    code = str(payload["code"]).strip().upper()
    if db.query(Coupon).filter(Coupon.code == code).first():
        raise CommerceError(f"Coupon code '{code}' already exists.", code="duplicate_coupon", status_code=409)
    now = utcnow()
    c = Coupon(
        id=generate_id("CPN"),
        code=code,
        description=str(payload["description"]).strip(),
        discount_type=str(payload["discount_type"]).strip().lower(),
        discount_value=float(payload.get("discount_value", 0)),
        minimum_order_amount=float(payload.get("minimum_order_amount", 0)),
        maximum_discount=float(payload["maximum_discount"]) if payload.get("maximum_discount") is not None else None,
        usage_limit=int(payload["usage_limit"]) if payload.get("usage_limit") is not None else None,
        per_user_limit=int(payload.get("per_user_limit", 1)),
        applicable_restaurant_ids=[str(x).upper() for x in (payload.get("applicable_restaurant_ids") or [])],
        applicable_cuisines=[str(x) for x in (payload.get("applicable_cuisines") or [])],
        start_date=payload.get("start_date") or (now - timedelta(minutes=1)),
        expiry_date=payload.get("expiry_date") or (now + timedelta(days=30)),
        is_active=bool(payload.get("is_active", True)),
    )
    db.add(c)
    db.commit()
    db.refresh(c)
    return serialize_coupon(c, include_stats=True)


def admin_update_coupon(db: Session, coupon_id: str, updates: dict) -> dict:
    c = db.query(Coupon).filter(Coupon.id == coupon_id).first()
    if not c:
        raise CommerceError("Coupon not found.", code="coupon_not_found", status_code=404)
    for field in (
        "description",
        "discount_type",
        "discount_value",
        "minimum_order_amount",
        "maximum_discount",
        "usage_limit",
        "per_user_limit",
        "applicable_restaurant_ids",
        "applicable_cuisines",
        "start_date",
        "expiry_date",
        "is_active",
    ):
        if field in updates and updates[field] is not None:
            setattr(c, field, updates[field])
    c.updated_at = utcnow()
    db.commit()
    db.refresh(c)
    return serialize_coupon(c, include_stats=True)
