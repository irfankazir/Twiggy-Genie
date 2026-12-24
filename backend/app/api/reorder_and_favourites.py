"""Module 8: Smart Reorder, Order History & Persistent Favourites API.

Guarantees:
- Strict per-user isolation on all history, reorder, and favourites endpoints.
- Reorder revalidates restaurant availability, dish stock/availability, current prices,
  AND Module 2 dietary/allergen safety before adding anything to the cart.
- Never silently substitutes unavailable dishes or silently changes prices.
- Order Again suggestions come strictly from real persisted order history.
"""
from __future__ import annotations

from collections import defaultdict
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.api.deps import get_current_user
from backend.app.core.images import get_dish_image_meta, get_restaurant_image_meta
from backend.app.core.safety import validate_dish_for_user
from backend.app.core.security import generate_id, utcnow
from backend.app.database.session import get_db
from backend.app.models.models import (
    CartItem,
    Dish,
    FavouriteDish,
    FavouriteRestaurant,
    Order,
    Payment,
    ReorderActivity,
    Restaurant,
    RestaurantReview,
    User,
    UserProfile,
)
from backend.app.services.commerce import (
    get_or_create_cart,
    invalidate_user_confirmations,
    serialize_cart,
)
from backend.app.services.order_service import serialize_order

router = APIRouter(tags=["Smart Reorder & Favourites"])

ACTIVE_STATUSES = {"PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"}


class ReorderRequest(BaseModel):
    dry_run: bool = False
    replace_cart: bool = True


# ---------- Order History ----------

