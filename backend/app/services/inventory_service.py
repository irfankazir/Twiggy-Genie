"""Module 9: Inventory, Stock Alerts & Restaurant Availability service.

Guarantees:
- Never allows negative stock quantities or overselling.
- Uses row-level locking (`with_for_update`) & `dedupe_key` idempotency on order deductions/restores.
- Deduplicates low-stock & out-of-stock alerts (one open alert per dish while below threshold).
- Keeps `Restaurant.is_open` synchronized with `RestaurantAvailability`.
"""
from __future__ import annotations

from typing import List, Optional

from sqlalchemy.orm import Session

from backend.app.core.images import get_dish_image_meta
from backend.app.core.security import generate_id, utcnow
from backend.app.models.models import (
    Dish,
    InventoryAlert,
    InventoryTransaction,
    Order,
    Restaurant,
    RestaurantAvailability,
)
from backend.app.services.catalog_cache import invalidate_catalog_cache
from backend.app.services.commerce import CommerceError


def compute_availability_status(dish: Dish) -> str:
    if not bool(getattr(dish, "is_available", True)):
        if dish.stock_quantity is not None and dish.stock_quantity == 0:
            return "out_of_stock"
        return "unavailable"
    qty = getattr(dish, "stock_quantity", None)
    thresh = int(getattr(dish, "low_stock_threshold", 5) or 5)
    if qty is not None:
        if qty <= 0:
            return "out_of_stock"
        if qty <= thresh:
            return "low_stock"
    return "available"


def serialize_dish_inventory(dish: Dish, restaurant_name: str = "") -> dict:
    status = compute_availability_status(dish)
    return {
        "inventory_id": dish.id,
        "dish_id": dish.id,
        "restaurant_id": dish.restaurant_id,
        "restaurant_name": restaurant_name,
        "dish_name": dish.name,
        "price": round(float(dish.price), 2),
        "veg_type": dish.veg_type,
        "available_quantity": getattr(dish, "stock_quantity", None),
        "low_stock_threshold": int(getattr(dish, "low_stock_threshold", 5) or 5),
        "is_available": bool(getattr(dish, "is_available", True)),
        "status": status,
        "dish_image_url": get_dish_image_meta(dish.name, dish.veg_type)["dish_image_url"],
    }


def _sync_alerts(db: Session, dish: Dish) -> None:
    qty = getattr(dish, "stock_quantity", None)
    thresh = int(getattr(dish, "low_stock_threshold", 5) or 5)
    if qty is None:
        return

    open_alerts = (
        db.query(InventoryAlert)
        .filter(InventoryAlert.dish_id == dish.id, InventoryAlert.is_resolved.is_(False))
        .all()
    )
    if qty > thresh:
        now = utcnow()
        for a in open_alerts:
            a.is_resolved = True
            a.resolved_at = now
        return

    target_type = "out_of_stock" if qty == 0 else "low_stock"
    existing = next((a for a in open_alerts if a.alert_type == target_type), None)
    if existing:
        existing.current_quantity = qty
        existing.threshold = thresh
    else:
        db.add(
            InventoryAlert(
                id=generate_id("IAL"),
                dish_id=dish.id,
                restaurant_id=dish.restaurant_id,
                alert_type=target_type,
                current_quantity=qty,
                threshold=thresh,
                is_resolved=False,
            )
        )


def apply_stock_adjustment(
    db: Session,
    dish: Dish,
    *,
    delta: int,
    performed_by: str,
    reason: str = "",
    tx_type: str = "manual_adjust",
    reference_order_id: Optional[str] = None,
    dedupe_key: Optional[str] = None,
) -> dict:
    if dedupe_key:
        existing = db.query(InventoryTransaction).filter(InventoryTransaction.dedupe_key == dedupe_key).first()
        if existing:
            return {"duplicate_prevented": True, "resulting_quantity": existing.resulting_quantity}

    cur = getattr(dish, "stock_quantity", None)
    base_qty = int(cur) if cur is not None else 0
    new_qty = base_qty + int(delta)
    if new_qty < 0:
        raise CommerceError(
            f"Cannot reduce stock below 0 for '{dish.name}' (available: {base_qty}, requested: {delta}).",
            code="negative_stock_forbidden",
            status_code=400,
        )
    dish.stock_quantity = new_qty
    if new_qty == 0:
        dish.is_available = False
    elif base_qty == 0 and new_qty > 0 and tx_type in ("manual_adjust", "bulk_update", "csv_import", "cancel_restore"):
        dish.is_available = True

    db.add(
        InventoryTransaction(
            id=generate_id("ITX"),
            dish_id=dish.id,
            restaurant_id=dish.restaurant_id,
            transaction_type=tx_type,
            quantity_changed=int(delta),
            resulting_quantity=new_qty,
            reference_order_id=reference_order_id,
            performed_by=performed_by,
            reason=reason[:280],
            dedupe_key=dedupe_key,
        )
    )
    _sync_alerts(db, dish)
    return {"duplicate_prevented": False, "resulting_quantity": new_qty}


