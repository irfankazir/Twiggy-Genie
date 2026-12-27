"""Core commerce logic: cached catalog discovery, strict safety filtering, verified images, and cart management."""
from __future__ import annotations

from typing import List, Optional

from sqlalchemy.orm import Session, joinedload

from backend.app.core.config import get_settings
from backend.app.core.eta import calculate_delivery_eta, calculate_travel_minutes
from backend.app.core.images import get_dish_image_meta, get_restaurant_image_meta
from backend.app.core.safety import (
    normalize_allergens,
    normalize_diet,
    sanitize_untrusted_text,
    validate_dish_for_user,
)
from backend.app.core.security import generate_id, utcnow
from backend.app.models.models import (
    Cart,
    CartItem,
    Dish,
    OrderConfirmation,
    Restaurant,
    UserProfile,
)
from backend.app.services.catalog_cache import (
    get_all_restaurants_cached,
    get_dishes_for_restaurants_cached,
    get_restaurant_cached,
)


class CommerceError(Exception):
    """Domain error mapped to HTTP status codes and clean MCP error payloads."""

    def __init__(self, message: str, code: str = "commerce_error", status_code: int = 400, details: dict | None = None):
        super().__init__(message)
        self.message = message
        self.code = code
        self.status_code = status_code
        self.details = details or {}


def _serialize_restaurant(
    r: dict,
    profile: UserProfile,
    avg_prep: int = 18,
    matching_dishes: Optional[List[dict]] = None,
    eta_override: Optional[int] = None,
    review_stats: Optional[dict] = None,
) -> dict:
    sanitized = sanitize_untrusted_text(r["description"])
    road_km, travel_min = calculate_travel_minutes(profile.lat, profile.lng, r["lat"], r["lng"])
    eta = eta_override if eta_override is not None else (avg_prep + travel_min)
    top_dishes = (
        sorted(matching_dishes, key=lambda d: (-d["rating"], d["price"]))[:3]
        if matching_dishes
        else []
    )
    img_meta = get_restaurant_image_meta(r["id"])
    # Respect explicit DB column `restaurant_image_url` when populated (never falls back to dishes)
    if not img_meta["restaurant_image_url"] and r.get("restaurant_image_url"):
        img_meta = {"restaurant_image_url": r["restaurant_image_url"], "image_match_type": "exact"}

    payload = {
        "id": r["id"],
        "name": r["name"],
        "city": r["city"],
        "cuisine": r["cuisine"],
        "description": sanitized["text"],
        "description_flagged": sanitized["flagged"] or bool(r.get("has_injection_flag")),
        "safety_notice": sanitized["warning"],
        "lat": r["lat"],
        "lng": r["lng"],
        "rating": round(float(r["rating"]), 1),
        "review_count": int((review_stats or {}).get("review_count", 0)),
        "customer_rating": (review_stats or {}).get("customer_rating"),
        "open_hours": r["open_hours"],
        "is_open": bool(r["is_open"]),
        "price_band": int(r["price_band"]),
        "distance_km": road_km,
        "travel_minutes": travel_min,
        "eta_minutes": eta,
        "matching_dish_count": len(matching_dishes) if matching_dishes is not None else None,
        "min_safe_dish_price": (
            round(min(d["price"] for d in matching_dishes), 2) if matching_dishes else None
        ),
        "sample_dishes": [],
        **img_meta,
    }
    if top_dishes:
        payload["sample_dishes"] = [_serialize_dish(d, r, profile) for d in top_dishes]
    return payload


