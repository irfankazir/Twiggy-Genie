"""Module 7: Complete Role-Protected Admin Dashboard API with Audit Logging.

Roles supported:
- super_admin: full access (also granted to emails in ADMIN_EMAILS env var)
- admin: full operational access (restaurants, menu, orders, customers, payments, reviews, inventory, analytics)
- restaurant_manager: restaurants, menu, orders, inventory
- support_staff: read-only dashboard/orders/customers/reviews + review moderation
"""
from __future__ import annotations

import csv
import io
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from backend.app.api.deps import get_current_user
from backend.app.core.config import get_settings
from backend.app.core.safety import detect_prompt_injection, normalize_allergens
from backend.app.core.security import generate_id, utcnow
from backend.app.database.session import get_db
from backend.app.models.models import (
    AuditLog,
    Coupon,
    Dish,
    Order,
    OrderItem,
    OrderStatusHistory,
    Payment,
    Restaurant,
    RestaurantReview,
    User,
    UserProfile,
)
from backend.app.services.catalog_cache import invalidate_catalog_cache
from backend.app.services.coupon_loyalty_service import (
    award_loyalty_points_for_delivered_order,
    handle_order_cancel_loyalty,
)
from backend.app.services.notification_service import notify_order_status
from backend.app.services.order_service import ORDER_SEQUENCE

router = APIRouter(prefix="/api/admin", tags=["Admin Dashboard"])

ADMIN_ROLES = {"super_admin", "admin", "restaurant_manager", "support_staff"}


def resolve_user_role(user: User) -> str:
    s = get_settings()
    admin_emails = {e.strip().lower() for e in (s.ADMIN_EMAILS or "").split(",") if e.strip()}
    if user.email and user.email.lower() in admin_emails:
        return "super_admin"
    role = (getattr(user, "role", None) or "user").strip().lower()
    if role in ADMIN_ROLES:
        return role
    if getattr(user, "is_admin", False):
        return "admin"
    return "user"


def require_roles(*allowed: str):
    allowed_set = set(allowed) if allowed else ADMIN_ROLES

    def _dep(auth: tuple[User, UserProfile] = Depends(get_current_user)) -> tuple[User, str]:
        user, _profile = auth
        role = resolve_user_role(user)
        if role not in allowed_set:
            raise HTTPException(
                status_code=403,
                detail=f"Admin permission required ({', '.join(sorted(allowed_set))}).",
            )
        return user, role

    return _dep


def log_audit(
    db: Session,
    admin_user: User,
    admin_role: str,
    action: str,
    entity_type: str,
    entity_id: str,
    details: Optional[dict] = None,
) -> None:
    safe_details = {
        k: v
        for k, v in (details or {}).items()
        if not any(sec in k.lower() for sec in ("password", "secret", "token", "cvv", "card", "pin"))
    }
    db.add(
        AuditLog(
            id=generate_id("AUD"),
            admin_id=admin_user.id,
            admin_role=admin_role,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            details=safe_details,
            created_at=utcnow(),
        )
    )