def deduct_inventory_for_order(db: Session, order: Order, performed_by: str) -> None:
    """Validate & atomically deduct tracked stock when an order is placed."""
    for item in order.items:
        dish = db.query(Dish).filter(Dish.id == item.dish_id).with_for_update().first()
        if not dish:
            raise CommerceError(f"Dish '{item.dish_name}' is no longer available.", code="dish_unavailable", status_code=409)
        if not bool(getattr(dish, "is_available", True)):
            raise CommerceError(f"Dish '{dish.name}' is currently sold out or unavailable.", code="dish_unavailable", status_code=409)
        if dish.stock_quantity is not None:
            if int(dish.stock_quantity) < int(item.quantity):
                raise CommerceError(
                    f"Only {dish.stock_quantity} left for '{dish.name}' (requested {item.quantity}).",
                    code="insufficient_stock",
                    status_code=409,
                )
            apply_stock_adjustment(
                db,
                dish,
                delta=-int(item.quantity),
                performed_by=performed_by,
                reason=f"Order {order.id} placed",
                tx_type="order_deduct",
                reference_order_id=order.id,
                dedupe_key=f"inv:deduct:{order.id}:{dish.id}",
            )


def restore_inventory_for_cancelled_order(db: Session, order: Order, performed_by: str) -> None:
    """Restore previously deducted stock when an order is cancelled."""
    deducted = (
        db.query(InventoryTransaction)
        .filter(
            InventoryTransaction.reference_order_id == order.id,
            InventoryTransaction.transaction_type == "order_deduct",
        )
        .all()
    )
    for tx in deducted:
        dish = db.query(Dish).filter(Dish.id == tx.dish_id).with_for_update().first()
        if dish and tx.quantity_changed < 0:
            apply_stock_adjustment(
                db,
                dish,
                delta=-int(tx.quantity_changed),  # positive restore
                performed_by=performed_by,
                reason=f"Restored from cancelled order {order.id}",
                tx_type="cancel_restore",
                reference_order_id=order.id,
                dedupe_key=f"inv:restore:{order.id}:{dish.id}",
            )


def get_restaurant_availability_payload(db: Session, restaurant_id: str) -> dict:
    rid = restaurant_id.strip().upper()
    rest = db.query(Restaurant).filter(Restaurant.id == rid).first()
    if not rest:
        raise CommerceError(f"Restaurant '{restaurant_id}' not found.", code="not_found", status_code=404)
    ra = db.query(RestaurantAvailability).filter(RestaurantAvailability.restaurant_id == rid).first()
    if not ra:
        return {
            "restaurant_id": rid,
            "restaurant_name": rest.name,
            "availability_status": "open" if rest.is_open else "closed",
            "accepts_orders": bool(rest.is_open),
            "override_note": "",
            "open_hours": rest.open_hours,
        }
    return {
        "restaurant_id": rid,
        "restaurant_name": rest.name,
        "availability_status": ra.availability_status,
        "accepts_orders": bool(ra.accepts_orders),
        "override_note": ra.override_note,
        "open_hours": rest.open_hours,
        "updated_at": ra.updated_at.isoformat() if ra.updated_at else None,
    }


def update_restaurant_availability(
    db: Session,
    restaurant_id: str,
    availability_status: str,
    accepts_orders: bool,
    override_note: str = "",
) -> dict:
    rid = restaurant_id.strip().upper()
    rest = db.query(Restaurant).filter(Restaurant.id == rid).first()
    if not rest:
        raise CommerceError(f"Restaurant '{restaurant_id}' not found.", code="not_found", status_code=404)

    ra = db.query(RestaurantAvailability).filter(RestaurantAvailability.restaurant_id == rid).first()
    if not ra:
        ra = RestaurantAvailability(restaurant_id=rid)
        db.add(ra)
    ra.availability_status = availability_status
    ra.accepts_orders = bool(accepts_orders)
    ra.override_note = (override_note or "")[:280]
    ra.updated_at = utcnow()

    # Keep Restaurant.is_open synchronized so all order endpoints respect availability
    rest.is_open = bool(accepts_orders and availability_status == "open")
    db.commit()
    invalidate_catalog_cache()
    return get_restaurant_availability_payload(db, rid)