def _serialize_dish(d: dict, r: dict, profile: UserProfile) -> dict:
    eta_info = calculate_delivery_eta(d["prep_minutes"], profile.lat, profile.lng, r["lat"], r["lng"])
    validation = validate_dish_for_user(
        profile.diet,
        profile.allergens,
        d["veg_type"],
        d["jain_friendly"],
        d["allergens"],
    )
    notes = []
    if not validation["diet_ok"]:
        notes.append(validation["diet_message"])
    if not validation["allergen_ok"]:
        notes.append(validation["allergen_message"])
    img_meta = get_dish_image_meta(d["name"], d["veg_type"])
    return {
        "id": d["id"],
        "restaurant_id": d["restaurant_id"],
        "restaurant_name": r["name"],
        "name": d["name"],
        "veg_type": d["veg_type"],
        "jain_friendly": bool(d["jain_friendly"]),
        "spice_level": int(d["spice_level"]),
        "allergens": list(d["allergens"]) if d["allergens"] is not None else [],
        "price": round(float(d["price"]), 2),
        "prep_minutes": int(d["prep_minutes"]),
        "rating": round(float(d["rating"]), 1),
        "eta_minutes": eta_info["eta_minutes"],
        "diet_compatible": validation["diet_ok"],
        "allergen_safe": validation["allergen_ok"],
        "safety_note": " ".join(notes) if notes else "Safe for your profile",
        **img_meta,
    }


def search_restaurants(
    db: Session,
    profile: UserProfile,
    city: Optional[str] = None,
    cuisine: Optional[str] = None,
    diet: Optional[str] = None,
    max_price: Optional[float] = None,
    min_rating: Optional[float] = None,
    max_eta_minutes: Optional[int] = None,
    query: Optional[str] = None,
    min_spice: Optional[int] = None,
    max_spice: Optional[int] = None,
    include_closed: bool = True,
    limit: int = 20,
    offset: int = 0,
) -> List[dict]:
    """Search restaurants using TTL catalog cache while enforcing live user safety rules."""
    effective_city = (city or profile.city or "").strip().lower()
    cuisine_l = cuisine.strip().lower() if cuisine and cuisine.strip() else None
    effective_diet = normalize_diet(profile.diet)
    if diet:
        requested_diet = normalize_diet(diet)
        strictness = {"jain": 3, "veg": 2, "eggetarian": 1, "nonveg": 0}
        if strictness.get(requested_diet, 0) > strictness.get(effective_diet, 0):
            effective_diet = requested_diet

    all_restaurants = get_all_restaurants_cached(db)
    restaurants = [
        r for r in all_restaurants
        if (not effective_city or r["city"].lower() == effective_city)
        and (not cuisine_l or cuisine_l in r["cuisine"].lower())
        and (min_rating is None or r["rating"] >= float(min_rating))
        and (include_closed or r["is_open"])
    ]
    if not restaurants:
        return []

    rest_ids = [r["id"] for r in restaurants]
    dishes_by_rest = get_dishes_for_restaurants_cached(db, rest_ids)

    needle = query.strip().lower() if query and query.strip() else None
    if needle:
        needle = needle.replace("biriyani", "biryani")

    dish_only = bool(needle and needle.startswith("dish:"))
    if dish_only:
        needle = needle[5:].strip()
    has_dish_filter = any(x is not None for x in (max_price, max_eta_minutes, min_spice, max_spice))
    must_have_safe_dish = has_dish_filter or effective_diet in ("veg", "jain", "eggetarian") or bool(profile.allergens)

    results = []
    for r in restaurants:
        rest_matches_query = True if not needle else (
            needle in r["name"].lower() or needle in r["cuisine"].lower() or needle in r["id"].lower()
        )
        _road_km, travel_min = calculate_travel_minutes(profile.lat, profile.lng, r["lat"], r["lng"])

        safe_dishes: List[dict] = []
        for d in dishes_by_rest.get(r["id"], []):
            if max_price is not None and d["price"] > float(max_price):
                continue
            if min_spice is not None and d["spice_level"] < int(min_spice):
                continue
            if max_spice is not None and d["spice_level"] > int(max_spice):
                continue
            if max_eta_minutes is not None and (d["prep_minutes"] + travel_min) > int(max_eta_minutes):
                continue
            dish_name = d["name"].lower().replace("biriyani", "biryani")
            if needle and (dish_only or not rest_matches_query) and needle not in dish_name:
                continue
            val = validate_dish_for_user(
                effective_diet,
                profile.allergens,
                d["veg_type"],
                d["jain_friendly"],
                d["allergens"],
            )
            if not val["safe"]:
                continue
            safe_dishes.append(d)

        if needle and (dish_only or not rest_matches_query) and not safe_dishes:
            continue
        if must_have_safe_dish and not safe_dishes:
            continue

        avg_prep = (
            int(round(sum(d["prep_minutes"] for d in safe_dishes) / len(safe_dishes)))
            if safe_dishes
            else 18
        )
        best_eta = (
            min(d["prep_minutes"] + travel_min for d in safe_dishes)
            if safe_dishes
            else (avg_prep + travel_min)
        )
        results.append(
            _serialize_restaurant(
                r,
                profile,
                avg_prep=avg_prep,
                matching_dishes=safe_dishes,
                eta_override=best_eta if safe_dishes else None,
            )
        )

    results.sort(key=lambda x: (not x["is_open"], -x["rating"], x["eta_minutes"] or 999))
    start = max(0, int(offset))
    end = start + max(1, min(int(limit), 120))
    page = results[start:end]
    # Attach real customer review aggregates in a single bulk query (zero N+1)
    if page:
        from backend.app.services.review_service import get_rating_summaries_bulk
        stats_map = get_rating_summaries_bulk(db, [p["id"] for p in page])
        for p in page:
            st = stats_map.get(p["id"])
            if st:
                p["review_count"] = st["review_count"]
                p["customer_rating"] = st["customer_rating"]
    return page