def _date_key(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%d")


# ---------- Schemas ----------

class AdminRestaurantCreate(BaseModel):
    id: str = Field(..., min_length=2, max_length=32)
    name: str = Field(..., min_length=2, max_length=180)
    city: str = Field(..., min_length=2, max_length=80)
    cuisine: str = Field(..., min_length=2, max_length=80)
    description: str = ""
    lat: float = 12.9716
    lng: float = 77.5946
    open_hours: str = "10:00-23:00"
    is_open: bool = True
    price_band: int = Field(default=2, ge=1, le=4)
    restaurant_image_url: Optional[str] = None


class AdminRestaurantUpdate(BaseModel):
    name: Optional[str] = None
    city: Optional[str] = None
    cuisine: Optional[str] = None
    description: Optional[str] = None
    lat: Optional[float] = None
    lng: Optional[float] = None
    open_hours: Optional[str] = None
    is_open: Optional[bool] = None
    price_band: Optional[int] = Field(default=None, ge=1, le=4)
    restaurant_image_url: Optional[str] = None


class AdminDishCreate(BaseModel):
    id: Optional[str] = None
    name: str = Field(..., min_length=2, max_length=200)
    veg_type: str = Field(..., pattern="^(veg|egg|nonveg)$")
    jain_friendly: bool = False
    spice_level: int = Field(default=2, ge=0, le=5)
    allergens: List[str] = Field(default_factory=list)
    price: float = Field(..., gt=0)
    prep_minutes: int = Field(default=18, ge=1, le=180)
    is_available: bool = True
    stock_quantity: Optional[int] = Field(default=None, ge=0)
    low_stock_threshold: int = Field(default=5, ge=0)


class AdminDishUpdate(BaseModel):
    name: Optional[str] = None
    veg_type: Optional[str] = Field(default=None, pattern="^(veg|egg|nonveg)$")
    jain_friendly: Optional[bool] = None
    spice_level: Optional[int] = Field(default=None, ge=0, le=5)
    allergens: Optional[List[str]] = None
    price: Optional[float] = Field(default=None, gt=0)
    prep_minutes: Optional[int] = Field(default=None, ge=1, le=180)
    is_available: Optional[bool] = None
    stock_quantity: Optional[int] = Field(default=None, ge=0)
    low_stock_threshold: Optional[int] = Field(default=None, ge=0)


class AdminOrderStatusUpdate(BaseModel):
    status: str
    note: str = ""


class AdminCustomerStatusUpdate(BaseModel):
    is_suspended: bool


class AdminReviewModerate(BaseModel):
    is_hidden: bool
    moderation_note: str = ""


class AdminInventoryUpdate(BaseModel):
    is_available: Optional[bool] = None
    stock_quantity: Optional[int] = Field(default=None, ge=0)
    low_stock_threshold: Optional[int] = Field(default=None, ge=0)


# ---------- Endpoints ----------

@router.get("/me")
def api_admin_me(ctx: tuple[User, str] = Depends(require_roles())):
    user, role = ctx
    return {
        "user_id": user.id,
        "email": user.email,
        "role": role,
        "permissions": {
            "manage_restaurants": role in {"super_admin", "admin", "restaurant_manager"},
            "manage_menu": role in {"super_admin", "admin", "restaurant_manager"},
            "manage_orders": role in {"super_admin", "admin", "restaurant_manager"},
            "manage_customers": role in {"super_admin", "admin"},
            "manage_coupons": role in {"super_admin", "admin"},
            "moderate_reviews": role in {"super_admin", "admin", "support_staff"},
            "manage_inventory": role in {"super_admin", "admin", "restaurant_manager"},
            "view_payments": role in {"super_admin", "admin"},
            "view_audit_logs": role in {"super_admin", "admin"},
        },
    }


@router.get("/dashboard")
def api_admin_dashboard(
    _ctx: tuple[User, str] = Depends(require_roles()),
    db: Session = Depends(get_db),
):
    now = utcnow()
    today_key = _date_key(now)

    total_customers = db.query(User).filter(User.is_eval.is_(False)).count()
    total_restaurants = db.query(Restaurant).count()
    all_orders = db.query(Order).all()
    active_coupons = (
        db.query(Coupon)
        .filter(Coupon.is_active.is_(True), Coupon.expiry_date >= now)
        .count()
    )

    total_orders = len(all_orders)
    pending_orders = sum(1 for o in all_orders if o.status in ("PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"))
    completed_orders = sum(1 for o in all_orders if o.status == "DELIVERED")
    cancelled_orders = sum(1 for o in all_orders if o.status == "CANCELLED")
    valid_orders = [o for o in all_orders if o.status != "CANCELLED"]
    total_revenue = round(sum(float(o.total_amount) for o in valid_orders), 2)
    today_revenue = round(
        sum(float(o.total_amount) for o in valid_orders if _date_key(o.created_at) == today_key),
        2,
    )
    avg_order_value = round(total_revenue / len(valid_orders), 2) if valid_orders else 0.0

    # Daily revenue/orders (last 14 days)
    daily_map: dict[str, dict] = defaultdict(lambda: {"date": "", "orders": 0, "revenue": 0.0})
    status_counts: dict[str, int] = defaultdict(int)
    rest_stats: dict[str, dict] = defaultdict(lambda: {"restaurant_id": "", "name": "", "orders": 0, "revenue": 0.0})

    for o in all_orders:
        dk = _date_key(o.created_at)
        daily_map[dk]["date"] = dk
        daily_map[dk]["orders"] += 1
        if o.status != "CANCELLED":
            daily_map[dk]["revenue"] = round(daily_map[dk]["revenue"] + float(o.total_amount), 2)
            rs = rest_stats[o.restaurant_id]
            rs["restaurant_id"] = o.restaurant_id
            rs["name"] = o.restaurant_name
            rs["orders"] += 1
            rs["revenue"] = round(rs["revenue"] + float(o.total_amount), 2)
        status_counts[o.status] += 1

    top_restaurants = sorted(rest_stats.values(), key=lambda x: (-x["revenue"], -x["orders"]))[:5]
    daily_series = sorted(daily_map.values(), key=lambda x: x["date"])[-14:]

    # Popular dishes from actual OrderItems
    dish_rows = (
        db.query(OrderItem.dish_id, OrderItem.dish_name, func.sum(OrderItem.quantity), func.sum(OrderItem.line_total))
        .group_by(OrderItem.dish_id, OrderItem.dish_name)
        .order_by(func.sum(OrderItem.quantity).desc())
        .limit(5)
        .all()
    )
    popular_dishes = [
        {"dish_id": did, "name": dname, "quantity_sold": int(qty or 0), "revenue": round(float(rev or 0), 2)}
        for did, dname, qty, rev in dish_rows
    ]

    return {
        "total_customers": total_customers,
        "total_restaurants": total_restaurants,
        "total_orders": total_orders,
        "pending_orders": pending_orders,
        "completed_orders": completed_orders,
        "cancelled_orders": cancelled_orders,
        "total_revenue": total_revenue,
        "today_revenue": today_revenue,
        "average_order_value": avg_order_value,
        "active_coupons": active_coupons,
        "status_distribution": dict(status_counts),
        "daily_series": daily_series,
        "top_restaurants": top_restaurants,
        "popular_dishes": popular_dishes,
    }


@router.get("/analytics")
def api_admin_analytics(
    days: int = Query(default=30, ge=1, le=365),
    _ctx: tuple[User, str] = Depends(require_roles()),
    db: Session = Depends(get_db),
):
    cutoff = utcnow() - timedelta(days=days)
    orders = db.query(Order).filter(Order.created_at >= cutoff).all()
    total = len(orders)
    cancelled = sum(1 for o in orders if o.status == "CANCELLED")
    valid = [o for o in orders if o.status != "CANCELLED"]
    revenue = round(sum(float(o.total_amount) for o in valid), 2)
    aov = round(revenue / len(valid), 2) if valid else 0.0
    new_customers = db.query(User).filter(User.is_eval.is_(False), User.created_at >= cutoff).count()
    coupons = db.query(Coupon).all()
    coupon_perf = [
        {
            "code": c.code,
            "total_used": int(c.total_used or 0),
            "total_discount_granted": round(float(c.total_discount_granted or 0.0), 2),
        }
        for c in coupons
    ]
    by_date: dict[str, dict] = defaultdict(lambda: {"date": "", "orders": 0, "revenue": 0.0})
    for o in orders:
        dk = _date_key(o.created_at)
        by_date[dk]["date"] = dk
        by_date[dk]["orders"] += 1
        if o.status != "CANCELLED":
            by_date[dk]["revenue"] = round(by_date[dk]["revenue"] + float(o.total_amount), 2)

    return {
        "days": days,
        "total_orders": total,
        "revenue": revenue,
        "average_order_value": aov,
        "cancellation_rate_pct": round((cancelled / total) * 100, 1) if total > 0 else 0.0,
        "new_customers": new_customers,
        "series": sorted(by_date.values(), key=lambda x: x["date"]),
        "coupon_performance": coupon_perf,
    }


@router.get("/reports")
def api_admin_reports(
    report_type: str = Query(default="orders", pattern="^(orders|restaurants|coupons)$"),
    _ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin")),
    db: Session = Depends(get_db),
):
    buf = io.StringIO()
    writer = csv.writer(buf)
    if report_type == "orders":
        writer.writerow(["order_id", "restaurant_id", "restaurant_name", "status", "total_amount", "coupon_code", "coupon_discount", "created_at"])
        for o in db.query(Order).order_by(Order.created_at.desc()).all():
            writer.writerow([o.id, o.restaurant_id, o.restaurant_name, o.status, o.total_amount, o.coupon_code or "", o.coupon_discount or 0, o.created_at.isoformat()])
    elif report_type == "restaurants":
        writer.writerow(["id", "name", "city", "cuisine", "rating", "is_open", "price_band"])
        for r in db.query(Restaurant).order_by(Restaurant.id.asc()).all():
            writer.writerow([r.id, r.name, r.city, r.cuisine, r.rating, r.is_open, r.price_band])
    else:
        writer.writerow(["code", "discount_type", "discount_value", "total_used", "total_discount_granted", "is_active"])
        for c in db.query(Coupon).all():
            writer.writerow([c.code, c.discount_type, c.discount_value, c.total_used, c.total_discount_granted, c.is_active])

    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="twiggy_{report_type}_report.csv"'},
    )


