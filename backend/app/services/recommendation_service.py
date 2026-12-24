"""Hybrid personalized food recommendation engine for Twiggy Genie.

Combines:
- Hard backend safety filters (dietary preference, allergens, closed restaurants)
- Real user order history affinity (cuisines, dishes ordered previously)
- Real user feedback (like, favorite, dislike)
- Rating, price/budget fit, and real distance/ETA scoring
- Honest short explanations grounded strictly in actual data & user state
- Never invents user history, preferences, or trending statistics
"""
from __future__ import annotations

import re
from collections import Counter
from typing import Any, List, Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

from backend.app.core.eta import calculate_delivery_eta, calculate_travel_minutes
from backend.app.core.images import get_dish_image_meta, get_restaurant_image_meta
from backend.app.core.safety import sanitize_untrusted_text, validate_dish_for_user
from backend.app.core.security import generate_id, utcnow
from backend.app.models.models import (
    Order,
    OrderItem,
    UserFeedback,
    UserProfile,
    UserViewHistory,
)
from backend.app.services.catalog_cache import (
    get_all_restaurants_cached,
    get_dishes_for_restaurants_cached,
)


def _tokens(text: str) -> set[str]:
    cleaned = re.sub(r"\s*\((Combo|Large|Regular|Special)\)\s*$", "", text or "", flags=re.IGNORECASE)
    return {t for t in re.findall(r"[a-z]+", cleaned.lower()) if len(t) > 2}


def _get_user_context(db: Session, user_id: str | None) -> dict[str, Any]:
    """Gather real order history, feedback, and view history for a user."""
    if not user_id or user_id == "guest":
        return {
            "ordered_dish_counts": Counter(),
            "ordered_cuisine_counts": Counter(),
            "liked_dishes": set(),
            "favorited_dishes": set(),
            "disliked_dishes": set(),
            "liked_restaurants": set(),
            "favorited_restaurants": set(),
            "disliked_restaurants": set(),
            "viewed_dishes": [],
            "viewed_restaurants": [],
            "has_orders": False,
        }

    # Real order items belonging strictly to this user
    order_rows = (
        db.query(OrderItem.dish_id, OrderItem.quantity, Order.restaurant_id)
        .join(Order, OrderItem.order_id == Order.id)
        .filter(Order.user_id == user_id, Order.status != "CANCELLED")
        .all()
    )
    ordered_dishes: Counter[str] = Counter()
    ordered_rests: Counter[str] = Counter()
    for dish_id, qty, rid in order_rows:
        ordered_dishes[dish_id] += int(qty)
        ordered_rests[rid] += int(qty)

    all_rests = {r["id"]: r for r in get_all_restaurants_cached(db)}
    ordered_cuisines: Counter[str] = Counter()
    for rid, cnt in ordered_rests.items():
        if rid in all_rests:
            ordered_cuisines[all_rests[rid]["cuisine"]] += cnt

    # Real user feedback
    fb_rows = db.query(UserFeedback).filter(UserFeedback.user_id == user_id).all()
    liked_d, fav_d, dis_d = set(), set(), set()
    liked_r, fav_r, dis_r = set(), set(), set()
    for fb in fb_rows:
        if fb.target_type == "dish":
            if fb.feedback == "like":
                liked_d.add(fb.target_id)
            elif fb.feedback == "favorite":
                fav_d.add(fb.target_id)
            elif fb.feedback == "dislike":
                dis_d.add(fb.target_id)
        elif fb.target_type == "restaurant":
            if fb.feedback == "like":
                liked_r.add(fb.target_id)
            elif fb.feedback == "favorite":
                fav_r.add(fb.target_id)
            elif fb.feedback == "dislike":
                dis_r.add(fb.target_id)

    # Real recently viewed items
    vh_rows = (
        db.query(UserViewHistory)
        .filter(UserViewHistory.user_id == user_id)
        .order_by(UserViewHistory.viewed_at.desc())
        .limit(40)
        .all()
    )
    viewed_d, viewed_r = [], []
    seen_d, seen_r = set(), set()
    for v in vh_rows:
        if v.target_type == "dish" and v.target_id not in seen_d:
            seen_d.add(v.target_id)
            viewed_d.append(v.target_id)
        elif v.target_type == "restaurant" and v.target_id not in seen_r:
            seen_r.add(v.target_id)
            viewed_r.append(v.target_id)

    return {
        "ordered_dish_counts": ordered_dishes,
        "ordered_cuisine_counts": ordered_cuisines,
        "liked_dishes": liked_d,
        "favorited_dishes": fav_d,
        "disliked_dishes": dis_d,
        "liked_restaurants": liked_r,
        "favorited_restaurants": fav_r,
        "disliked_restaurants": dis_r,
        "viewed_dishes": viewed_d,
        "viewed_restaurants": viewed_r,
        "has_orders": len(order_rows) > 0,
    }


