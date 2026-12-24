"""REST API endpoints for Coupons, Offers, Loyalty Rewards & Admin Coupon Management."""
from __future__ import annotations

from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.app.api.deps import get_current_user
from backend.app.database.session import get_db
from backend.app.models.models import Restaurant, User, UserProfile
from backend.app.services.commerce import (
    CommerceError,
    get_or_create_cart,
    invalidate_user_confirmations,
    serialize_cart,
)
from backend.app.services import coupon_loyalty_service as svc

router = APIRouter(tags=["Coupons & Loyalty"])


def _raise(err: CommerceError):
    raise HTTPException(status_code=err.status_code, detail={"code": err.code, "message": err.message})


def _require_admin(auth: tuple[User, UserProfile] = Depends(get_current_user)) -> tuple[User, UserProfile]:
    user, profile = auth
    if not svc.is_admin_user(user):
        raise HTTPException(status_code=403, detail="Admin access required.")
    return user, profile


class CouponCodeRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=48)


class RedeemPointsRequest(BaseModel):
    points: int = Field(..., ge=0)


class AdminCouponCreate(BaseModel):
    code: str = Field(..., min_length=2, max_length=48)
    description: str = Field(..., min_length=3, max_length=300)
    discount_type: str = Field(..., pattern="^(percentage|fixed|free_delivery|first_order)$")
    discount_value: float = Field(default=0.0, ge=0.0)
    minimum_order_amount: float = Field(default=0.0, ge=0.0)
    maximum_discount: Optional[float] = Field(default=None, ge=0.0)
    usage_limit: Optional[int] = Field(default=None, ge=1)
    per_user_limit: int = Field(default=1, ge=1)
    applicable_restaurant_ids: List[str] = Field(default_factory=list)
    applicable_cuisines: List[str] = Field(default_factory=list)
    start_date: Optional[datetime] = None
    expiry_date: Optional[datetime] = None
    is_active: bool = True


class AdminCouponUpdate(BaseModel):
    description: Optional[str] = Field(default=None, min_length=3, max_length=300)
    discount_type: Optional[str] = Field(default=None, pattern="^(percentage|fixed|free_delivery|first_order)$")
    discount_value: Optional[float] = Field(default=None, ge=0.0)
    minimum_order_amount: Optional[float] = Field(default=None, ge=0.0)
    maximum_discount: Optional[float] = Field(default=None, ge=0.0)
    usage_limit: Optional[int] = Field(default=None, ge=1)
    per_user_limit: Optional[int] = Field(default=None, ge=1)
    applicable_restaurant_ids: Optional[List[str]] = None
    applicable_cuisines: Optional[List[str]] = None
    start_date: Optional[datetime] = None
    expiry_date: Optional[datetime] = None
    is_active: Optional[bool] = None


# ---------- Public / Customer Coupons ----------