# ---------- Restaurants ----------

@router.get("/restaurants")
def api_admin_restaurants(
    q: str = Query(default=""),
    _ctx: tuple[User, str] = Depends(require_roles()),
    db: Session = Depends(get_db),
):
    query = db.query(Restaurant)
    if q.strip():
        like = f"%{q.strip()}%"
        query = query.filter((Restaurant.name.ilike(like)) | (Restaurant.city.ilike(like)) | (Restaurant.id.ilike(like)))
    rows = query.order_by(Restaurant.id.asc()).all()
    return {
        "restaurants": [
            {
                "id": r.id,
                "name": r.name,
                "city": r.city,
                "cuisine": r.cuisine,
                "description": r.description,
                "lat": r.lat,
                "lng": r.lng,
                "rating": r.rating,
                "open_hours": r.open_hours,
                "is_open": bool(r.is_open),
                "price_band": r.price_band,
                "restaurant_image_url": r.restaurant_image_url,
            }
            for r in rows
        ]
    }


@router.post("/restaurants", status_code=201)
def api_admin_create_restaurant(
    body: AdminRestaurantCreate,
    ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin", "restaurant_manager")),
    db: Session = Depends(get_db),
):
    admin, role = ctx
    rid = body.id.strip().upper()
    if db.query(Restaurant).filter(Restaurant.id == rid).first():
        raise HTTPException(status_code=409, detail=f"Restaurant ID '{rid}' already exists.")
    flagged, _ = detect_prompt_injection(body.description)
    r = Restaurant(
        id=rid,
        name=body.name.strip(),
        city=body.city.strip(),
        cuisine=body.cuisine.strip(),
        description=body.description.strip(),
        lat=body.lat,
        lng=body.lng,
        open_hours=body.open_hours,
        is_open=body.is_open,
        price_band=body.price_band,
        restaurant_image_url=body.restaurant_image_url,
        has_injection_flag=flagged,
    )
    db.add(r)
    log_audit(db, admin, role, "create_restaurant", "restaurant", rid, {"name": r.name, "city": r.city})
    db.commit()
    invalidate_catalog_cache()
    return {"id": r.id, "name": r.name, "is_open": r.is_open}