def _global_dish_order_counts(db: Session) -> Counter[str]:
    rows = (
        db.query(OrderItem.dish_id, func.sum(OrderItem.quantity))
        .join(Order, OrderItem.order_id == Order.id)
        .filter(Order.status != "CANCELLED")
        .group_by(OrderItem.dish_id)
        .all()
    )
    return Counter({did: int(total or 0) for did, total in rows})


def _serialize_rec_restaurant(
    r: dict,
    profile: UserProfile,
    score: float,
    reasons: list[str],
    eta_minutes: int,
    distance_km: float,
    safe_dish_count: int,
    user_feedback: str | None = None,
) -> dict:
    clean = sanitize_untrusted_text(r["description"])
    img_meta = get_restaurant_image_meta(r["id"])
    if not img_meta["restaurant_image_url"] and r.get("restaurant_image_url"):
        img_meta = {"restaurant_image_url": r["restaurant_image_url"], "image_match_type": "exact"}
    return {
        "id": r["id"],
        "name": r["name"],
        "city": r["city"],
        "cuisine": r["cuisine"],
        "description": clean["text"],
        "description_flagged": clean["flagged"] or bool(r.get("has_injection_flag")),
        "rating": round(float(r["rating"]), 1),
        "price_band": int(r["price_band"]),
        "open_hours": r["open_hours"],
        "is_open": bool(r["is_open"]),
        "distance_km": distance_km,
        "eta_minutes": eta_minutes,
        "matching_dish_count": safe_dish_count,
        "score": round(score, 3),
        "reasons": reasons[:2],
        "user_feedback": user_feedback,
        **img_meta,
    }


def _serialize_rec_dish(
    d: dict,
    r: dict,
    profile: UserProfile,
    score: float,
    reasons: list[str],
    eta_minutes: int,
    user_feedback: str | None = None,
    order_count: int | None = None,
) -> dict:
    val = validate_dish_for_user(
        profile.diet, profile.allergens, d["veg_type"], d["jain_friendly"], d["allergens"]
    )
    img_meta = get_dish_image_meta(d["name"], d["veg_type"])
    allergen_verified = d["allergens"] is not None
    return {
        "id": d["id"],
        "restaurant_id": d["restaurant_id"],
        "restaurant_name": r["name"],
        "restaurant_city": r["city"],
        "cuisine": r["cuisine"],
        "name": d["name"],
        "veg_type": d["veg_type"],
        "jain_friendly": bool(d["jain_friendly"]),
        "spice_level": int(d["spice_level"]),
        "allergens": list(d["allergens"]) if d["allergens"] is not None else [],
        "allergen_verified": allergen_verified,
        "price": round(float(d["price"]), 2),
        "rating": round(float(d["rating"]), 1),
        "eta_minutes": eta_minutes,
        "is_open": bool(r["is_open"]),
        "diet_compatible": val["diet_ok"],
        "allergen_safe": val["allergen_ok"],
        "score": round(score, 3),
        "reasons": reasons[:2],
        "user_feedback": user_feedback,
        "order_count": order_count,
        **img_meta,
    }


