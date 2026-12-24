"""Order preview, cryptographically bound confirmation IDs, atomic placement, tracking & cancellation."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import List

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.core.config import get_settings
from backend.app.core.safety import validate_dish_for_user
from backend.app.core.security import (
    compute_cart_hash,
    generate_confirmation_id,
    generate_id,
    generate_order_id,
    utcnow,
)
from backend.app.models.models import (
    CartItem,
    Dish,
    Order,
    OrderConfirmation,
    OrderItem,
    OrderStatusHistory,
    Payment,
    Restaurant,
    UserProfile,
)
from backend.app.services.commerce import (
    CommerceError,
    get_or_create_cart,
    invalidate_user_confirmations,
    serialize_cart,
)
from backend.app.services.notification_service import notify_order_status, notify_payment_event
from backend.app.services.coupon_loyalty_service import (
    handle_order_cancel_loyalty,
    record_discounts_on_order_placed,
)
from backend.app.services.inventory_service import (
    deduct_inventory_for_order,
    restore_inventory_for_cancelled_order,
)


ORDER_SEQUENCE = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]
CANCELLABLE_STATUSES = {"PLACED", "ACCEPTED", "PREPARING"}


def _ensure_aware(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def preview_order(db: Session, profile: UserProfile, delivery_instructions: str = "") -> dict:
    """Validate cart, invalidate prior confirmations, and create a bound confirmation ID."""
    settings = get_settings()
    cart = get_or_create_cart(db, profile.user_id)
    cart_data = serialize_cart(db, profile, cart)

    if not cart_data["items"]:
        raise CommerceError("Your cart is empty. Add items before previewing an order.", code="empty_cart", status_code=400)

    if not cart_data["restaurant_is_open"]:
        raise CommerceError(
            f"'{cart_data['restaurant_name']}' is currently closed and cannot accept orders.",
            code="restaurant_closed",
            status_code=400,
        )

    if not cart_data["validation_ok"]:
        raise CommerceError(
            "Cart failed safety validation: " + " | ".join(cart_data["validation_messages"]),
            code="safety_violation",
            status_code=400,
            details={"messages": cart_data["validation_messages"]},
        )

    # Invalidate older unused confirmations for this user
    invalidate_user_confirmations(db, profile.user_id)

    cart_hash = compute_cart_hash(cart_data["restaurant_id"], cart_data["items"], cart_data["total"])
    ttl_seconds = int(settings.CONFIRMATION_TTL_SECONDS)
    expires_at = utcnow() + timedelta(seconds=ttl_seconds)
    conf_id = generate_confirmation_id()
    high_value_threshold = float(settings.HIGH_VALUE_THRESHOLD_INR)
    requires_hv = cart_data["total"] > high_value_threshold

    conf = OrderConfirmation(
        id=conf_id,
        user_id=profile.user_id,
        restaurant_id=cart_data["restaurant_id"],
        cart_hash=cart_hash,
        cart_snapshot=cart_data,
        delivery_instructions=(delivery_instructions or "").strip()[:500],
        subtotal=cart_data["subtotal"],
        delivery_fee=cart_data["delivery_fee"],
        platform_fee=cart_data["platform_fee"],
        taxes=cart_data["taxes"],
        total_amount=cart_data["total"],
        eta_minutes=cart_data["eta_minutes"] or 25,
        requires_high_value_ack=requires_hv,
        high_value_acknowledged=False,
        is_used=False,
        invalidated=False,
        expires_at=expires_at,
    )
    db.add(conf)
    db.commit()

    hv_warning = None
    if requires_hv:
        hv_warning = (
            f"High-value order warning: Total ₹{cart_data['total']:.2f} exceeds ₹{high_value_threshold:.0f}. "
            "Explicit secondary acknowledgement is required before placing this order."
        )

    return {
        "confirmation_id": conf_id,
        "expires_at": expires_at,
        "expires_in_seconds": ttl_seconds,
        "restaurant_id": cart_data["restaurant_id"],
        "restaurant_name": cart_data["restaurant_name"],
        "delivery_address": profile.address,
        "delivery_instructions": conf.delivery_instructions,
        "items": cart_data["items"],
        "subtotal": cart_data["subtotal"],
        "delivery_fee": cart_data["delivery_fee"],
        "platform_fee": cart_data["platform_fee"],
        "taxes": cart_data["taxes"],
        "coupon_code": cart_data.get("coupon_code"),
        "coupon_discount": cart_data.get("coupon_discount", 0.0),
        "loyalty_points_redeemed": cart_data.get("loyalty_points_redeemed", 0),
        "loyalty_discount": cart_data.get("loyalty_discount", 0.0),
        "total": cart_data["total"],
        "eta_minutes": conf.eta_minutes,
        "distance_km": cart_data["distance_km"],
        "requires_high_value_ack": requires_hv,
        "high_value_warning": hv_warning,
        "safety_checks": {
            "diet": profile.diet,
            "diet_verified": True,
            "allergens_checked": list(profile.allergens or []),
            "allergens_verified": True,
            "restaurant_open": True,
            "within_default_budget": cart_data["total"] <= float(profile.default_budget),
            "default_budget": float(profile.default_budget),
        },
    }


def acknowledge_high_value_confirmation(db: Session, profile: UserProfile, confirmation_id: str) -> dict:
    """Explicitly record secondary acknowledgement for orders exceeding ₹2,000."""
    conf = db.query(OrderConfirmation).filter(OrderConfirmation.id == confirmation_id).first()
    if not conf or conf.user_id != profile.user_id:
        raise CommerceError("Invalid confirmation ID.", code="invalid_confirmation", status_code=400)
    if conf.is_used:
        raise CommerceError("Confirmation ID has already been used.", code="confirmation_used", status_code=400)
    if conf.invalidated:
        raise CommerceError("Confirmation ID was invalidated due to cart changes.", code="confirmation_invalidated", status_code=400)
    if _ensure_aware(conf.expires_at) <= utcnow():
        raise CommerceError("Confirmation ID has expired.", code="confirmation_expired", status_code=400)

    conf.high_value_acknowledged = True
    db.commit()
    return {"confirmation_id": conf.id, "high_value_acknowledged": True}


def place_order(
    db: Session,
    profile: UserProfile,
    confirmation_id: str,
    high_value_acknowledged: bool = False,
) -> dict:
    """Atomically verify confirmation ID and create a real persisted order."""
    if not confirmation_id or not str(confirmation_id).strip():
        raise CommerceError("A valid confirmation_id from preview_order is required.", code="missing_confirmation", status_code=400)

    conf_id = str(confirmation_id).strip()
    conf = (
        db.query(OrderConfirmation)
        .filter(OrderConfirmation.id == conf_id)
        .with_for_update()
        .first()
    )

    if not conf:
        raise CommerceError("Invalid confirmation ID.", code="invalid_confirmation", status_code=400)

    if conf.user_id != profile.user_id:
        raise CommerceError("Confirmation ID does not belong to the authenticated user.", code="confirmation_forbidden", status_code=403)

    if conf.is_used:
        raise CommerceError("Confirmation ID has already been used. Duplicate orders are blocked.", code="confirmation_used", status_code=409)

    if conf.invalidated:
        raise CommerceError("Confirmation ID was invalidated because the cart changed. Call preview_order again.", code="confirmation_invalidated", status_code=409)

    if _ensure_aware(conf.expires_at) <= utcnow():
        raise CommerceError("Confirmation ID has expired. Call preview_order again.", code="confirmation_expired", status_code=400)

    # Re-check current cart matches the confirmation snapshot exactly
    cart = get_or_create_cart(db, profile.user_id)
    current_cart = serialize_cart(db, profile, cart)
    if not current_cart["items"]:
        raise CommerceError("Cart is empty. Cannot place order.", code="empty_cart", status_code=400)

    current_hash = compute_cart_hash(current_cart["restaurant_id"], current_cart["items"], current_cart["total"])
    if current_hash != conf.cart_hash:
        conf.invalidated = True
        db.commit()
        raise CommerceError(
            "Cart has been modified since preview_order. Confirmation invalidated — please preview again.",
            code="cart_modified",
            status_code=409,
        )

    # Re-verify restaurant is still open
    restaurant = db.query(Restaurant).filter(Restaurant.id == conf.restaurant_id).first()
    if not restaurant or not restaurant.is_open:
        raise CommerceError(
            f"Restaurant '{conf.restaurant_id}' is currently closed and cannot accept orders.",
            code="restaurant_closed",
            status_code=400,
        )

    # Re-verify every dish against user's current dietary & allergen profile
    for ci in current_cart["items"]:
        dish = db.query(Dish).filter(Dish.id == ci["dish_id"]).first()
        if not dish:
            raise CommerceError(f"Dish {ci['dish_id']} is no longer available.", code="dish_unavailable", status_code=400)
        val = validate_dish_for_user(
            profile.diet, profile.allergens, dish.veg_type, dish.jain_friendly, dish.allergens
        )
        if not val["safe"]:
            msg = val["diet_message"] if not val["diet_ok"] else val["allergen_message"]
            raise CommerceError(
                f"Order blocked — '{dish.name}' violates your current profile restrictions: {msg}",
                code="safety_violation",
                status_code=400,
            )

    # High-value (> ₹2,000) secondary acknowledgement enforcement
    hv_ack = bool(high_value_acknowledged or conf.high_value_acknowledged)
    if conf.requires_high_value_ack and not hv_ack:
        raise CommerceError(
            f"Orders above ₹{get_settings().HIGH_VALUE_THRESHOLD_INR:.0f} require explicit secondary acknowledgement (high_value_acknowledged=true).",
            code="high_value_ack_required",
            status_code=400,
            details={"total": conf.total_amount, "threshold": get_settings().HIGH_VALUE_THRESHOLD_INR},
        )

    # Mark confirmation as used atomically (also protected by unique constraint on orders.confirmation_id)
    now = utcnow()
    updated = (
        db.query(OrderConfirmation)
        .filter(
            OrderConfirmation.id == conf.id,
            OrderConfirmation.is_used.is_(False),
            OrderConfirmation.invalidated.is_(False),
        )
        .update({"is_used": True, "used_at": now, "high_value_acknowledged": hv_ack}, synchronize_session=False)
    )
    if updated != 1:
        db.rollback()
        raise CommerceError("Confirmation ID was already consumed by a concurrent request.", code="confirmation_used", status_code=409)

    order_id = generate_order_id()
    order = Order(
        id=order_id,
        user_id=profile.user_id,
        restaurant_id=restaurant.id,
        restaurant_name=restaurant.name,
        confirmation_id=conf.id,
        status="PLACED",
        delivery_address=profile.address,
        delivery_instructions=conf.delivery_instructions,
        subtotal=conf.subtotal,
        delivery_fee=conf.delivery_fee,
        platform_fee=conf.platform_fee,
        taxes=conf.taxes,
        coupon_code=current_cart.get("coupon_code"),
        coupon_discount=float(current_cart.get("coupon_discount", 0.0)),
        loyalty_points_redeemed=int(current_cart.get("loyalty_points_redeemed", 0)),
        loyalty_discount=float(current_cart.get("loyalty_discount", 0.0)),
        total_amount=conf.total_amount,
        eta_minutes=conf.eta_minutes,
        high_value_acknowledged=hv_ack,
        created_at=now,
        updated_at=now,
    )
    db.add(order)
    db.flush()

    for ci in current_cart["items"]:
        db.add(
            OrderItem(
                id=generate_id("OI"),
                order_id=order_id,
                dish_id=ci["dish_id"],
                dish_name=ci["dish_name"],
                veg_type=ci["veg_type"],
                jain_friendly=ci["jain_friendly"],
                quantity=ci["quantity"],
                unit_price=ci["unit_price"],
                line_total=ci["line_total"],
            )
        )

    db.add(
        OrderStatusHistory(
            id=generate_id("OSH"),
            order_id=order_id,
            status="PLACED",
            note="Order confirmed and placed successfully.",
            timestamp=now,
        )
    )

    # Flush OrderItems so order.items is populated for atomic inventory deduction
    db.flush()
    deduct_inventory_for_order(db, order, performed_by=profile.user_id)
    record_discounts_on_order_placed(db, profile.user_id, order, cart)
    db.query(CartItem).filter(CartItem.cart_id == cart.id).delete()
    cart.restaurant_id = None
    cart.updated_at = now

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise CommerceError("Duplicate order prevented.", code="duplicate_order", status_code=409)

    db.refresh(order)
    try:
        notify_order_status(
            db,
            user_id=profile.user_id,
            order_id=order.id,
            restaurant_name=order.restaurant_name,
            status="PLACED",
        )
    except Exception:
        pass
    return serialize_order(order)


def serialize_order(order: Order) -> dict:
    return {
        "order_id": order.id,
        "restaurant_id": order.restaurant_id,
        "restaurant_name": order.restaurant_name,
        "status": order.status,
        "delivery_address": order.delivery_address,
        "delivery_instructions": order.delivery_instructions,
        "items": [
            {
                "dish_id": item.dish_id,
                "dish_name": item.dish_name,
                "veg_type": item.veg_type,
                "jain_friendly": bool(item.jain_friendly),
                "quantity": int(item.quantity),
                "unit_price": round(float(item.unit_price), 2),
                "line_total": round(float(item.line_total), 2),
            }
            for item in order.items
        ],
        "subtotal": round(float(order.subtotal), 2),
        "delivery_fee": round(float(order.delivery_fee), 2),
        "platform_fee": round(float(order.platform_fee), 2),
        "taxes": round(float(order.taxes), 2),
        "coupon_code": order.coupon_code,
        "coupon_discount": round(float(getattr(order, "coupon_discount", 0.0) or 0.0), 2),
        "loyalty_points_redeemed": int(getattr(order, "loyalty_points_redeemed", 0) or 0),
        "loyalty_discount": round(float(getattr(order, "loyalty_discount", 0.0) or 0.0), 2),
        "total": round(float(order.total_amount), 2),
        "eta_minutes": int(order.eta_minutes),
        "high_value_acknowledged": bool(order.high_value_acknowledged),
        "created_at": order.created_at,
        "updated_at": order.updated_at,
        "status_history": [
            {
                "status": h.status,
                "note": h.note,
                "timestamp": h.timestamp,
            }
            for h in order.status_history
        ],
    }


def track_order(db: Session, profile: UserProfile, order_id: str) -> dict:
    order = db.query(Order).filter(Order.id == order_id.strip().upper()).first()
    if not order or order.user_id != profile.user_id:
        raise CommerceError(f"Order '{order_id}' not found.", code="order_not_found", status_code=404)
    return serialize_order(order)


def list_orders(db: Session, profile: UserProfile) -> List[dict]:
    orders = (
        db.query(Order)
        .filter(Order.user_id == profile.user_id)
        .order_by(Order.created_at.desc())
        .all()
    )
    return [serialize_order(o) for o in orders]


def cancel_order(db: Session, profile: UserProfile, order_id: str, reason: str = "Cancelled by user") -> dict:
    order = db.query(Order).filter(Order.id == order_id.strip().upper()).first()
    if not order or order.user_id != profile.user_id:
        raise CommerceError(f"Order '{order_id}' not found.", code="order_not_found", status_code=404)

    if order.status == "CANCELLED":
        return {"cancelled": True, "message": "Order is already cancelled.", "order": serialize_order(order)}

    if order.status not in CANCELLABLE_STATUSES:
        raise CommerceError(
            f"Order cannot be cancelled while in status '{order.status}'.",
            code="cannot_cancel",
            status_code=400,
        )

    now = utcnow()
    order.status = "CANCELLED"
    order.updated_at = now
    db.add(
        OrderStatusHistory(
            id=generate_id("OSH"),
            order_id=order.id,
            status="CANCELLED",
            note=reason[:280],
            timestamp=now,
        )
    )
    db.commit()
    db.refresh(order)
    try:
        restore_inventory_for_cancelled_order(db, order, performed_by=profile.user_id)
        handle_order_cancel_loyalty(db, order)
        db.commit()
        notify_order_status(
            db,
            user_id=profile.user_id,
            order_id=order.id,
            restaurant_name=order.restaurant_name,
            status="CANCELLED",
        )
        paid = (
            db.query(Payment)
            .filter(Payment.order_id == order.id, Payment.status == "SUCCESS")
            .first()
        )
        if paid:
            paid.status = "REFUNDED"
            paid.updated_at = utcnow()
            db.commit()
            notify_payment_event(
                db,
                user_id=profile.user_id,
                payment_id=paid.id,
                event_type="refund_initiated",
                amount=float(paid.amount),
                order_id=order.id,
                restaurant_name=order.restaurant_name,
            )
    except Exception:
        pass
    return {"cancelled": True, "message": f"Order {order.id} has been cancelled.", "order": serialize_order(order)}
