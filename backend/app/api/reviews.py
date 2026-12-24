"""REST API endpoints for Restaurant Reviews, Ratings & Helpful Votes."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.app.api.deps import get_current_user, get_optional_user
from backend.app.database.session import get_db
from backend.app.models.models import User, UserProfile
from backend.app.services.commerce import CommerceError
from backend.app.services import review_service

router = APIRouter(tags=["Reviews & Ratings"])


class ReviewCreateRequest(BaseModel):
    rating: int = Field(..., ge=1, le=5)
    review_text: str = Field(..., min_length=5, max_length=1500)
    order_id: Optional[str] = None
    food_quality_rating: Optional[int] = Field(default=None, ge=1, le=5)
    delivery_rating: Optional[int] = Field(default=None, ge=1, le=5)
    service_rating: Optional[int] = Field(default=None, ge=1, le=5)


class ReviewUpdateRequest(BaseModel):
    rating: Optional[int] = Field(default=None, ge=1, le=5)
    review_text: Optional[str] = Field(default=None, min_length=5, max_length=1500)
    food_quality_rating: Optional[int] = Field(default=None, ge=1, le=5)
    delivery_rating: Optional[int] = Field(default=None, ge=1, le=5)
    service_rating: Optional[int] = Field(default=None, ge=1, le=5)


def _raise(err: CommerceError):
    raise HTTPException(status_code=err.status_code, detail={"code": err.code, "message": err.message})


@router.get("/api/restaurants/{restaurant_id}/rating-summary")
def api_rating_summary(restaurant_id: str, db: Session = Depends(get_db)):
    try:
        return review_service.get_rating_summary(db, restaurant_id)
    except CommerceError as e:
        _raise(e)


@router.get("/api/restaurants/{restaurant_id}/review-eligibility")
def api_review_eligibility(
    restaurant_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    eligible = review_service.get_eligible_orders(db, profile.user_id, restaurant_id)
    return {"eligible": len(eligible) > 0, "eligible_orders": eligible}


@router.get("/api/restaurants/{restaurant_id}/reviews")
def api_list_reviews(
    restaurant_id: str,
    sort: str = Query(default="latest", pattern="^(latest|highest|lowest|helpful)$"),
    star: Optional[int] = Query(default=None, ge=1, le=5),
    verified_only: bool = Query(default=False),
    limit: int = Query(default=10, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    auth: Optional[tuple[User, UserProfile]] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    uid = auth[1].user_id if auth else None
    return review_service.list_reviews(
        db,
        restaurant_id,
        sort=sort,
        star=star,
        verified_only=verified_only,
        limit=limit,
        offset=offset,
        current_user_id=uid,
    )


@router.post("/api/restaurants/{restaurant_id}/reviews", status_code=201)
def api_create_review(
    restaurant_id: str,
    body: ReviewCreateRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    try:
        return review_service.create_review(
            db,
            profile.user_id,
            restaurant_id,
            rating=body.rating,
            review_text=body.review_text,
            order_id=body.order_id,
            food_quality_rating=body.food_quality_rating,
            delivery_rating=body.delivery_rating,
            service_rating=body.service_rating,
        )
    except CommerceError as e:
        _raise(e)


@router.put("/api/reviews/{review_id}")
def api_update_review(
    review_id: str,
    body: ReviewUpdateRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    try:
        return review_service.update_review(
            db,
            profile.user_id,
            review_id,
            rating=body.rating,
            review_text=body.review_text,
            food_quality_rating=body.food_quality_rating,
            delivery_rating=body.delivery_rating,
            service_rating=body.service_rating,
        )
    except CommerceError as e:
        _raise(e)


@router.delete("/api/reviews/{review_id}")
def api_delete_review(
    review_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    try:
        return review_service.delete_review(db, profile.user_id, review_id)
    except CommerceError as e:
        _raise(e)


@router.post("/api/reviews/{review_id}/helpful")
def api_add_helpful_vote(
    review_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    try:
        return review_service.add_helpful_vote(db, profile.user_id, review_id)
    except CommerceError as e:
        _raise(e)


@router.delete("/api/reviews/{review_id}/helpful")
def api_remove_helpful_vote(
    review_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    try:
        return review_service.remove_helpful_vote(db, profile.user_id, review_id)
    except CommerceError as e:
        _raise(e)