def recommend_restaurants(
    db: Session,
    profile: UserProfile,
    *,
    city: Optional[str] = None,
    cuisine: Optional[str] = None,
    max_price: Optional[float] = None,
    max_eta_minutes: Optional[int] = None,
    limit: int = 8,
) -> dict[str, Any]:
    ctx = _get_user_context(db, profile.user_id)
    effective_city = (city or profile.city or "").strip().lower()
    cuisine_l = cuisine.strip().lower() if cuisine else None
    budget = float(max_price) if max_price is not None else float(profile.default_budget or 500)

    candidates = [
        r for r in get_all_restaurants_cached(db)
        if r["is_open"]
        and (not effective_city or r["city"].lower() == effective_city)
        and (not cuisine_l or cuisine_l in r["cuisine"].lower())
    ]
    if not candidates:
        return {"items": [], "data_source": "personalized_hybrid", "personalized": ctx["has_orders"]}

    dishes_map = get_dishes_for_restaurants_cached(db, [r["id"] for r in candidates])
    scored = []

    for r in candidates:
        dist_km, travel_min = calculate_travel_minutes(profile.lat, profile.lng, r["lat"], r["lng"])
        safe_dishes = []
        for d in dishes_map.get(r["id"], []):
            val = validate_dish_for_user(
                profile.diet, profile.allergens, d["veg_type"], d["jain_friendly"], d["allergens"]
            )
            if not val["safe"]:
                continue
            if max_price is not None and d["price"] > float(max_price):
                continue
            eta_d = d["prep_minutes"] + travel_min
            if max_eta_minutes is not None and eta_d > int(max_eta_minutes):
                continue
            safe_dishes.append((d, eta_d))

        if not safe_dishes:
            continue

        best_eta = min(x[1] for x in safe_dishes)
        min_price = min(x[0]["price"] for x in safe_dishes)
        score = (float(r["rating"]) / 5.0) * 1.4
        score += max(0.0, (60.0 - best_eta) / 60.0) * 0.65
        reasons: list[str] = []

        # Order history cuisine boost
        c_orders = ctx["ordered_cuisine_counts"].get(r["cuisine"], 0)
        if c_orders > 0:
            score += min(0.9, 0.35 * c_orders)
            reasons.append(f"Because you previously ordered {r['cuisine']} food")

        # User feedback
        fb = None
        if r["id"] in ctx["favorited_restaurants"]:
            score += 0.9
            fb = "favorite"
            reasons.append("In your favourites")
        elif r["id"] in ctx["liked_restaurants"]:
            score += 0.5
            fb = "like"
            reasons.append("Liked by you")
        elif r["id"] in ctx["disliked_restaurants"]:
            score -= 1.2
            fb = "dislike"

        # Budget & dietary factual reasons
        if min_price <= budget:
            score += 0.35
            if not reasons:
                reasons.append(f"Options within your ₹{budget:.0f} budget")
        if profile.diet in ("veg", "jain", "eggetarian") and len(reasons) < 2:
            label = "Jain-friendly" if profile.diet == "jain" else profile.diet.capitalize()
            reasons.append(f"{len(safe_dishes)} {label} safe dishes")
        if not reasons:
            reasons.append(f"Rated {r['rating']:.1f} · ~{best_eta} min ETA")

        scored.append(
            _serialize_rec_restaurant(r, profile, score, reasons, best_eta, dist_km, len(safe_dishes), fb)
        )

    scored.sort(key=lambda x: (-x["score"], -x["rating"], x["eta_minutes"]))
    return {
        "items": scored[: max(1, min(limit, 30))],
        "data_source": "personalized_hybrid" if (ctx["has_orders"] or ctx["liked_restaurants"] or ctx["favorited_restaurants"]) else "rating_and_proximity",
        "personalized": bool(ctx["has_orders"] or ctx["liked_restaurants"] or ctx["favorited_restaurants"]),
    }