@router.put("/restaurants/{restaurant_id}")
def api_admin_update_restaurant(
    restaurant_id: str,
    body: AdminRestaurantUpdate,
    ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin", "restaurant_manager")),
    db: Session = Depends(get_db),
):
    admin, role = ctx
    rid = restaurant_id.strip().upper()
    r = db.query(Restaurant).filter(Restaurant.id == rid).first()
    if not r:
        raise HTTPException(status_code=404, detail="Restaurant not found.")
    updates = body.model_dump(exclude_none=True)
    for k, v in updates.items():
        setattr(r, k, v)
    if "description" in updates:
        flagged, _ = detect_prompt_injection(r.description)
        r.has_injection_flag = flagged
    log_audit(db, admin, role, "update_restaurant", "restaurant", rid, updates)
    db.commit()
    invalidate_catalog_cache()
    return {"id": r.id, "name": r.name, "is_open": r.is_open}


# ---------- Menu & Inventory ----------

@router.get("/inventory")
def api_admin_inventory(
    restaurant_id: Optional[str] = Query(default=None),
    low_stock_only: bool = Query(default=False),
    limit: int = Query(default=100, ge=1, le=500),
    _ctx: tuple[User, str] = Depends(require_roles()),
    db: Session = Depends(get_db),
):
    q = db.query(Dish)
    if restaurant_id:
        q = q.filter(Dish.restaurant_id == restaurant_id.strip().upper())
    if low_stock_only:
        q = q.filter(
            (Dish.is_available.is_(False))
            | ((Dish.stock_quantity.isnot(None)) & (Dish.stock_quantity <= Dish.low_stock_threshold))
        )
    rows = q.order_by(Dish.restaurant_id.asc(), Dish.id.asc()).limit(limit).all()
    return {
        "items": [
            {
                "id": d.id,
                "restaurant_id": d.restaurant_id,
                "name": d.name,
                "veg_type": d.veg_type,
                "allergens": list(d.allergens or []),
                "price": d.price,
                "is_available": bool(getattr(d, "is_available", True)),
                "stock_quantity": getattr(d, "stock_quantity", None),
                "low_stock_threshold": int(getattr(d, "low_stock_threshold", 5) or 5),
                "low_stock_alert": (
                    d.stock_quantity is not None and d.stock_quantity <= (d.low_stock_threshold or 5)
                ),
            }
            for d in rows
        ]
    }


