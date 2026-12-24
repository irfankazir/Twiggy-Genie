"""REST API endpoints for Dietary Preferences, Allergen Management, and Food Safety Validation."""
from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from backend.app.api.deps import get_current_user
from backend.app.core.images import get_dish_image_meta
from backend.app.core.safety import (
    CORE_ALLERGENS,
    normalize_allergens,
    normalize_diet,
    validate_dish_for_user,
)
from backend.app.core.security import generate_id
from backend.app.database.session import get_db
from backend.app.models.models import Dish, Restaurant, User, UserAllergen, UserProfile
from backend.app.services.catalog_cache import get_all_restaurants_cached, get_dishes_for_restaurants_cached
from backend.app.services.commerce import invalidate_user_confirmations

router = APIRouter(prefix="/api", tags=["Preferences & Food Safety"])

DIET_CATALOG = [
    {"id": "veg", "label": "Vegetarian", "description": "Plant-based and dairy; no meat, fish, or eggs."},
    {"id": "jain", "label": "Jain", "description": "Strictly dishes explicitly marked Jain-friendly."},
    {"id": "vegan", "label": "Vegan", "description": "Strictly plant-based; no meat, fish, eggs, or dairy."},
    {"id": "eggetarian", "label": "Eggetarian", "description": "Vegetarian dishes plus egg-based options."},
    {"id": "nonveg", "label": "Non-Vegetarian", "description": "All cuisines permitted, subject to allergen safety."},
]

ALLERGEN_CATALOG = [
    {"id": "peanut", "label": "Peanuts"},
    {"id": "tree_nut", "label": "Tree nuts"},
    {"id": "dairy", "label": "Dairy"},
    {"id": "gluten", "label": "Gluten"},
    {"id": "soy", "label": "Soy"},
    {"id": "egg", "label": "Eggs"},
    {"id": "shellfish", "label": "Shellfish"},
    {"id": "fish", "label": "Fish"},
    {"id": "sesame", "label": "Sesame"},
    {"id": "mustard", "label": "Mustard"},
]


class PreferencesUpdate(BaseModel):
    diet: Optional[str] = None
    allergens: Optional[List[str]] = None
    other_allergens: Optional[List[str]] = None
    dietary_notes: Optional[str] = Field(default=None, max_length=500)
    default_budget: Optional[float] = Field(default=None, gt=0, le=50000)

    @field_validator("diet")
    @classmethod
    def _val_diet(cls, v: Optional[str]) -> Optional[str]:
        return normalize_diet(v) if v is not None else None

    @field_validator("allergens", "other_allergens")
    @classmethod
    def _val_all(cls, v: Optional[List[str]]) -> Optional[List[str]]:
        return normalize_allergens(v) if v is not None else None


class AllergensUpdate(BaseModel):
    allergens: List[str] = Field(default_factory=list)
    other_allergens: List[str] = Field(default_factory=list)

    @field_validator("allergens", "other_allergens")
    @classmethod
    def _val_all(cls, v: List[str]) -> List[str]:
        return normalize_allergens(v)


class ValidateDishesRequest(BaseModel):
    dish_ids: List[str] = Field(..., min_length=1, max_length=50)


def _sync_user_allergens(db: Session, user_id: str, core: List[str], custom: List[str]) -> None:
    db.query(UserAllergen).filter(UserAllergen.user_id == user_id).delete()
    seen = set()
    for a in core:
        if a not in seen:
            seen.add(a)
            db.add(UserAllergen(id=generate_id("UA"), user_id=user_id, allergen=a, is_custom=False))
    for a in custom:
        if a not in seen:
            seen.add(a)
            db.add(UserAllergen(id=generate_id("UA"), user_id=user_id, allergen=a, is_custom=a not in CORE_ALLERGENS))


def _serialize_prefs(profile: UserProfile) -> dict:
    return {
        "user_id": profile.user_id,
        "diet": profile.diet,
        "allergens": list(profile.allergens or []),
        "other_allergens": list(getattr(profile, "other_allergens", None) or []),
        "dietary_notes": getattr(profile, "dietary_notes", "") or "",
        "default_budget": float(profile.default_budget),
        "diet_catalog": DIET_CATALOG,
        "allergen_catalog": ALLERGEN_CATALOG,
    }


@router.get("/preferences")
def get_preferences(auth: tuple[User, UserProfile] = Depends(get_current_user)):
    return _serialize_prefs(auth[1])