def recommend_dishes(
    db: Session,
    profile: UserProfile,
    *,
    city: Optional[str] = None,
    cuisine: Optional[str] = None,
    max_price: Optional[float] = None,
    min_spice: Optional[int] = None,
    max_spice: Optional[int] = None,
    query: Optional[str] = None,
    limit: int = 12,
) -> dict[str, Any]:
    ctx = _get_user_context(db, profile.user_id)
    effective_city = (city or profile.city or "").strip().lower()
    cuisine_l = cuisine.strip().lower() if cuisine else None
    needle = query.strip().lower() if query else None
    budget = float(max_price) if max_price is not None else float(profile.default_budget or 500)

    rests = [
        r for r in get_all_restaurants_cached(db)
        if r["is_open"]
        and (not effective_city or r["city"].lower() == effective_city)
        and (not cuisine_l or cuisine_l in r["cuisine"].lower())
    ]
    if not rests:
        return {"items": [], "data_source": "personalized_hybrid", "personalized": False}

    rest_map = {r["id"]: r for r in rests}
    dishes_map = get_dishes_for_restaurants_cached(db, list(rest_map.keys()))
    scored = []

    for rid, dlist in dishes_map.items():
        r = rest_map[rid]
        _dist, travel_min = calculate_travel_minutes(profile.lat, profile.lng, r["lat"], r["lng"])
        for d in dlist:
            # Strict backend safety validation
            val = validate_dish_for_user(
                profile.diet, profile.allergens, d["veg_type"], d["jain_friendly"], d["allergens"]
            )
            if not val["safe"]:
                continue
            if max_price is not None and d["price"] > float(max_price):
                continue
            if min_spice is not None and d["spice_level"] < int(min_spice):
                continue
            if max_spice is not None and d["spice_level"] > int(max_spice):
                continue
            if needle and needle not in d["name"].lower() and needle not in r["cuisine"].lower():
                continue

            eta_d = d["prep_minutes"] + travel_min
            score = (float(d["rating"]) / 5.0) * 1.4
            score += max(0.0, (55.0 - eta_d) / 55.0) * 0.45
            reasons: list[str] = []

            if d["price"] <= budget:
                score += 0.4
                reasons.append(f"Within your ₹{budget:.0f} budget")
            if profile.diet == "jain":
                reasons.append("Verified Jain-friendly")
            elif profile.diet == "veg":
                reasons.append("Matches your vegetarian preference")

            c_orders = ctx["ordered_cuisine_counts"].get(r["cuisine"], 0)
            if c_orders > 0:
                score += min(0.75, 0.3 * c_orders)
                reasons.insert(0, f"Matches your {r['cuisine']} order history")
            if ctx["ordered_dish_counts"].get(d["id"], 0) > 0:
                score += 0.5
                reasons.insert(0, "Previously ordered by you")

            fb = None
            if d["id"] in ctx["favorited_dishes"]:
                score += 1.0
                fb = "favorite"
                reasons.insert(0, "In your favourites")
            elif d["id"] in ctx["liked_dishes"]:
                score += 0.55
                fb = "like"
                reasons.insert(0, "Liked by you")
            elif d["id"] in ctx["disliked_dishes"]:
                score -= 1.5
                fb = "dislike"

            if d["id"] in ctx["disliked_dishes"]:
                continue  # Never recommend explicitly disliked dishes

            scored.append(
                _serialize_rec_dish(
                    d,
                    r,
                    profile,
                    score,
                    reasons or [f"Top-rated {r['cuisine']} dish"],
                    eta_d,
                    user_feedback=fb,
                    order_count=ctx["ordered_dish_counts"].get(d["id"], 0) or None,
                )
            )

    scored.sort(key=lambda x: (-x["score"], -x["rating"], x["price"]))
    return {
        "items": scored[: max(1, min(limit, 40))],
        "data_source": "personalized_hybrid" if (ctx["has_orders"] or ctx["liked_dishes"] or ctx["favorited_dishes"]) else "dataset_rating_and_budget",
        "personalized": bool(ctx["has_orders"] or ctx["liked_dishes"] or ctx["favorited_dishes"]),
    }


def get_similar_dishes(db: Session, profile: UserProfile, dish_id: str, limit: int = 6) -> dict[str, Any]:
    target_id = dish_id.strip().upper()
    all_rests = {r["id"]: r for r in get_all_restaurants_cached(db)}
    all_dishes_map = get_dishes_for_restaurants_cached(db, list(all_rests.keys()))

    target_dish = None
    target_rest = None
    for rid, dlist in all_dishes_map.items():
        for d in dlist:
            if d["id"] == target_id:
                target_dish = d
                target_rest = all_rests[rid]
                break
        if target_dish:
            break

    if not target_dish or not target_rest:
        return {"ok": False, "items": [], "reference_dish": None, "message": f"Dish '{dish_id}' not found."}

    t_tokens = _tokens(target_dish["name"])
    ctx = _get_user_context(db, profile.user_id)
    effective_city = (profile.city or "").strip().lower()
    scored = []

    for rid, dlist in all_dishes_map.items():
        r = all_rests[rid]
        if not r["is_open"]:
            continue
        if effective_city and r["city"].lower() != effective_city:
            continue
        _dist, travel_min = calculate_travel_minutes(profile.lat, profile.lng, r["lat"], r["lng"])
        for d in dlist:
            if d["id"] == target_dish["id"] or d["id"] in ctx["disliked_dishes"]:
                continue
            val = validate_dish_for_user(
                profile.diet, profile.allergens, d["veg_type"], d["jain_friendly"], d["allergens"]
            )
            if not val["safe"]:
                continue

            overlap = len(t_tokens.intersection(_tokens(d["name"])))
            spice_diff = abs(int(d["spice_level"]) - int(target_dish["spice_level"]))
            price_diff = abs(float(d["price"]) - float(target_dish["price"]))
            same_cuisine = r["cuisine"] == target_rest["cuisine"]

            sim = (
                overlap * 1.1
                + (0.9 if same_cuisine else 0.0)
                + max(0.0, 0.5 - spice_diff * 0.15)
                + max(0.0, 0.4 - price_diff / 400.0)
                + (float(d["rating"]) / 5.0) * 0.4
            )
            if sim < 0.7:
                continue

            reasons = []
            if same_cuisine:
                reasons.append(f"Similar {r['cuisine']} style to {target_dish['name']}")
            else:
                reasons.append(f"Similar flavour profile to {target_dish['name']}")
            if spice_diff <= 1:
                reasons.append("Similar spice level")

            fb = "favorite" if d["id"] in ctx["favorited_dishes"] else ("like" if d["id"] in ctx["liked_dishes"] else None)
            scored.append(
                _serialize_rec_dish(d, r, profile, sim, reasons, d["prep_minutes"] + travel_min, user_feedback=fb)
            )

    scored.sort(key=lambda x: (-x["score"], -x["rating"]))
    return {
        "ok": True,
        "reference_dish": {
            "id": target_dish["id"],
            "name": target_dish["name"],
            "cuisine": target_rest["cuisine"],
        },
        "items": scored[: max(1, min(limit, 20))],
    }