def get_restaurant_detail(db: Session, profile: UserProfile, restaurant_id: str) -> dict:
    r = get_restaurant_cached(db, restaurant_id)
    if not r:
        raise CommerceError(f"Restaurant '{restaurant_id}' not found.", code="not_found", status_code=404)
    dishes = get_dishes_for_restaurants_cached(db, [r["id"]]).get(r["id"], [])
    safe_dishes = [
        d for d in dishes
        if validate_dish_for_user(profile.diet, profile.allergens, d["veg_type"], d["jain_friendly"], d["allergens"])["safe"]
    ]
    avg_prep = int(round(sum(d["prep_minutes"] for d in dishes) / len(dishes))) if dishes else 18
    from backend.app.services.review_service import get_rating_summaries_bulk
    st = get_rating_summaries_bulk(db, [r["id"]]).get(r["id"])
    return _serialize_restaurant(r, profile, avg_prep=avg_prep, matching_dishes=safe_dishes, review_stats=st)


def get_menu(
    db: Session,
    profile: UserProfile,
    restaurant_id: str,
    veg_type: Optional[str] = None,
    jain_only: bool = False,
    min_spice: Optional[int] = None,
    max_spice: Optional[int] = None,
    max_price: Optional[float] = None,
    exclude_allergens: Optional[List[str]] = None,
    include_unsafe: bool = False,
) -> dict:
    """Return restaurant info and menu dishes from cache, filtered freshly by live safety rules."""
    r = get_restaurant_cached(db, restaurant_id)
    if not r:
        raise CommerceError(f"Restaurant '{restaurant_id}' not found.", code="not_found", status_code=404)

    dishes = get_dishes_for_restaurants_cached(db, [r["id"]]).get(r["id"], [])
    combined_allergens = normalize_allergens(list(profile.allergens or []) + list(exclude_allergens or []))

    out_dishes = []
    safe_raw_dishes = []
    filtered_out = 0
    for d in dishes:
        val = validate_dish_for_user(
            profile.diet,
            combined_allergens,
            d["veg_type"],
            d["jain_friendly"],
            d["allergens"],
        )
        if not val["safe"]:
            if not include_unsafe:
                filtered_out += 1
                continue
        if veg_type and d["veg_type"].lower() != veg_type.strip().lower():
            continue
        if jain_only and not d["jain_friendly"]:
            continue
        if min_spice is not None and d["spice_level"] < int(min_spice):
            continue
        if max_spice is not None and d["spice_level"] > int(max_spice):
            continue
        if max_price is not None and d["price"] > float(max_price):
            continue
        safe_raw_dishes.append(d)
        out_dishes.append(_serialize_dish(d, r, profile))

    avg_prep = int(round(sum(d["prep_minutes"] for d in dishes) / len(dishes))) if dishes else 18
    return {
        "restaurant": _serialize_restaurant(
            r, profile, avg_prep=avg_prep, matching_dishes=safe_raw_dishes or dishes
        ),
        "dishes": out_dishes,
        "filtered_out_count": filtered_out,
        "user_diet": profile.diet,
        "user_allergens": list(profile.allergens or []),
    }