@router.put("/preferences")
def update_preferences(
    payload: PreferencesUpdate,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user, profile = auth
    if payload.diet is not None:
        profile.diet = payload.diet
    if payload.allergens is not None:
        profile.allergens = payload.allergens
    if payload.other_allergens is not None:
        profile.other_allergens = payload.other_allergens
    if payload.dietary_notes is not None:
        profile.dietary_notes = payload.dietary_notes.strip()
    if payload.default_budget is not None:
        profile.default_budget = float(payload.default_budget)

    _sync_user_allergens(
        db,
        user.id,
        list(profile.allergens or []),
        list(getattr(profile, "other_allergens", None) or []),
    )
    # Changing restrictions must invalidate pending order confirmations so stale carts cannot bypass safety
    invalidate_user_confirmations(db, user.id)
    db.commit()
    db.refresh(profile)
    return _serialize_prefs(profile)


@router.get("/preferences/allergens")
def get_allergens(auth: tuple[User, UserProfile] = Depends(get_current_user)):
    _, profile = auth
    return {
        "allergens": list(profile.allergens or []),
        "other_allergens": list(getattr(profile, "other_allergens", None) or []),
        "catalog": ALLERGEN_CATALOG,
    }


@router.put("/preferences/allergens")
def update_allergens(
    payload: AllergensUpdate,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user, profile = auth
    profile.allergens = payload.allergens
    profile.other_allergens = payload.other_allergens
    _sync_user_allergens(db, user.id, payload.allergens, payload.other_allergens)
    invalidate_user_confirmations(db, user.id)
    db.commit()
    db.refresh(profile)
    return {
        "allergens": list(profile.allergens or []),
        "other_allergens": list(profile.other_allergens or []),
        "catalog": ALLERGEN_CATALOG,
    }


@router.post("/food-safety/validate")
def validate_dishes_endpoint(
    payload: ValidateDishesRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _, profile = auth
    other = list(getattr(profile, "other_allergens", None) or [])
    results = []

    for raw_id in payload.dish_ids:
        did = raw_id.strip().upper()
        dish = db.query(Dish).filter(Dish.id == did).first()
        if not dish:
            results.append({"dish_id": did, "status": "UNKNOWN", "found": False, "message": "Dish not found."})
            continue
        rest = db.query(Restaurant).filter(Restaurant.id == dish.restaurant_id).first()
        val = validate_dish_for_user(
            profile.diet,
            profile.allergens,
            dish.veg_type,
            dish.jain_friendly,
            dish.allergens,
            dish_name=dish.name,
            other_allergens=other,
        )
        results.append(
            {
                "dish_id": dish.id,
                "dish_name": dish.name,
                "restaurant_id": dish.restaurant_id,
                "restaurant_name": rest.name if rest else None,
                "restaurant_open": bool(rest.is_open) if rest else False,
                "veg_type": dish.veg_type,
                "jain_friendly": bool(dish.jain_friendly),
                "allergens": list(dish.allergens) if dish.allergens is not None else None,
                "found": True,
                "metadata_note": "Dataset provides structured allergen tags; cross-contact is not certified by restaurants.",
                **val,
            }
        )

    return {
        "user_diet": profile.diet,
        "user_allergens": list(profile.allergens or []),
        "other_allergens": other,
        "results": results,
    }


@router.get("/food-safety/alternatives/{dish_id}")
def get_safe_alternatives(
    dish_id: str,
    limit: int = Query(default=6, ge=1, le=20),
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _, profile = auth
    other = list(getattr(profile, "other_allergens", None) or [])
    target = db.query(Dish).filter(Dish.id == dish_id.strip().upper()).first()
    if not target:
        raise HTTPException(status_code=404, detail=f"Dish '{dish_id}' not found.")

    all_rests = {r["id"]: r for r in get_all_restaurants_cached(db)}
    target_rest = all_rests.get(target.restaurant_id)
    dishes_map = get_dishes_for_restaurants_cached(db, list(all_rests.keys()))

    candidates = []
    for rid, dlist in dishes_map.items():
        r = all_rests[rid]
        if not r["is_open"]:
            continue
        if profile.city and r["city"].lower() != profile.city.lower():
            continue
        for d in dlist:
            if d["id"] == target.id:
                continue
            val = validate_dish_for_user(
                profile.diet,
                profile.allergens,
                d["veg_type"],
                d["jain_friendly"],
                d["allergens"],
                dish_name=d["name"],
                other_allergens=other,
            )
            if val["status"] != "SAFE":
                continue
            same_rest = rid == target.restaurant_id
            same_cuisine = target_rest is not None and r["cuisine"] == target_rest["cuisine"]
            score = (1.5 if same_rest else 0.0) + (1.0 if same_cuisine else 0.0) + (d["rating"] / 5.0)
            candidates.append(
                {
                    "id": d["id"],
                    "name": d["name"],
                    "restaurant_id": rid,
                    "restaurant_name": r["name"],
                    "cuisine": r["cuisine"],
                    "veg_type": d["veg_type"],
                    "jain_friendly": bool(d["jain_friendly"]),
                    "spice_level": d["spice_level"],
                    "price": round(float(d["price"]), 2),
                    "rating": round(float(d["rating"]), 1),
                    "allergens": list(d["allergens"]) if d["allergens"] is not None else [],
                    "status": "SAFE",
                    "score": round(score, 3),
                    **get_dish_image_meta(d["name"], d["veg_type"]),
                }
            )

    candidates.sort(key=lambda x: (-x["score"], -x["rating"], x["price"]))
    return {
        "reference_dish": {"id": target.id, "name": target.name},
        "user_diet": profile.diet,
        "user_allergens": list(profile.allergens or []),
        "alternatives": candidates[:limit],
    }
