"""Restaurant Reviews & Ratings service — strictly verified, no fabricated reviews.

Guarantees:
- Only authenticated users with a real DELIVERED order at the restaurant can submit a review.
- `is_verified_order=True` is set ONLY after backend verifies the completed Order ownership.
- Duplicate reviews for the same order are rejected (unique DB constraint + API check).
- Privacy-safe display names (never exposes email, address, or user_id).
- Basic spam protection (min/max length + max 5 reviews/hour per user).
- One helpful vote per user per review; self-voting blocked.
"""
from __future__ import annotations

from datetime import timedelta
from typing import Dict, List, Optional

from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.core.security import generate_id, utcnow
from backend.app.models.models import (
    Order,
    Restaurant,
    RestaurantReview,
    ReviewHelpfulVote,
    UserProfile,
)
from backend.app.services.commerce import CommerceError


def _safe_display_name(profile: UserProfile | None) -> str:
    if not profile or not profile.full_name:
        return "Twiggy Diner"
    import re
    words = [w for w in re.findall(r"[A-Za-z][A-Za-z'-]*", profile.full_name)]
    if not words:
        return "Twiggy Diner"
    if len(words) == 1:
        return words[0][:24]
    return f"{words[0][:20]} {words[-1][0].upper()}."


def _validate_optional_rating(val: Optional[int], label: str) -> Optional[int]:
    if val is None:
        return None
    if not isinstance(val, int) or val < 1 or val > 5:
        raise CommerceError(f"{label} must be between 1 and 5.", code="invalid_rating", status_code=400)
    return val


def _validate_review_text(text: str) -> str:
    cleaned = (text or "").strip()
    if len(cleaned) < 5:
        raise CommerceError("Review text must be at least 5 characters.", code="review_too_short", status_code=400)
    if len(cleaned) > 1500:
        raise CommerceError("Review text must be 1,500 characters or fewer.", code="review_too_long", status_code=400)
    return cleaned


def get_rating_summary(db: Session, restaurant_id: str) -> dict:
    rid = restaurant_id.strip().upper()
    rest = db.query(Restaurant).filter(Restaurant.id == rid).first()
    if not rest:
        raise CommerceError(f"Restaurant '{restaurant_id}' not found.", code="restaurant_not_found", status_code=404)

    rows = (
        db.query(RestaurantReview)
        .filter(RestaurantReview.restaurant_id == rid, RestaurantReview.is_hidden.is_(False))
        .all()
    )
    total = len(rows)
    counts = {5: 0, 4: 0, 3: 0, 2: 0, 1: 0}
    for r in rows:
        star = int(r.rating)
        if star in counts:
            counts[star] += 1

    avg_rating = round(sum(r.rating for r in rows) / total, 2) if total > 0 else None
    verified_count = sum(1 for r in rows if r.is_verified_order)

    def _avg_opt(attr: str) -> Optional[float]:
        vals = [getattr(r, attr) for r in rows if getattr(r, attr) is not None]
        return round(sum(vals) / len(vals), 2) if vals else None

    distribution = [
        {
            "star": s,
            "count": counts[s],
            "percentage": round((counts[s] / total) * 100, 1) if total > 0 else 0.0,
        }
        for s in (5, 4, 3, 2, 1)
    ]

    return {
        "restaurant_id": rid,
        "restaurant_name": rest.name,
        "average_rating": avg_rating,
        "dataset_rating": round(float(rest.rating), 1),
        "total_reviews": total,
        "verified_reviews": verified_count,
        "has_customer_reviews": total > 0,
        "low_sample_warning": 0 < total < 3,
        "food_quality_avg": _avg_opt("food_quality_rating"),
        "delivery_avg": _avg_opt("delivery_rating"),
        "service_avg": _avg_opt("service_rating"),
        "distribution": distribution,
    }