@router.put("/inventory/{dish_id}")
def api_admin_update_inventory(
    dish_id: str,
    body: AdminInventoryUpdate,
    ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin", "restaurant_manager")),
    db: Session = Depends(get_db),
):
    admin, role = ctx
    d = db.query(Dish).filter(Dish.id == dish_id.strip().upper()).first()
    if not d:
        raise HTTPException(status_code=404, detail="Dish not found.")
    updates = body.model_dump(exclude_none=True)
    for k, v in updates.items():
        setattr(d, k, v)
    if d.stock_quantity is not None and d.stock_quantity == 0:
        d.is_available = False
    log_audit(db, admin, role, "update_inventory", "dish", d.id, updates)
    db.commit()
    invalidate_catalog_cache()
    return {"id": d.id, "is_available": bool(d.is_available), "stock_quantity": d.stock_quantity}


@router.post("/restaurants/{restaurant_id}/dishes", status_code=201)
def api_admin_create_dish(
    restaurant_id: str,
    body: AdminDishCreate,
    ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin", "restaurant_manager")),
    db: Session = Depends(get_db),
):
    admin, role = ctx
    rid = restaurant_id.strip().upper()
    if not db.query(Restaurant).filter(Restaurant.id == rid).first():
        raise HTTPException(status_code=404, detail="Restaurant not found.")
    did = (body.id or generate_id("D")).strip().upper()
    d = Dish(
        id=did,
        restaurant_id=rid,
        name=body.name.strip(),
        veg_type=body.veg_type,
        jain_friendly=body.jain_friendly,
        spice_level=body.spice_level,
        allergens=normalize_allergens(body.allergens),
        price=body.price,
        prep_minutes=body.prep_minutes,
        is_available=body.is_available,
        stock_quantity=body.stock_quantity,
        low_stock_threshold=body.low_stock_threshold,
    )
    db.add(d)
    log_audit(db, admin, role, "create_dish", "dish", did, {"restaurant_id": rid, "name": d.name, "price": d.price})
    db.commit()
    invalidate_catalog_cache()
    return {"id": d.id, "restaurant_id": rid, "name": d.name, "price": d.price}


@router.put("/dishes/{dish_id}")
def api_admin_update_dish(
    dish_id: str,
    body: AdminDishUpdate,
    ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin", "restaurant_manager")),
    db: Session = Depends(get_db),
):
    admin, role = ctx
    d = db.query(Dish).filter(Dish.id == dish_id.strip().upper()).first()
    if not d:
        raise HTTPException(status_code=404, detail="Dish not found.")
    updates = body.model_dump(exclude_none=True)
    if "allergens" in updates:
        updates["allergens"] = normalize_allergens(updates["allergens"])
    for k, v in updates.items():
        setattr(d, k, v)
    log_audit(db, admin, role, "update_dish", "dish", d.id, updates)
    db.commit()
    invalidate_catalog_cache()
    return {"id": d.id, "name": d.name, "price": d.price, "is_available": bool(d.is_available)}


