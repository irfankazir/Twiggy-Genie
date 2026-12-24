"""REST API endpoints for Twiggy Genie's AI-Powered Recommendation Engine."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.app.api.deps import get_current_user, get_optional_user
from backend.app.core.eta import get_city_coords
from backend.app.database.session import get_db
from backend.app.models.models import User, UserFeedback, UserProfile
from backend.app.services import recommendation_service

router = APIRouter(prefix="/api/recommendations", tags=["Recommendations"])


def _guest_profile(city: str = "Bengaluru") -> UserProfile:
    lat, lng = get_city_coords(city)
    return UserProfile(
        user_id="guest",
        full_name="Guest",
        address=f"City Center, {city}",
        city=city,
        lat=lat,
        lng=lng,
        diet="veg",
        allergens=[],
        default_budget=500.0,
    )


class FeedbackRequest(BaseModel):
    target_type: str = Field(..., description="dish or restaurant")
    target_id: str = Field(..., min_length=2, max_length=32)
    feedback: str = Field(..., description="like | dislike | favorite | clear")


class ViewRequest(BaseModel):
    target_type: str
    target_id: str = Field(..., min_length=2, max_length=32)


@router.get("/restaurants")
def get_restaurant_recommendations(
    city: Optional[str] = Query(default=None),
    cuisine: Optional[str] = Query(default=None),
    max_price: Optional[float] = Query(default=None, gt=0),
    max_eta_minutes: Optional[int] = Query(default=None, gt=0),
    limit: int = Query(default=6, ge=1, le=30),
    auth: Optional[tuple[User, UserProfile]] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    profile = auth[1] if auth else _guest_profile(city or "Bengaluru")
    return recommendation_service.recommend_restaurants(
        db,
        profile,
        city=city,
        cuisine=cuisine,
        max_price=max_price,
        max_eta_minutes=max_eta_minutes,
        limit=limit,
    )


@router.get("/dishes")
def get_dish_recommendations(
    city: Optional[str] = Query(default=None),
    cuisine: Optional[str] = Query(default=None),
    max_price: Optional[float] = Query(default=None, gt=0),
    min_spice: Optional[int] = Query(default=None, ge=0, le=5),
    max_spice: Optional[int] = Query(default=None, ge=0, le=5),
    query: Optional[str] = Query(default=None),
    limit: int = Query(default=8, ge=1, le=40),
    auth: Optional[tuple[User, UserProfile]] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    profile = auth[1] if auth else _guest_profile(city or "Bengaluru")
    return recommendation_service.recommend_dishes(
        db,
        profile,
        city=city,
        cuisine=cuisine,
        max_price=max_price,
        min_spice=min_spice,
        max_spice=max_spice,
        query=query,
        limit=limit,
    )


@router.get("/trending")
def get_trending(
    city: Optional[str] = Query(default=None),
    limit: int = Query(default=6, ge=1, le=20),
    auth: Optional[tuple[User, UserProfile]] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    profile = auth[1] if auth else _guest_profile(city or "Bengaluru")
    return recommendation_service.get_trending_sections(db, profile, limit=limit)


@router.get("/similar/{dish_id}")
def get_similar(
    dish_id: str,
    limit: int = Query(default=6, ge=1, le=20),
    auth: Optional[tuple[User, UserProfile]] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    profile = auth[1] if auth else _guest_profile()
    res = recommendation_service.get_similar_dishes(db, profile, dish_id, limit=limit)
    if not res.get("ok"):
        raise HTTPException(status_code=404, detail=res.get("message", "Dish not found."))
    return res


@router.post("/feedback")
def submit_feedback(
    payload: FeedbackRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return recommendation_service.upsert_feedback(
            db, auth[0].id, payload.target_type, payload.target_id, payload.feedback
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/feedback")
def list_feedback(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = db.query(UserFeedback).filter(UserFeedback.user_id == auth[0].id).all()
    return [
        {"target_type": r.target_type, "target_id": r.target_id, "feedback": r.feedback}
        for r in rows
    ]


@router.post("/view")
def log_view(
    payload: ViewRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return recommendation_service.record_view(
            db, auth[0].id, payload.target_type, payload.target_id
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