def search_dishes(
    db: Session,
    profile: UserProfile,
    query: Optional[str] = None,
    city: Optional[str] = None,
    cuisine: Optional[str] = None,
    jain_only: bool = False,
    min_spice: Optional[int] = None,
    max_spice: Optional[int] = None,
    max_price: Optional[float] = None,
    max_eta_minutes: Optional[int] = None,
    only_open: bool = True,
    limit: int = 30,
    offset: int = 0,
) -> List[dict]:
    """Search safe dishes across cached catalog for the authenticated user."""
    effective_city = (city or profile.city or "").strip().lower()
    cuisine_l = cuisine.strip().lower() if cuisine and cuisine.strip() else None
    needle = query.strip().lower() if query and query.strip() else None

    matching_rests = [
        r for r in get_all_restaurants_cached(db)
        if (not effective_city or r["city"].lower() == effective_city)
        and (not cuisine_l or cuisine_l in r["cuisine"].lower())
        and (not only_open or r["is_open"])
    ]
    if not matching_rests:
        return []

    rest_map = {r["id"]: r for r in matching_rests}
    dishes_by_rest = get_dishes_for_restaurants_cached(db, list(rest_map.keys()))

    results = []
    for rid, dlist in dishes_by_rest.items():
        r = rest_map[rid]
        for d in dlist:
            if jain_only and not d["jain_friendly"]:
                continue
            if min_spice is not None and d["spice_level"] < int(min_spice):
                continue
            if max_spice is not None and d["spice_level"] > int(max_spice):
                continue
            if max_price is not None and d["price"] > float(max_price):
                continue
            if needle and needle not in d["name"].lower():
                continue
            val = validate_dish_for_user(
                profile.diet,
                profile.allergens,
                d["veg_type"],
                d["jain_friendly"],
                d["allergens"],
            )
            if not val["safe"]:
                continue
            item = _serialize_dish(d, r, profile)
            if max_eta_minutes is not None and item["eta_minutes"] > int(max_eta_minutes):
                continue
            results.append(item)

    results.sort(key=lambda x: (-x["rating"], x["eta_minutes"], x["price"]))
    start = max(0, int(offset))
    end = start + max(1, min(int(limit), 100))
    return results[start:end]


# ---------- Cart Helpers ----------

def get_or_create_cart(db: Session, user_id: str) -> Cart:
    cart = db.query(Cart).filter(Cart.user_id == user_id).first()
    if not cart:
        cart = Cart(id=generate_id("CART"), user_id=user_id)
        db.add(cart)
        db.flush()
    return cart


def invalidate_user_confirmations(db: Session, user_id: str) -> None:
    """Every cart modification invalidates any pending order confirmation."""
    db.query(OrderConfirmation).filter(
        OrderConfirmation.user_id == user_id,
        OrderConfirmation.is_used.is_(False),
        OrderConfirmation.invalidated.is_(False),
    ).update({"invalidated": True}, synchronize_session=False)


def compute_fees(subtotal: float) -> dict:
    settings = get_settings()
    if subtotal <= 0:
        return {"subtotal": 0.0, "delivery_fee": 0.0, "platform_fee": 0.0, "taxes": 0.0, "total": 0.0}
    delivery_fee = round(float(settings.DEFAULT_DELIVERY_FEE_INR), 2)
    platform_fee = round(float(settings.PLATFORM_FEE_INR), 2)
    taxes = round(subtotal * float(settings.TAX_RATE), 2)
    total = round(subtotal + delivery_fee + platform_fee + taxes, 2)
    return {
        "subtotal": round(subtotal, 2),
        "delivery_fee": delivery_fee,
        "platform_fee": platform_fee,
        "taxes": taxes,
        "total": total,
    }