def get_rating_summaries_bulk(db: Session, restaurant_ids: List[str]) -> Dict[str, dict]:
    """Single-query aggregate of real customer review counts & averages."""
    if not restaurant_ids:
        return {}
    rows = (
        db.query(
            RestaurantReview.restaurant_id,
            func.count(RestaurantReview.id),
            func.avg(RestaurantReview.rating),
        )
        .filter(RestaurantReview.restaurant_id.in_(restaurant_ids))
        .group_by(RestaurantReview.restaurant_id)
        .all()
    )
    out: Dict[str, dict] = {}
    for rid, cnt, avg in rows:
        out[rid] = {
            "review_count": int(cnt or 0),
            "customer_rating": round(float(avg), 1) if avg is not None else None,
        }
    return out


def get_eligible_orders(db: Session, user_id: str, restaurant_id: str) -> List[dict]:
    rid = restaurant_id.strip().upper()
    delivered = (
        db.query(Order)
        .filter(
            Order.user_id == user_id,
            Order.restaurant_id == rid,
            Order.status == "DELIVERED",
        )
        .order_by(Order.created_at.desc())
        .all()
    )
    if not delivered:
        return []
    reviewed_ids = {
        r.order_id
        for r in db.query(RestaurantReview.order_id)
        .filter(RestaurantReview.user_id == user_id, RestaurantReview.restaurant_id == rid)
        .all()
        if r.order_id
    }
    return [
        {
            "order_id": o.id,
            "delivered_at": o.updated_at.isoformat() if o.updated_at else o.created_at.isoformat(),
            "total": round(float(o.total_amount), 2),
        }
        for o in delivered
        if o.id not in reviewed_ids
    ]


def serialize_review(
    r: RestaurantReview,
    *,
    display_name: str,
    helpful_count: int,
    voted_helpful: bool,
    is_mine: bool,
) -> dict:
    return {
        "review_id": r.id,
        "restaurant_id": r.restaurant_id,
        "order_id": r.order_id if is_mine else None,  # Privacy: only owner sees order ID
        "author_name": display_name,
        "rating": int(r.rating),
        "food_quality_rating": r.food_quality_rating,
        "delivery_rating": r.delivery_rating,
        "service_rating": r.service_rating,
        "review_text": r.review_text,
        "is_verified_order": bool(r.is_verified_order),
        "helpful_count": int(helpful_count),
        "voted_helpful_by_me": bool(voted_helpful),
        "is_mine": bool(is_mine),
        "created_at": r.created_at.isoformat() if r.created_at else utcnow().isoformat(),
        "updated_at": r.updated_at.isoformat() if r.updated_at else utcnow().isoformat(),
    }