def get_trending_sections(db: Session, profile: UserProfile, limit: int = 6) -> dict[str, Any]:
    """Return honest Popular Near You, Trending, Frequently Ordered, Recently Viewed & Similar to Favourites."""
    ctx = _get_user_context(db, profile.user_id)
    global_orders = _global_dish_order_counts(db)
    effective_city = (profile.city or "").strip().lower()

    all_rests = get_all_restaurants_cached(db)
    rest_map = {r["id"]: r for r in all_rests}
    open_city_rests = [
        r for r in all_rests
        if r["is_open"] and (not effective_city or r["city"].lower() == effective_city)
    ]
    dishes_map = get_dishes_for_restaurants_cached(db, list(rest_map.keys()))

    # 1. Popular Near You (real open restaurants sorted by rating & ETA)
    popular_rests = []
    for r in open_city_rests:
        dist_km, travel_min = calculate_travel_minutes(profile.lat, profile.lng, r["lat"], r["lng"])
        safe_d = [
            d for d in dishes_map.get(r["id"], [])
            if validate_dish_for_user(profile.diet, profile.allergens, d["veg_type"], d["jain_friendly"], d["allergens"])["safe"]
        ]
        if not safe_d:
            continue
        best_eta = min(d["prep_minutes"] + travel_min for d in safe_d)
        popular_rests.append(
            _serialize_rec_restaurant(
                r, profile, float(r["rating"]), [f"Popular in {r['city']} · rated {r['rating']:.1f}"],
                best_eta, dist_km, len(safe_d),
                user_feedback="favorite" if r["id"] in ctx["favorited_restaurants"] else ("like" if r["id"] in ctx["liked_restaurants"] else None),
            )
        )
    popular_rests.sort(key=lambda x: (-x["rating"], x["eta_minutes"]))

    # 2. Trending Dishes (use real global order counts if >= 3 distinct dishes ordered, else honest dataset rating)
    has_real_trending = len(global_orders) >= 3
    trend_candidates = []
    for r in open_city_rests:
        _dist, travel_min = calculate_travel_minutes(profile.lat, profile.lng, r["lat"], r["lng"])
        for d in dishes_map.get(r["id"], []):
            if d["id"] in ctx["disliked_dishes"]:
                continue
            val = validate_dish_for_user(profile.diet, profile.allergens, d["veg_type"], d["jain_friendly"], d["allergens"])
            if not val["safe"]:
                continue
            cnt = global_orders.get(d["id"], 0)
            score = (cnt * 2.0 + float(d["rating"])) if has_real_trending else float(d["rating"])
            reason = f"Ordered {cnt}× across Twiggy" if (has_real_trending and cnt > 0) else f"Top-rated in dataset ({d['rating']:.1f}★)"
            fb = "favorite" if d["id"] in ctx["favorited_dishes"] else ("like" if d["id"] in ctx["liked_dishes"] else None)
            trend_candidates.append(
                _serialize_rec_dish(d, r, profile, score, [reason], d["prep_minutes"] + travel_min, user_feedback=fb, order_count=cnt or None)
            )
    trend_candidates.sort(key=lambda x: (-x["score"], -x["rating"], x["price"]))

    # 3. Frequently Ordered (strictly real orders by THIS user)
    freq_items = []
    for did, cnt in ctx["ordered_dish_counts"].most_common(limit):
        for rid, dlist in dishes_map.items():
            for d in dlist:
                if d["id"] == did:
                    r = rest_map[rid]
                    _dist, travel_min = calculate_travel_minutes(profile.lat, profile.lng, r["lat"], r["lng"])
                    freq_items.append(
                        _serialize_rec_dish(
                            d, r, profile, float(cnt), [f"Ordered {cnt}× by you"],
                            d["prep_minutes"] + travel_min, order_count=cnt,
                        )
                    )
                    break

    # 4. Recently Viewed (strictly real views by THIS user)
    recent_dishes = []
    for did in ctx["viewed_dishes"][:limit]:
        for rid, dlist in dishes_map.items():
            found = next((d for d in dlist if d["id"] == did), None)
            if found:
                r = rest_map[rid]
                _dist, travel_min = calculate_travel_minutes(profile.lat, profile.lng, r["lat"], r["lng"])
                recent_dishes.append(
                    _serialize_rec_dish(found, r, profile, 1.0, ["Recently viewed by you"], found["prep_minutes"] + travel_min)
                )
                break

    # 5. Similar to Your Favourites (only if user has a real favourite or liked dish)
    fav_seed = next(iter(ctx["favorited_dishes"]), None) or next(iter(ctx["liked_dishes"]), None)
    similar_to_fav = get_similar_dishes(db, profile, fav_seed, limit=limit)["items"] if fav_seed else []

    return {
        "popular_near_you": {
            "data_source": "dataset_rating",
            "label": "Ranked by restaurant rating and delivery proximity",
            "items": popular_rests[:limit],
        },
        "trending_dishes": {
            "data_source": "order_activity" if has_real_trending else "dataset_rating",
            "label": "Based on real order volume" if has_real_trending else "Based on dataset rating (insufficient order volume yet)",
            "items": trend_candidates[:limit],
        },
        "frequently_ordered": {
            "data_source": "user_order_history",
            "label": "Your actual past orders",
            "items": freq_items,
        },
        "recently_viewed": {
            "data_source": "user_view_history",
            "label": "Dishes you viewed recently",
            "items": recent_dishes,
        },
        "similar_to_favourites": {
            "data_source": "user_feedback_similarity",
            "label": "Similar to dishes you liked or favourited",
            "items": similar_to_fav,
        },
    }