def serialize_cart(db: Session, profile: UserProfile, cart: Cart) -> dict:
    settings = get_settings()
    # Eager-load dish rows in one query (eliminates N+1)
    items = (
        db.query(CartItem)
        .options(joinedload(CartItem.dish))
        .filter(CartItem.cart_id == cart.id)
        .order_by(CartItem.created_at.asc())
        .all()
    )
    if not items:
        return {
            "restaurant_id": None,
            "restaurant_name": None,
            "restaurant_is_open": None,
            "cuisine": None,
            "items": [],
            "item_count": 0,
            "subtotal": 0.0,
            "delivery_fee": 0.0,
            "platform_fee": 0.0,
            "taxes": 0.0,
            "coupon_code": None,
            "coupon_discount": 0.0,
            "loyalty_points_redeemed": 0,
            "loyalty_discount": 0.0,
            "total": 0.0,
            "eta_minutes": None,
            "distance_km": None,
            "requires_high_value_ack": False,
            "validation_ok": True,
            "validation_messages": [],
            "active_confirmation_id": None,
        }

    restaurant = db.query(Restaurant).filter(Restaurant.id == cart.restaurant_id).first()
    item_payloads = []
    validation_messages: List[str] = []
    validation_ok = True
    prep_times = []
    subtotal = 0.0

    if not restaurant or not restaurant.is_open:
        validation_ok = False
        validation_messages.append("Selected restaurant is currently closed and cannot accept orders.")

    for ci in items:
        dish = ci.dish
        if not dish:
            validation_ok = False
            validation_messages.append(f"Dish {ci.dish_id} is no longer available.")
            continue
        val = validate_dish_for_user(
            profile.diet,
            profile.allergens,
            dish.veg_type,
            dish.jain_friendly,
            dish.allergens,
        )
        if not val["safe"]:
            validation_ok = False
            if not val["diet_ok"]:
                validation_messages.append(f"{dish.name}: {val['diet_message']}")
            if not val["allergen_ok"]:
                validation_messages.append(f"{dish.name}: {val['allergen_message']}")

        line_total = round(float(dish.price) * int(ci.quantity), 2)
        subtotal += line_total
        prep_times.append(int(dish.prep_minutes))
        item_payloads.append(
            {
                "dish_id": dish.id,
                "dish_name": dish.name,
                "veg_type": dish.veg_type,
                "jain_friendly": bool(dish.jain_friendly),
                "spice_level": int(dish.spice_level),
                "allergens": list(dish.allergens) if dish.allergens is not None else [],
                "quantity": int(ci.quantity),
                "unit_price": round(float(dish.price), 2),
                "line_total": line_total,
                "prep_minutes": int(dish.prep_minutes),
                "dish_image_url": get_dish_image_meta(dish.name, dish.veg_type)["dish_image_url"],
            }
        )

    fees = compute_fees(subtotal)

    # Apply backend-validated coupon & loyalty discounts (never negative)
    coupon_code = None
    coupon_discount = 0.0
    loyalty_points_redeemed = 0
    loyalty_discount = 0.0
    if cart.applied_coupon_code:
        try:
            from backend.app.services.coupon_loyalty_service import validate_coupon_for_cart
            _c, _disc = validate_coupon_for_cart(
                db,
                profile.user_id,
                cart.applied_coupon_code,
                restaurant_id=restaurant.id if restaurant else None,
                cuisine=restaurant.cuisine if restaurant else None,
                subtotal=fees["subtotal"],
                delivery_fee=fees["delivery_fee"],
            )
            coupon_code = _c.code
            coupon_discount = _disc
        except CommerceError:
            # Automatically clear if cart no longer qualifies (e.g., item removed)
            coupon_code = None
            coupon_discount = 0.0

    gross_after_coupon = max(0.0, fees["total"] - coupon_discount)
    if cart.applied_loyalty_points and cart.applied_loyalty_points > 0:
        try:
            from backend.app.services.coupon_loyalty_service import (
                compute_loyalty_discount,
                get_or_create_loyalty_account,
            )
            acct = get_or_create_loyalty_account(db, profile.user_id)
            loyalty_points_redeemed, loyalty_discount = compute_loyalty_discount(
                int(cart.applied_loyalty_points), int(acct.points_balance), gross_after_coupon
            )
        except CommerceError:
            loyalty_points_redeemed = 0
            loyalty_discount = 0.0

    fees["total"] = round(max(0.0, gross_after_coupon - loyalty_discount), 2)

    eta_info = {"eta_minutes": None, "distance_km": None}
    if restaurant:
        eta_info = calculate_delivery_eta(
            prep_times,
            profile.lat,
            profile.lng,
            restaurant.lat,
            restaurant.lng,
        )

    active_conf = (
        db.query(OrderConfirmation.id)
        .filter(
            OrderConfirmation.user_id == profile.user_id,
            OrderConfirmation.is_used.is_(False),
            OrderConfirmation.invalidated.is_(False),
            OrderConfirmation.expires_at > utcnow(),
        )
        .order_by(OrderConfirmation.created_at.desc())
        .first()
    )

    return {
        "restaurant_id": restaurant.id if restaurant else None,
        "restaurant_name": restaurant.name if restaurant else None,
        "restaurant_is_open": bool(restaurant.is_open) if restaurant else None,
        "cuisine": restaurant.cuisine if restaurant else None,
        "items": item_payloads,
        "item_count": sum(i["quantity"] for i in item_payloads),
        **fees,
        "coupon_code": coupon_code,
        "coupon_discount": coupon_discount,
        "loyalty_points_redeemed": loyalty_points_redeemed,
        "loyalty_discount": loyalty_discount,
        "eta_minutes": eta_info["eta_minutes"],
        "distance_km": eta_info["distance_km"],
        "requires_high_value_ack": fees["total"] > float(settings.HIGH_VALUE_THRESHOLD_INR),
        "validation_ok": validation_ok,
        "validation_messages": validation_messages,
        "active_confirmation_id": active_conf[0] if active_conf else None,
    }