def list_reviews(
    db: Session,
    restaurant_id: str,
    *,
    sort: str = "latest",
    star: Optional[int] = None,
    verified_only: bool = False,
    limit: int = 10,
    offset: int = 0,
    current_user_id: Optional[str] = None,
) -> dict:
    rid = restaurant_id.strip().upper()
    q = db.query(RestaurantReview).filter(
        RestaurantReview.restaurant_id == rid,
        RestaurantReview.is_hidden.is_(False),
    )
    if star is not None and 1 <= star <= 5:
        q = q.filter(RestaurantReview.rating == star)
    if verified_only:
        q = q.filter(RestaurantReview.is_verified_order.is_(True))

    all_matching = q.all()
    if not all_matching:
        return {"reviews": [], "total": 0, "limit": limit, "offset": offset}

    review_ids = [r.id for r in all_matching]
    vote_rows = (
        db.query(ReviewHelpfulVote.review_id, func.count(ReviewHelpfulVote.id))
        .filter(ReviewHelpfulVote.review_id.in_(review_ids))
        .group_by(ReviewHelpfulVote.review_id)
        .all()
    )
    helpful_map = {rv_id: int(cnt) for rv_id, cnt in vote_rows}

    my_votes: set[str] = set()
    if current_user_id:
        my_votes = {
            v.review_id
            for v in db.query(ReviewHelpfulVote.review_id)
            .filter(
                ReviewHelpfulVote.user_id == current_user_id,
                ReviewHelpfulVote.review_id.in_(review_ids),
            )
            .all()
        }

    # Sort
    sort_key = (sort or "latest").lower()
    if sort_key == "highest":
        all_matching.sort(key=lambda r: (-r.rating, -r.created_at.timestamp()))
    elif sort_key == "lowest":
        all_matching.sort(key=lambda r: (r.rating, -r.created_at.timestamp()))
    elif sort_key == "helpful":
        all_matching.sort(key=lambda r: (-helpful_map.get(r.id, 0), -r.created_at.timestamp()))
    else:
        all_matching.sort(key=lambda r: -r.created_at.timestamp())

    total = len(all_matching)
    page = all_matching[max(0, offset) : max(0, offset) + max(1, min(limit, 50))]

    user_ids = list({r.user_id for r in page})
    profiles = {
        p.user_id: p
        for p in db.query(UserProfile).filter(UserProfile.user_id.in_(user_ids)).all()
    }

    return {
        "reviews": [
            serialize_review(
                r,
                display_name=_safe_display_name(profiles.get(r.user_id)),
                helpful_count=helpful_map.get(r.id, 0),
                voted_helpful=r.id in my_votes,
                is_mine=bool(current_user_id and r.user_id == current_user_id),
            )
            for r in page
        ],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


def create_review(
    db: Session,
    user_id: str,
    restaurant_id: str,
    *,
    rating: int,
    review_text: str,
    order_id: Optional[str] = None,
    food_quality_rating: Optional[int] = None,
    delivery_rating: Optional[int] = None,
    service_rating: Optional[int] = None,
) -> dict:
    rid = restaurant_id.strip().upper()
    rest = db.query(Restaurant).filter(Restaurant.id == rid).first()
    if not rest:
        raise CommerceError(f"Restaurant '{restaurant_id}' not found.", code="restaurant_not_found", status_code=404)

    if not isinstance(rating, int) or rating < 1 or rating > 5:
        raise CommerceError("Star rating must be an integer between 1 and 5.", code="invalid_rating", status_code=400)

    fq = _validate_optional_rating(food_quality_rating, "Food quality rating")
    dr = _validate_optional_rating(delivery_rating, "Delivery rating")
    sr = _validate_optional_rating(service_rating, "Service rating")
    text = _validate_review_text(review_text)

    # Spam guard: max 5 reviews per hour per user
    one_hour_ago = utcnow() - timedelta(hours=1)
    recent_count = (
        db.query(RestaurantReview)
        .filter(RestaurantReview.user_id == user_id, RestaurantReview.created_at >= one_hour_ago)
        .count()
    )
    if recent_count >= 5:
        raise CommerceError(
            "Too many reviews submitted recently. Please try again later.",
            code="rate_limited",
            status_code=429,
        )

    # Verify customer has a completed (DELIVERED) order at this restaurant
    if order_id:
        order = (
            db.query(Order)
            .filter(
                Order.id == order_id.strip().upper(),
                Order.user_id == user_id,
                Order.restaurant_id == rid,
                Order.status == "DELIVERED",
            )
            .first()
        )
        if not order:
            raise CommerceError(
                "Only customers with a completed (DELIVERED) order from this restaurant can submit a review.",
                code="verified_order_required",
                status_code=403,
            )
        existing = (
            db.query(RestaurantReview)
            .filter(RestaurantReview.user_id == user_id, RestaurantReview.order_id == order.id)
            .first()
        )
        if existing:
            raise CommerceError(
                "You have already reviewed this order. Please edit your existing review instead.",
                code="duplicate_review",
                status_code=409,
            )
    else:
        eligible = get_eligible_orders(db, user_id, rid)
        if not eligible:
            raise CommerceError(
                "Only customers with a completed (DELIVERED) order from this restaurant can submit a review.",
                code="verified_order_required",
                status_code=403,
            )
        order = db.query(Order).filter(Order.id == eligible[0]["order_id"]).first()

    now = utcnow()
    review = RestaurantReview(
        id=generate_id("REV"),
        user_id=user_id,
        restaurant_id=rid,
        order_id=order.id if order else None,
        rating=rating,
        food_quality_rating=fq,
        delivery_rating=dr,
        service_rating=sr,
        review_text=text,
        is_verified_order=True,  # Verified above against real DELIVERED order
        created_at=now,
        updated_at=now,
    )
    db.add(review)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise CommerceError(
            "You have already reviewed this order. Edit your existing review instead.",
            code="duplicate_review",
            status_code=409,
        )
    db.refresh(review)

    profile = db.query(UserProfile).filter(UserProfile.user_id == user_id).first()
    return serialize_review(
        review,
        display_name=_safe_display_name(profile),
        helpful_count=0,
        voted_helpful=False,
        is_mine=True,
    )


def update_review(
    db: Session,
    user_id: str,
    review_id: str,
    *,
    rating: Optional[int] = None,
    review_text: Optional[str] = None,
    food_quality_rating: Optional[int] = None,
    delivery_rating: Optional[int] = None,
    service_rating: Optional[int] = None,
) -> dict:
    review = db.query(RestaurantReview).filter(RestaurantReview.id == review_id).first()
    if not review:
        raise CommerceError("Review not found.", code="review_not_found", status_code=404)
    if review.user_id != user_id:
        raise CommerceError("You can only edit your own reviews.", code="forbidden", status_code=403)

    if rating is not None:
        if not isinstance(rating, int) or rating < 1 or rating > 5:
            raise CommerceError("Star rating must be between 1 and 5.", code="invalid_rating", status_code=400)
        review.rating = rating
    if review_text is not None:
        review.review_text = _validate_review_text(review_text)
    if food_quality_rating is not None:
        review.food_quality_rating = _validate_optional_rating(food_quality_rating, "Food quality rating")
    if delivery_rating is not None:
        review.delivery_rating = _validate_optional_rating(delivery_rating, "Delivery rating")
    if service_rating is not None:
        review.service_rating = _validate_optional_rating(service_rating, "Service rating")

    review.updated_at = utcnow()
    db.commit()
    db.refresh(review)

    helpful_count = db.query(ReviewHelpfulVote).filter(ReviewHelpfulVote.review_id == review.id).count()
    profile = db.query(UserProfile).filter(UserProfile.user_id == user_id).first()
    return serialize_review(
        review,
        display_name=_safe_display_name(profile),
        helpful_count=helpful_count,
        voted_helpful=False,
        is_mine=True,
    )


def delete_review(db: Session, user_id: str, review_id: str) -> dict:
    review = db.query(RestaurantReview).filter(RestaurantReview.id == review_id).first()
    if not review:
        raise CommerceError("Review not found.", code="review_not_found", status_code=404)
    if review.user_id != user_id:
        raise CommerceError("You can only delete your own reviews.", code="forbidden", status_code=403)
    db.delete(review)
    db.commit()
    return {"deleted": True, "review_id": review_id}


def add_helpful_vote(db: Session, user_id: str, review_id: str) -> dict:
    review = db.query(RestaurantReview).filter(RestaurantReview.id == review_id).first()
    if not review:
        raise CommerceError("Review not found.", code="review_not_found", status_code=404)
    if review.user_id == user_id:
        raise CommerceError("You cannot vote on your own review.", code="self_vote_forbidden", status_code=400)

    existing = (
        db.query(ReviewHelpfulVote)
        .filter(ReviewHelpfulVote.user_id == user_id, ReviewHelpfulVote.review_id == review_id)
        .first()
    )
    if not existing:
        db.add(ReviewHelpfulVote(id=generate_id("RHV"), user_id=user_id, review_id=review_id))
        try:
            db.commit()
        except IntegrityError:
            db.rollback()

    count = db.query(ReviewHelpfulVote).filter(ReviewHelpfulVote.review_id == review_id).count()
    return {"review_id": review_id, "helpful_count": count, "voted_helpful_by_me": True}


def remove_helpful_vote(db: Session, user_id: str, review_id: str) -> dict:
    review = db.query(RestaurantReview).filter(RestaurantReview.id == review_id).first()
    if not review:
        raise CommerceError("Review not found.", code="review_not_found", status_code=404)

    db.query(ReviewHelpfulVote).filter(
        ReviewHelpfulVote.user_id == user_id,
        ReviewHelpfulVote.review_id == review_id,
    ).delete(synchronize_session=False)
    db.commit()

    count = db.query(ReviewHelpfulVote).filter(ReviewHelpfulVote.review_id == review_id).count()
    return {"review_id": review_id, "helpful_count": count, "voted_helpful_by_me": False}