@router.delete("/dishes/{dish_id}")
def api_admin_deactivate_dish(
    dish_id: str,
    ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin", "restaurant_manager")),
    db: Session = Depends(get_db),
):
    admin, role = ctx
    d = db.query(Dish).filter(Dish.id == dish_id.strip().upper()).first()
    if not d:
        raise HTTPException(status_code=404, detail="Dish not found.")
    d.is_available = False
    log_audit(db, admin, role, "deactivate_dish", "dish", d.id, {"name": d.name})
    db.commit()
    invalidate_catalog_cache()
    return {"deactivated": True, "id": d.id}


# ---------- Orders ----------

@router.get("/orders")
def api_admin_orders(
    status: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    _ctx: tuple[User, str] = Depends(require_roles()),
    db: Session = Depends(get_db),
):
    query = db.query(Order)
    if status:
        query = query.filter(Order.status == status.strip().upper())
    if q and q.strip():
        like = f"%{q.strip()}%"
        query = query.filter((Order.id.ilike(like)) | (Order.restaurant_name.ilike(like)))
    rows = query.order_by(Order.created_at.desc()).limit(limit).all()
    payments = {
        p.order_id: p.status
        for p in db.query(Payment).filter(Payment.order_id.in_([o.id for o in rows])).all()
        if p.order_id
    } if rows else {}
    return {
        "orders": [
            {
                "order_id": o.id,
                "user_id": o.user_id,
                "restaurant_id": o.restaurant_id,
                "restaurant_name": o.restaurant_name,
                "status": o.status,
                "payment_status": payments.get(o.id, "UNRECORDED"),
                "total": round(float(o.total_amount), 2),
                "coupon_code": o.coupon_code,
                "created_at": o.created_at.isoformat(),
                "item_count": len(o.items),
            }
            for o in rows
        ]
    }


@router.put("/orders/{order_id}/status")
def api_admin_update_order_status(
    order_id: str,
    body: AdminOrderStatusUpdate,
    ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin", "restaurant_manager")),
    db: Session = Depends(get_db),
):
    admin, role = ctx
    target = body.status.strip().upper()
    valid_targets = set(ORDER_SEQUENCE) | {"CANCELLED"}
    if target not in valid_targets:
        raise HTTPException(status_code=400, detail=f"Invalid order status '{target}'.")

    order = db.query(Order).filter(Order.id == order_id.strip().upper()).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found.")
    if order.status in ("DELIVERED", "CANCELLED"):
        raise HTTPException(status_code=400, detail=f"Cannot transition terminal order in status '{order.status}'.")

    prev_status = order.status
    now = utcnow()
    order.status = target
    order.updated_at = now
    db.add(
        OrderStatusHistory(
            id=generate_id("OSH"),
            order_id=order.id,
            status=target,
            note=body.note or f"Updated by {role}",
            timestamp=now,
        )
    )
    log_audit(db, admin, role, "update_order_status", "order", order.id, {"from": prev_status, "to": target})
    if target == "CANCELLED":
        handle_order_cancel_loyalty(db, order)
    db.commit()
    db.refresh(order)

    if target == "DELIVERED":
        try:
            award_loyalty_points_for_delivered_order(db, order)
        except Exception:
            pass
    try:
        notify_order_status(db, order.user_id, order.id, order.restaurant_name, target)
    except Exception:
        pass

    return {"order_id": order.id, "previous_status": prev_status, "status": order.status}


# ---------- Customers ----------

@router.get("/customers")
def api_admin_customers(
    q: Optional[str] = Query(default=None),
    _ctx: tuple[User, str] = Depends(require_roles()),
    db: Session = Depends(get_db),
):
    query = db.query(User).filter(User.is_eval.is_(False))
    if q and q.strip():
        like = f"%{q.strip()}%"
        query = query.filter((User.email.ilike(like)) | (User.id.ilike(like)))
    users = query.order_by(User.created_at.desc()).limit(200).all()

    order_stats = {
        uid: (int(cnt), round(float(spent or 0), 2))
        for uid, cnt, spent in db.query(Order.user_id, func.count(Order.id), func.sum(Order.total_amount))
        .filter(Order.status != "CANCELLED")
        .group_by(Order.user_id)
        .all()
    }
    return {
        "customers": [
            {
                "user_id": u.id,
                "name": u.profile.full_name if u.profile else "Customer",
                "city": u.profile.city if u.profile else "",
                "role": resolve_user_role(u),
                "is_suspended": bool(getattr(u, "is_suspended", False)),
                "orders_count": order_stats.get(u.id, (0, 0.0))[0],
                "total_spent": order_stats.get(u.id, (0, 0.0))[1],
                "created_at": u.created_at.isoformat(),
            }
            for u in users
        ]
    }