@router.get("/api/orders/history")
def api_order_history(
    status: str = Query(default="all", pattern="^(all|active|completed|cancelled)$"),
    q: str = Query(default=""),
    limit: int = Query(default=50, ge=1, le=100),
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    query = db.query(Order).filter(Order.user_id == profile.user_id)
    if status == "active":
        query = query.filter(Order.status.in_(ACTIVE_STATUSES))
    elif status == "completed":
        query = query.filter(Order.status == "DELIVERED")
    elif status == "cancelled":
        query = query.filter(Order.status == "CANCELLED")
    if q.strip():
        like = f"%{q.strip()}%"
        query = query.filter((Order.id.ilike(like)) | (Order.restaurant_name.ilike(like)))

    orders = query.order_by(Order.created_at.desc()).limit(limit).all()
    if not orders:
        return {"orders": [], "total": 0}

    oids = [o.id for o in orders]
    rids = list({o.restaurant_id for o in orders})

    payments = {
        p.order_id: (p.status, p.payment_method)
        for p in db.query(Payment).filter(Payment.order_id.in_(oids)).all()
        if p.order_id
    }
    reviews = {
        r.order_id: int(r.rating)
        for r in db.query(RestaurantReview).filter(
            RestaurantReview.user_id == profile.user_id,
            RestaurantReview.order_id.in_(oids),
        ).all()
        if r.order_id
    }
    restaurants = {
        r.id: r for r in db.query(Restaurant).filter(Restaurant.id.in_(rids)).all()
    }

    payload = []
    for o in orders:
        base = serialize_order(o)
        rest = restaurants.get(o.restaurant_id)
        img_meta = get_restaurant_image_meta(o.restaurant_id)
        base["restaurant_image_url"] = (
            img_meta["restaurant_image_url"]
            or (rest.restaurant_image_url if rest else None)
        )
        base["restaurant_is_open"] = bool(rest.is_open) if rest else False
        pay_status, pay_method = payments.get(o.id, ("UNRECORDED", None))
        base["payment_status"] = pay_status
        base["payment_method"] = pay_method
        base["review_rating"] = reviews.get(o.id)
        base["can_reorder"] = bool(o.items)
        payload.append(base)

    return {"orders": payload, "total": len(payload)}


# ---------- Smart Reorder ----------

@router.post("/api/orders/{order_id}/reorder")
def api_reorder(
    order_id: str,
    body: ReorderRequest = ReorderRequest(),
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Revalidate restaurant, inventory, prices, and Module 2 safety before reordering."""
    _user, profile = auth
    order = (
        db.query(Order)
        .filter(Order.id == order_id.strip().upper(), Order.user_id == profile.user_id)
        .first()
    )
    if not order:
        raise HTTPException(status_code=404, detail="Order not found.")

    rest = db.query(Restaurant).filter(Restaurant.id == order.restaurant_id).first()
    if not rest:
        return {
            "order_id": order.id,
            "restaurant_id": order.restaurant_id,
            "restaurant_name": order.restaurant_name,
            "restaurant_open": False,
            "eligible_items": [],
            "blocked_items": [{"reason": "Restaurant is no longer available on Twiggy Genie."}],
            "price_changed": False,
            "added_to_cart": False,
            "alternatives": [],
        }

    eligible_items = []
    blocked_items = []
    price_changed = False
    needed_alternatives = False

    for oi in order.items:
        dish = db.query(Dish).filter(Dish.id == oi.dish_id).first()
        if not dish:
            blocked_items.append({
                "dish_id": oi.dish_id,
                "dish_name": oi.dish_name,
                "quantity": oi.quantity,
                "reason": "Dish is no longer on the menu.",
            })
            needed_alternatives = True
            continue
        if not getattr(dish, "is_available", True) or (
            getattr(dish, "stock_quantity", None) is not None and dish.stock_quantity <= 0
        ):
            blocked_items.append({
                "dish_id": dish.id,
                "dish_name": dish.name,
                "quantity": oi.quantity,
                "reason": "Dish is currently out of stock or unavailable.",
            })
            needed_alternatives = True
            continue

        # Module 2 strict dietary & allergen safety revalidation
        safety = validate_dish_for_user(
            profile.diet,
            profile.allergens,
            dish.veg_type,
            dish.jain_friendly,
            dish.allergens,
            other_allergens=getattr(profile, "other_allergens", None),
        )
        if not safety["safe"]:
            reason = safety.get("diet_message") if not safety.get("diet_ok") else safety.get("allergen_message")
            blocked_items.append({
                "dish_id": dish.id,
                "dish_name": dish.name,
                "quantity": oi.quantity,
                "safety_status": safety.get("safety_status", "UNSAFE"),
                "reason": reason or "Item violates your current dietary/allergen profile.",
            })
            needed_alternatives = True
            continue

        old_p = round(float(oi.unit_price), 2)
        cur_p = round(float(dish.price), 2)
        changed = abs(cur_p - old_p) > 0.01
        if changed:
            price_changed = True
        eligible_items.append({
            "dish_id": dish.id,
            "dish_name": dish.name,
            "quantity": int(oi.quantity),
            "original_price": old_p,
            "current_price": cur_p,
            "price_changed": changed,
            "dish_image_url": get_dish_image_meta(dish.name, dish.veg_type)["dish_image_url"],
        })

    # Suggest safe available alternatives from the same restaurant if anything was blocked
    alternatives = []
    if needed_alternatives and rest.is_open:
        blocked_ids = {b["dish_id"] for b in blocked_items if b.get("dish_id")}
        eligible_ids = {e["dish_id"] for e in eligible_items}
        cands = (
            db.query(Dish)
            .filter(Dish.restaurant_id == rest.id, Dish.is_available.is_(True))
            .order_by(Dish.rating.desc())
            .all()
        )
        for c in cands:
            if c.id in blocked_ids or c.id in eligible_ids:
                continue
            sv = validate_dish_for_user(
                profile.diet,
                profile.allergens,
                c.veg_type,
                c.jain_friendly,
                c.allergens,
                other_allergens=getattr(profile, "other_allergens", None),
            )
            if sv["safe"]:
                alternatives.append({
                    "dish_id": c.id,
                    "dish_name": c.name,
                    "price": round(float(c.price), 2),
                    "veg_type": c.veg_type,
                    "dish_image_url": get_dish_image_meta(c.name, c.veg_type)["dish_image_url"],
                })
            if len(alternatives) >= 3:
                break

    if body.dry_run or not rest.is_open or not eligible_items:
        return {
            "order_id": order.id,
            "restaurant_id": rest.id,
            "restaurant_name": rest.name,
            "restaurant_open": bool(rest.is_open),
            "eligible_items": eligible_items,
            "blocked_items": blocked_items,
            "price_changed": price_changed,
            "added_to_cart": False,
            "alternatives": alternatives,
        }

    cart = get_or_create_cart(db, profile.user_id)
    if body.replace_cart or cart.restaurant_id != rest.id:
        db.query(CartItem).filter(CartItem.cart_id == cart.id).delete()
        cart.restaurant_id = rest.id
        cart.applied_coupon_code = None
        cart.applied_loyalty_points = 0

    for item in eligible_items:
        existing = (
            db.query(CartItem)
            .filter(CartItem.cart_id == cart.id, CartItem.dish_id == item["dish_id"])
            .first()
        )
        if existing:
            existing.quantity = int(existing.quantity) + int(item["quantity"])
            existing.unit_price = item["current_price"]
        else:
            db.add(
                CartItem(
                    id=generate_id("CI"),
                    cart_id=cart.id,
                    dish_id=item["dish_id"],
                    quantity=int(item["quantity"]),
                    unit_price=item["current_price"],
                )
            )
    cart.updated_at = utcnow()
    invalidate_user_confirmations(db, profile.user_id)
    db.add(
        ReorderActivity(
            id=generate_id("ROA"),
            user_id=profile.user_id,
            original_order_id=order.id,
            new_cart_id=cart.id,
        )
    )
    db.commit()
    db.refresh(cart)

    return {
        "order_id": order.id,
        "restaurant_id": rest.id,
        "restaurant_name": rest.name,
        "restaurant_open": True,
        "eligible_items": eligible_items,
        "blocked_items": blocked_items,
        "price_changed": price_changed,
        "added_to_cart": True,
        "alternatives": alternatives,
        "cart": serialize_cart(db, profile, cart),
    }


# ---------- Order Again Suggestions ----------

@router.get("/api/recommendations/order-again")
def api_order_again(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Real order-history-backed reorder suggestions (never fabricated)."""
    _user, profile = auth
    orders = (
        db.query(Order)
        .filter(Order.user_id == profile.user_id, Order.status != "CANCELLED")
        .order_by(Order.created_at.desc())
        .all()
    )
    if not orders:
        return {
            "has_history": False,
            "frequently_ordered_dishes": [],
            "favourite_restaurants": [],
            "recent_orders": [],
        }

    dish_counts: dict[str, dict] = defaultdict(lambda: {"count": 0, "last_ordered_at": None, "dish_name": "", "restaurant_id": "", "restaurant_name": ""})
    rest_counts: dict[str, dict] = defaultdict(lambda: {"count": 0, "last_ordered_at": None, "restaurant_name": ""})

    for o in orders:
        iso = o.created_at.isoformat()
        rc = rest_counts[o.restaurant_id]
        rc["count"] += 1
        rc["restaurant_name"] = o.restaurant_name
        if not rc["last_ordered_at"] or iso > rc["last_ordered_at"]:
            rc["last_ordered_at"] = iso
        for oi in o.items:
            dc = dish_counts[oi.dish_id]
            dc["count"] += int(oi.quantity)
            dc["dish_name"] = oi.dish_name
            dc["restaurant_id"] = o.restaurant_id
            dc["restaurant_name"] = o.restaurant_name
            if not dc["last_ordered_at"] or iso > dc["last_ordered_at"]:
                dc["last_ordered_at"] = iso

    top_dish_ids = [
        did for did, _ in sorted(dish_counts.items(), key=lambda kv: (-kv[1]["count"], kv[1]["last_ordered_at"] or ""))[:8]
    ]
    dish_rows = {d.id: d for d in db.query(Dish).filter(Dish.id.in_(top_dish_ids)).all()} if top_dish_ids else {}

    freq_dishes = []
    for did in top_dish_ids:
        meta = dish_counts[did]
        d = dish_rows.get(did)
        if not d:
            continue
        safety = validate_dish_for_user(
            profile.diet, profile.allergens, d.veg_type, d.jain_friendly, d.allergens,
            other_allergens=getattr(profile, "other_allergens", None),
        )
        freq_dishes.append({
            "dish_id": did,
            "dish_name": d.name,
            "restaurant_id": d.restaurant_id,
            "restaurant_name": meta["restaurant_name"],
            "current_price": round(float(d.price), 2),
            "times_ordered": meta["count"],
            "last_ordered_at": meta["last_ordered_at"],
            "is_safe": safety["safe"],
            "is_available": bool(getattr(d, "is_available", True)),
            "dish_image_url": get_dish_image_meta(d.name, d.veg_type)["dish_image_url"],
        })

    top_rids = [rid for rid, _ in sorted(rest_counts.items(), key=lambda kv: -kv[1]["count"])[:5]]
    rest_rows = {r.id: r for r in db.query(Restaurant).filter(Restaurant.id.in_(top_rids)).all()} if top_rids else {}
    fav_rests = [
        {
            "restaurant_id": rid,
            "restaurant_name": rest_counts[rid]["restaurant_name"],
            "times_ordered": rest_counts[rid]["count"],
            "last_ordered_at": rest_counts[rid]["last_ordered_at"],
            "is_open": bool(rest_rows[rid].is_open) if rid in rest_rows else False,
            "restaurant_image_url": get_restaurant_image_meta(rid)["restaurant_image_url"]
            or (rest_rows[rid].restaurant_image_url if rid in rest_rows else None),
        }
        for rid in top_rids
    ]

    return {
        "has_history": True,
        "frequently_ordered_dishes": freq_dishes,
        "favourite_restaurants": fav_rests,
        "recent_orders": [serialize_order(o) for o in orders[:5]],
    }


# ---------- Persistent Favourites ----------

@router.get("/api/favourites/restaurants")
def api_list_fav_restaurants(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    favs = db.query(FavouriteRestaurant).filter(FavouriteRestaurant.user_id == profile.user_id).order_by(FavouriteRestaurant.created_at.desc()).all()
    rids = [f.restaurant_id for f in favs]
    rests = {r.id: r for r in db.query(Restaurant).filter(Restaurant.id.in_(rids)).all()} if rids else {}
    return {
        "restaurants": [
            {
                "restaurant_id": f.restaurant_id,
                "name": rests[f.restaurant_id].name,
                "city": rests[f.restaurant_id].city,
                "cuisine": rests[f.restaurant_id].cuisine,
                "rating": rests[f.restaurant_id].rating,
                "is_open": bool(rests[f.restaurant_id].is_open),
                "restaurant_image_url": get_restaurant_image_meta(f.restaurant_id)["restaurant_image_url"]
                or rests[f.restaurant_id].restaurant_image_url,
            }
            for f in favs
            if f.restaurant_id in rests
        ]
    }


@router.post("/api/favourites/restaurants/{restaurant_id}", status_code=201)
def api_add_fav_restaurant(
    restaurant_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    rid = restaurant_id.strip().upper()
    if not db.query(Restaurant).filter(Restaurant.id == rid).first():
        raise HTTPException(status_code=404, detail="Restaurant not found.")
    existing = db.query(FavouriteRestaurant).filter(
        FavouriteRestaurant.user_id == profile.user_id,
        FavouriteRestaurant.restaurant_id == rid,
    ).first()
    if not existing:
        db.add(FavouriteRestaurant(id=generate_id("FR"), user_id=profile.user_id, restaurant_id=rid))
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
    return {"saved": True, "restaurant_id": rid}


@router.delete("/api/favourites/restaurants/{restaurant_id}")
def api_remove_fav_restaurant(
    restaurant_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    rid = restaurant_id.strip().upper()
    db.query(FavouriteRestaurant).filter(
        FavouriteRestaurant.user_id == profile.user_id,
        FavouriteRestaurant.restaurant_id == rid,
    ).delete(synchronize_session=False)
    db.commit()
    return {"removed": True, "restaurant_id": rid}


@router.get("/api/favourites/dishes")
def api_list_fav_dishes(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    favs = db.query(FavouriteDish).filter(FavouriteDish.user_id == profile.user_id).order_by(FavouriteDish.created_at.desc()).all()
    dids = [f.dish_id for f in favs]
    dishes = {d.id: d for d in db.query(Dish).filter(Dish.id.in_(dids)).all()} if dids else {}
    return {
        "dishes": [
            {
                "dish_id": f.dish_id,
                "restaurant_id": dishes[f.dish_id].restaurant_id,
                "name": dishes[f.dish_id].name,
                "price": round(float(dishes[f.dish_id].price), 2),
                "veg_type": dishes[f.dish_id].veg_type,
                "dish_image_url": get_dish_image_meta(dishes[f.dish_id].name, dishes[f.dish_id].veg_type)["dish_image_url"],
            }
            for f in favs
            if f.dish_id in dishes
        ]
    }


@router.post("/api/favourites/dishes/{dish_id}", status_code=201)
def api_add_fav_dish(
    dish_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    did = dish_id.strip().upper()
    if not db.query(Dish).filter(Dish.id == did).first():
        raise HTTPException(status_code=404, detail="Dish not found.")
    existing = db.query(FavouriteDish).filter(
        FavouriteDish.user_id == profile.user_id,
        FavouriteDish.dish_id == did,
    ).first()
    if not existing:
        db.add(FavouriteDish(id=generate_id("FD"), user_id=profile.user_id, dish_id=did))
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
    return {"saved": True, "dish_id": did}


@router.delete("/api/favourites/dishes/{dish_id}")
def api_remove_fav_dish(
    dish_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    did = dish_id.strip().upper()
    db.query(FavouriteDish).filter(
        FavouriteDish.user_id == profile.user_id,
        FavouriteDish.dish_id == did,
    ).delete(synchronize_session=False)
    db.commit()
    return {"removed": True, "dish_id": did}