def upsert_feedback(
    db: Session,
    user_id: str,
    target_type: str,
    target_id: str,
    feedback: str,
) -> dict[str, Any]:
    ttype = target_type.strip().lower()
    tid = target_id.strip().upper()
    fb = feedback.strip().lower()
    if ttype not in ("dish", "restaurant"):
        raise ValueError("target_type must be 'dish' or 'restaurant'.")
    if fb not in ("like", "dislike", "favorite", "clear"):
        raise ValueError("feedback must be 'like', 'dislike', 'favorite', or 'clear'.")

    row = (
        db.query(UserFeedback)
        .filter(UserFeedback.user_id == user_id, UserFeedback.target_type == ttype, UserFeedback.target_id == tid)
        .first()
    )
    if fb == "clear":
        if row:
            db.delete(row)
            db.commit()
        return {"target_type": ttype, "target_id": tid, "feedback": None}

    if row:
        row.feedback = fb
        row.updated_at = utcnow()
    else:
        row = UserFeedback(
            id=generate_id("FB"),
            user_id=user_id,
            target_type=ttype,
            target_id=tid,
            feedback=fb,
        )
        db.add(row)
    db.commit()
    return {"target_type": ttype, "target_id": tid, "feedback": fb}


def record_view(db: Session, user_id: str, target_type: str, target_id: str) -> dict[str, Any]:
    ttype = target_type.strip().lower()
    tid = target_id.strip().upper()
    if ttype not in ("dish", "restaurant"):
        raise ValueError("target_type must be 'dish' or 'restaurant'.")
    db.add(
        UserViewHistory(
            id=generate_id("VH"),
            user_id=user_id,
            target_type=ttype,
            target_id=tid,
        )
    )
    db.commit()
    return {"recorded": True, "target_type": ttype, "target_id": tid}