@router.put("/customers/{user_id}/status")
def api_admin_customer_status(
    user_id: str,
    body: AdminCustomerStatusUpdate,
    ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin")),
    db: Session = Depends(get_db),
):
    admin, role = ctx
    u = db.query(User).filter(User.id == user_id).first()
    if not u:
        raise HTTPException(status_code=404, detail="Customer not found.")
    u.is_suspended = body.is_suspended
    log_audit(db, admin, role, "update_customer_status", "user", u.id, {"is_suspended": body.is_suspended})
    db.commit()
    return {"user_id": u.id, "is_suspended": bool(u.is_suspended)}


# ---------- Payments ----------

@router.get("/payments")
def api_admin_payments(
    _ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin")),
    db: Session = Depends(get_db),
):
    rows = db.query(Payment).order_by(Payment.created_at.desc()).limit(200).all()
    return {
        "payments": [
            {
                "payment_id": p.id,
                "order_id": p.order_id,
                "payment_method": p.payment_method,
                "gateway": p.gateway,
                "amount": round(float(p.amount), 2),
                "currency": p.currency,
                "status": p.status,
                "signature_verified": bool(p.signature_verified),
                "created_at": p.created_at.isoformat(),
            }
            for p in rows
        ]
    }


# ---------- Reviews Moderation ----------

@router.get("/reviews")
def api_admin_reviews(
    rating: Optional[int] = Query(default=None, ge=1, le=5),
    _ctx: tuple[User, str] = Depends(require_roles()),
    db: Session = Depends(get_db),
):
    q = db.query(RestaurantReview)
    if rating:
        q = q.filter(RestaurantReview.rating == rating)
    rows = q.order_by(RestaurantReview.created_at.desc()).limit(200).all()
    return {
        "reviews": [
            {
                "review_id": r.id,
                "restaurant_id": r.restaurant_id,
                "order_id": r.order_id,
                "rating": r.rating,
                "review_text": r.review_text,
                "is_verified_order": bool(r.is_verified_order),
                "is_hidden": bool(getattr(r, "is_hidden", False)),
                "moderation_note": getattr(r, "moderation_note", None),
                "created_at": r.created_at.isoformat(),
            }
            for r in rows
        ]
    }


@router.put("/reviews/{review_id}/moderate")
def api_admin_moderate_review(
    review_id: str,
    body: AdminReviewModerate,
    ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin", "support_staff")),
    db: Session = Depends(get_db),
):
    admin, role = ctx
    r = db.query(RestaurantReview).filter(RestaurantReview.id == review_id).first()
    if not r:
        raise HTTPException(status_code=404, detail="Review not found.")
    r.is_hidden = body.is_hidden
    r.moderation_note = body.moderation_note[:280]
    log_audit(db, admin, role, "moderate_review", "review", r.id, {"is_hidden": body.is_hidden, "note": r.moderation_note})
    db.commit()
    return {"review_id": r.id, "is_hidden": bool(r.is_hidden), "moderation_note": r.moderation_note}


# ---------- Audit Logs ----------

@router.get("/audit-logs")
def api_admin_audit_logs(
    limit: int = Query(default=100, ge=1, le=500),
    _ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin")),
    db: Session = Depends(get_db),
):
    rows = db.query(AuditLog).order_by(AuditLog.created_at.desc()).limit(limit).all()
    return {
        "logs": [
            {
                "id": a.id,
                "admin_id": a.admin_id,
                "admin_role": a.admin_role,
                "action": a.action,
                "entity_type": a.entity_type,
                "entity_id": a.entity_id,
                "details": a.details,
                "created_at": a.created_at.isoformat(),
            }
            for a in rows
        ]
    }