def add_to_cart(
    db: Session,
    profile: UserProfile,
    dish_id: str,
    quantity: int = 1,
    replace_cart_if_different_restaurant: bool = False,
) -> dict:
    if quantity < 1 or quantity > 50:
        raise CommerceError("Quantity must be between 1 and 50.", code="invalid_quantity", status_code=400)

    dish = db.query(Dish).filter(Dish.id == dish_id.strip().upper()).first()
    if not dish:
        raise CommerceError(f"Dish '{dish_id}' not found.", code="dish_not_found", status_code=404)

    restaurant = db.query(Restaurant).filter(Restaurant.id == dish.restaurant_id).first()
    if not restaurant:
        raise CommerceError("Associated restaurant not found.", code="restaurant_not_found", status_code=404)

    if not restaurant.is_open:
        raise CommerceError(
            f"'{restaurant.name}' ({restaurant.id}) is currently closed and cannot accept orders.",
            code="restaurant_closed",
            status_code=400,
        )

    validation = validate_dish_for_user(
        profile.diet,
        profile.allergens,
        dish.veg_type,
        dish.jain_friendly,
        dish.allergens,
        dish_name=dish.name,
        other_allergens=getattr(profile, "other_allergens", None),
    )
    if not validation["diet_ok"]:
        raise CommerceError(
            f"Cannot add '{dish.name}': {validation['diet_message']}",
            code="diet_violation",
            status_code=400,
            details=validation,
        )
    if not validation["allergen_ok"]:
        code = "allergen_unknown" if validation.get("allergen_unknown") else "allergen_violation"
        raise CommerceError(
            f"Cannot add '{dish.name}': {validation['allergen_message']}",
            code=code,
            status_code=400,
            details=validation,
        )

    cart = get_or_create_cart(db, profile.user_id)
    existing_items = db.query(CartItem).filter(CartItem.cart_id == cart.id).all()

    if existing_items and cart.restaurant_id and cart.restaurant_id != restaurant.id:
        if not replace_cart_if_different_restaurant:
            old_rest = db.query(Restaurant).filter(Restaurant.id == cart.restaurant_id).first()
            old_name = old_rest.name if old_rest else cart.restaurant_id
            raise CommerceError(
                f"Your cart currently has items from '{old_name}'. Clear the cart or confirm replacing it to order from '{restaurant.name}'.",
                code="different_restaurant",
                status_code=409,
                details={
                    "current_restaurant_id": cart.restaurant_id,
                    "current_restaurant_name": old_name,
                    "requested_restaurant_id": restaurant.id,
                    "requested_restaurant_name": restaurant.name,
                },
            )
        for old_item in existing_items:
            db.delete(old_item)
        db.flush()

    cart.restaurant_id = restaurant.id
    item = db.query(CartItem).filter(CartItem.cart_id == cart.id, CartItem.dish_id == dish.id).first()
    if item:
        item.quantity += int(quantity)
        item.unit_price = float(dish.price)
    else:
        item = CartItem(
            id=generate_id("CI"),
            cart_id=cart.id,
            dish_id=dish.id,
            quantity=int(quantity),
            unit_price=float(dish.price),
        )
        db.add(item)

    cart.updated_at = utcnow()
    invalidate_user_confirmations(db, profile.user_id)
    db.commit()
    db.refresh(cart)

    return {
        "cart": serialize_cart(db, profile, cart),
        "added_item": {
            "dish_id": dish.id,
            "dish_name": dish.name,
            "restaurant_id": restaurant.id,
            "restaurant_name": restaurant.name,
            "quantity_added": int(quantity),
            "unit_price": round(float(dish.price), 2),
        },
        "validation": validation,
    }


