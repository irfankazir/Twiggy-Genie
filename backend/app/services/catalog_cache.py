"""Lightweight thread-safe TTL cache for immutable/rarely-changing catalog rows.

IMPORTANT: Never cache user-specific carts, orders, confirmations, or safety decisions.
Dietary, allergen, open-status, and ETA checks always execute freshly per user profile.
"""
from __future__ import annotations

import threading
import time
from typing import Any, List, Optional

from sqlalchemy.orm import Session

from backend.app.models.models import Dish, Restaurant

_TTL_SECONDS = 60.0
_LOCK = threading.RLock()
_RESTAURANTS_CACHE: tuple[float, List[dict[str, Any]]] | None = None
_DISHES_BY_REST_CACHE: dict[str, tuple[float, List[dict[str, Any]]]] = {}


def _rest_to_dict(r: Restaurant) -> dict[str, Any]:
    return {
        "id": r.id,
        "name": r.name,
        "city": r.city,
        "cuisine": r.cuisine,
        "description": r.description,
        "lat": float(r.lat),
        "lng": float(r.lng),
        "rating": float(r.rating),
        "open_hours": r.open_hours,
        "is_open": bool(r.is_open),
        "price_band": int(r.price_band),
        "restaurant_image_url": r.restaurant_image_url,
        "has_injection_flag": bool(r.has_injection_flag),
    }


def _dish_to_dict(d: Dish) -> dict[str, Any]:
    return {
        "id": d.id,
        "restaurant_id": d.restaurant_id,
        "name": d.name,
        "veg_type": d.veg_type,
        "jain_friendly": bool(d.jain_friendly),
        "spice_level": int(d.spice_level),
        "allergens": list(d.allergens) if d.allergens is not None else None,
        "price": float(d.price),
        "prep_minutes": int(d.prep_minutes),
        "rating": float(d.rating),
    }


def invalidate_catalog_cache() -> None:
    global _RESTAURANTS_CACHE
    with _LOCK:
        _RESTAURANTS_CACHE = None
        _DISHES_BY_REST_CACHE.clear()


def get_all_restaurants_cached(db: Session) -> List[dict[str, Any]]:
    global _RESTAURANTS_CACHE
    now = time.monotonic()
    with _LOCK:
        if _RESTAURANTS_CACHE and (now - _RESTAURANTS_CACHE[0]) < _TTL_SECONDS:
            return _RESTAURANTS_CACHE[1]
    rows = [_rest_to_dict(r) for r in db.query(Restaurant).all()]
    with _LOCK:
        _RESTAURANTS_CACHE = (now, rows)
    return rows


def get_restaurant_cached(db: Session, restaurant_id: str) -> Optional[dict[str, Any]]:
    rid = restaurant_id.strip().upper()
    for r in get_all_restaurants_cached(db):
        if r["id"] == rid:
            return r
    return None


def get_dishes_for_restaurants_cached(db: Session, rest_ids: List[str]) -> dict[str, List[dict[str, Any]]]:
    now = time.monotonic()
    result: dict[str, List[dict[str, Any]]] = {}
    missing: List[str] = []

    with _LOCK:
        for rid in rest_ids:
            entry = _DISHES_BY_REST_CACHE.get(rid)
            if entry and (now - entry[0]) < _TTL_SECONDS:
                result[rid] = entry[1]
            else:
                missing.append(rid)

    if missing:
        fetched: dict[str, List[dict[str, Any]]] = {rid: [] for rid in missing}
        for d in db.query(Dish).filter(Dish.restaurant_id.in_(missing)).order_by(Dish.price.asc(), Dish.id.asc()).all():
            fetched[d.restaurant_id].append(_dish_to_dict(d))
        with _LOCK:
            for rid, items in fetched.items():
                _DISHES_BY_REST_CACHE[rid] = (now, items)
                result[rid] = items

    return result