@router.get("/api/coupons")
def api_list_coupons(
    restaurant_id: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    return {"coupons": svc.list_public_coupons(db, restaurant_id=restaurant_id)}


@router.post("/api/coupons/validate")
def api_validate_coupon(
    body: CouponCodeRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    cart = get_or_create_cart(db, profile.user_id)
    cart_data = serialize_cart(db, profile, cart)
    rest = db.query(Restaurant).filter(Restaurant.id == cart.restaurant_id).first() if cart.restaurant_id else None
    try:
        coupon, discount = svc.validate_coupon_for_cart(
            db,
            profile.user_id,
            body.code,
            restaurant_id=cart.restaurant_id,
            cuisine=rest.cuisine if rest else None,
            subtotal=cart_data["subtotal"],
            delivery_fee=cart_data["delivery_fee"],
        )
        return {"valid": True, "coupon": svc.serialize_coupon(coupon), "discount_amount": discount}
    except CommerceError as e:
        _raise(e)


@router.post("/api/coupons/apply")
def api_apply_coupon(
    body: CouponCodeRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    cart = get_or_create_cart(db, profile.user_id)
    cart_data = serialize_cart(db, profile, cart)
    if not cart_data["items"]:
        raise HTTPException(status_code=400, detail={"code": "empty_cart", "message": "Add items to your cart first."})
    rest = db.query(Restaurant).filter(Restaurant.id == cart.restaurant_id).first() if cart.restaurant_id else None
    try:
        coupon, discount = svc.validate_coupon_for_cart(
            db,
            profile.user_id,
            body.code,
            restaurant_id=cart.restaurant_id,
            cuisine=rest.cuisine if rest else None,
            subtotal=cart_data["subtotal"],
            delivery_fee=cart_data["delivery_fee"],
        )
        cart.applied_coupon_code = coupon.code
        invalidate_user_confirmations(db, profile.user_id)
        db.commit()
        db.refresh(cart)
        return {
            "applied": True,
            "coupon_code": coupon.code,
            "discount_amount": discount,
            "cart": serialize_cart(db, profile, cart),
        }
    except CommerceError as e:
        _raise(e)


@router.delete("/api/coupons/remove")
def api_remove_coupon(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    cart = get_or_create_cart(db, profile.user_id)
    cart.applied_coupon_code = None
    invalidate_user_confirmations(db, profile.user_id)
    db.commit()
    db.refresh(cart)
    return {"removed": True, "cart": serialize_cart(db, profile, cart)}


# ---------- Loyalty Rewards ----------

@router.get("/api/loyalty/balance")
def api_loyalty_balance(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    return svc.get_loyalty_balance_payload(db, profile.user_id)


@router.get("/api/loyalty/transactions")
def api_loyalty_transactions(
    limit: int = Query(default=30, ge=1, le=100),
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    return {"transactions": svc.list_loyalty_transactions(db, profile.user_id, limit=limit)}


@router.post("/api/loyalty/redeem")
def api_redeem_loyalty(
    body: RedeemPointsRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    cart = get_or_create_cart(db, profile.user_id)
    if body.points == 0:
        cart.applied_loyalty_points = 0
        invalidate_user_confirmations(db, profile.user_id)
        db.commit()
        db.refresh(cart)
        return {"redeemed_points": 0, "loyalty_discount": 0.0, "cart": serialize_cart(db, profile, cart)}

    cart_data = serialize_cart(db, profile, cart)
    if not cart_data["items"]:
        raise HTTPException(status_code=400, detail={"code": "empty_cart", "message": "Add items to your cart first."})
    acct = svc.get_or_create_loyalty_account(db, profile.user_id)
    gross = (
        cart_data["subtotal"]
        + cart_data["delivery_fee"]
        + cart_data["platform_fee"]
        + cart_data["taxes"]
        - cart_data.get("coupon_discount", 0.0)
    )
    try:
        used_pts, disc = svc.compute_loyalty_discount(body.points, acct.points_balance, gross)
        cart.applied_loyalty_points = used_pts
        invalidate_user_confirmations(db, profile.user_id)
        db.commit()
        db.refresh(cart)
        return {
            "redeemed_points": used_pts,
            "loyalty_discount": disc,
            "cart": serialize_cart(db, profile, cart),
        }
    except CommerceError as e:
        _raise(e)


# ---------- Admin Coupon Management ----------

@router.get("/api/admin/coupons")
def api_admin_list_coupons(
    _admin: tuple[User, UserProfile] = Depends(_require_admin),
    db: Session = Depends(get_db),
):
    return {"coupons": svc.admin_list_coupons(db)}


@router.post("/api/admin/coupons", status_code=201)
def api_admin_create_coupon(
    body: AdminCouponCreate,
    _admin: tuple[User, UserProfile] = Depends(_require_admin),
    db: Session = Depends(get_db),
):
    try:
        return svc.admin_create_coupon(db, body.model_dump())
    except CommerceError as e:
        _raise(e)


@router.put("/api/admin/coupons/{coupon_id}")
def api_admin_update_coupon(
    coupon_id: str,
    body: AdminCouponUpdate,
    _admin: tuple[User, UserProfile] = Depends(_require_admin),
    db: Session = Depends(get_db),
):
    try:
        return svc.admin_update_coupon(db, coupon_id, body.model_dump(exclude_none=True))
    except CommerceError as e:
        _raise(e)