def update_cart_item(db: Session, profile: UserProfile, dish_id: str, quantity: int) -> dict:
    cart = get_or_create_cart(db, profile.user_id)
    item = db.query(CartItem).filter(CartItem.cart_id == cart.id, CartItem.dish_id == dish_id.strip().upper()).first()
    if not item:
        raise CommerceError(f"Dish '{dish_id}' is not in your cart.", code="item_not_found", status_code=404)

    if quantity <= 0:
        db.delete(item)
    else:
        dish = db.query(Dish).filter(Dish.id == item.dish_id).first()
        if not dish:
            db.delete(item)
        else:
            val = validate_dish_for_user(
                profile.diet, profile.allergens, dish.veg_type, dish.jain_friendly, dish.allergens
            )
            if not val["safe"]:
                raise CommerceError(
                    f"Cannot keep '{dish.name}': {val['diet_message'] if not val['diet_ok'] else val['allergen_message']}",
                    code="safety_violation",
                    status_code=400,
                )
            item.quantity = int(quantity)
            item.unit_price = float(dish.price)

    db.flush()
    remaining = db.query(CartItem).filter(CartItem.cart_id == cart.id).count()
    if remaining == 0:
        cart.restaurant_id = None
    cart.updated_at = utcnow()
    invalidate_user_confirmations(db, profile.user_id)
    db.commit()
    db.refresh(cart)
    return serialize_cart(db, profile, cart)


def remove_cart_item(db: Session, profile: UserProfile, dish_id: str) -> dict:
    return update_cart_item(db, profile, dish_id, 0)


def clear_cart(db: Session, profile: UserProfile) -> dict:
    cart = get_or_create_cart(db, profile.user_id)
    db.query(CartItem).filter(CartItem.cart_id == cart.id).delete()
    cart.restaurant_id = None
    cart.updated_at = utcnow()
    invalidate_user_confirmations(db, profile.user_id)
    db.commit()
    db.refresh(cart)
    return serialize_cart(db, profile, cart)


def view_cart(db: Session, profile: UserProfile) -> dict:
    cart = get_or_create_cart(db, profile.user_id)
    return serialize_cart(db, profile, cart)
