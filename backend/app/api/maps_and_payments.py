"""REST endpoints for Saved Addresses, Map Geocoding/Routing, Tracking Map, and Payments."""
from __future__ import annotations

import json
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.app.api.deps import get_current_user, get_optional_user
from backend.app.core.config import get_settings
from backend.app.core.eta import get_city_coords
from backend.app.core.security import generate_id, utcnow
from backend.app.database.session import get_db
from backend.app.models.models import Order, Payment, Restaurant, SavedAddress, User, UserProfile
from backend.app.services import map_service, payment_service
from backend.app.services.commerce import CommerceError

router = APIRouter(prefix="/api", tags=["Maps, Addresses & Payments"])


def _err(exc: CommerceError):
    raise HTTPException(
        status_code=exc.status_code,
        detail={"code": exc.code, "message": exc.message, "details": exc.details},
    )


# ---------- Schemas ----------

class AddressCreate(BaseModel):
    label: str = Field(default="Home", min_length=1, max_length=64)
    address_line: str = Field(min_length=5, max_length=500)
    city: str = Field(min_length=2, max_length=80)
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    is_default: bool = False


class AddressUpdate(BaseModel):
    label: Optional[str] = Field(default=None, min_length=1, max_length=64)
    address_line: Optional[str] = Field(default=None, min_length=5, max_length=500)
    city: Optional[str] = Field(default=None, min_length=2, max_length=80)
    lat: Optional[float] = Field(default=None, ge=-90, le=90)
    lng: Optional[float] = Field(default=None, ge=-180, le=180)
    is_default: Optional[bool] = None


class CreatePaymentOrderReq(BaseModel):
    confirmation_id: str
    payment_method: str
    idempotency_key: Optional[str] = None
    high_value_acknowledged: bool = False


class VerifyPaymentReq(BaseModel):
    payment_id: str
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str
    high_value_acknowledged: bool = False


class CodConfirmReq(BaseModel):
    confirmation_id: str
    high_value_acknowledged: bool = False
    idempotency_key: Optional[str] = None


class FailPaymentReq(BaseModel):
    reason: str = "Payment cancelled or failed by user"


def _serialize_address(a: SavedAddress) -> dict:
    return {
        "id": a.id,
        "label": a.label,
        "address_line": a.address_line,
        "city": a.city,
        "lat": round(float(a.lat), 6),
        "lng": round(float(a.lng), 6),
        "is_default": bool(a.is_default),
        "created_at": a.created_at,
        "updated_at": a.updated_at,
    }


def _apply_default_to_profile(db: Session, profile: UserProfile, addr: SavedAddress) -> None:
    profile.address = addr.address_line
    profile.city = addr.city
    profile.lat = float(addr.lat)
    profile.lng = float(addr.lng)
    db.query(SavedAddress).filter(
        SavedAddress.user_id == profile.user_id,
        SavedAddress.id != addr.id,
    ).update({"is_default": False}, synchronize_session=False)
    addr.is_default = True


# ---------- Saved Addresses ----------

@router.get("/addresses")
def list_addresses(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _, profile = auth
    rows = (
        db.query(SavedAddress)
        .filter(SavedAddress.user_id == profile.user_id)
        .order_by(SavedAddress.is_default.desc(), SavedAddress.created_at.desc())
        .all()
    )
    return [_serialize_address(a) for a in rows]


@router.post("/addresses", status_code=201)
def create_address(
    payload: AddressCreate,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _, profile = auth
    addr = SavedAddress(
        id=generate_id("ADDR"),
        user_id=profile.user_id,
        label=payload.label.strip(),
        address_line=payload.address_line.strip(),
        city=payload.city.strip(),
        lat=float(payload.lat),
        lng=float(payload.lng),
        is_default=payload.is_default,
    )
    db.add(addr)
    db.flush()
    existing_count = db.query(SavedAddress).filter(SavedAddress.user_id == profile.user_id).count()
    if payload.is_default or existing_count == 1:
        _apply_default_to_profile(db, profile, addr)
    db.commit()
    db.refresh(addr)
    return _serialize_address(addr)


@router.patch("/addresses/{address_id}")
def update_address(
    address_id: str,
    payload: AddressUpdate,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _, profile = auth
    addr = db.query(SavedAddress).filter(SavedAddress.id == address_id).first()
    if not addr or addr.user_id != profile.user_id:
        raise HTTPException(status_code=404, detail="Address not found.")
    if payload.label is not None:
        addr.label = payload.label.strip()
    if payload.address_line is not None:
        addr.address_line = payload.address_line.strip()
    if payload.city is not None:
        addr.city = payload.city.strip()
    if payload.lat is not None:
        addr.lat = float(payload.lat)
    if payload.lng is not None:
        addr.lng = float(payload.lng)
    if payload.is_default:
        _apply_default_to_profile(db, profile, addr)
    addr.updated_at = utcnow()
    db.commit()
    db.refresh(addr)
    return _serialize_address(addr)


@router.post("/addresses/{address_id}/set-default")
def set_default_address(
    address_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _, profile = auth
    addr = db.query(SavedAddress).filter(SavedAddress.id == address_id).first()
    if not addr or addr.user_id != profile.user_id:
        raise HTTPException(status_code=404, detail="Address not found.")
    _apply_default_to_profile(db, profile, addr)
    addr.updated_at = utcnow()
    db.commit()
    db.refresh(addr)
    return _serialize_address(addr)


@router.delete("/addresses/{address_id}")
def delete_address(
    address_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _, profile = auth
    addr = db.query(SavedAddress).filter(SavedAddress.id == address_id).first()
    if not addr or addr.user_id != profile.user_id:
        raise HTTPException(status_code=404, detail="Address not found.")
    db.delete(addr)
    db.commit()
    return {"deleted": True}


# ---------- Maps, Geocoding & Routing ----------

@router.get("/maps/geocode")
async def geocode_endpoint(
    q: str = Query(..., min_length=3, max_length=200),
    city: Optional[str] = Query(default=None),
    limit: int = Query(default=5, ge=1, le=8),
):
    return await map_service.geocode_address(q, city=city, limit=limit)


@router.get("/maps/route")
async def route_endpoint(
    restaurant_id: str = Query(...),
    lat: Optional[float] = Query(default=None, ge=-90, le=90),
    lng: Optional[float] = Query(default=None, ge=-180, le=180),
    auth: Optional[tuple[User, UserProfile]] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    rest = db.query(Restaurant).filter(Restaurant.id == restaurant_id.strip().upper()).first()
    if not rest:
        raise HTTPException(status_code=404, detail=f"Restaurant '{restaurant_id}' not found.")

    if lat is not None and lng is not None:
        dest_lat, dest_lng = float(lat), float(lng)
        dest_label = "Selected delivery address"
    elif auth:
        dest_lat, dest_lng = float(auth[1].lat), float(auth[1].lng)
        dest_label = auth[1].address
    else:
        dest_lat, dest_lng = get_city_coords(rest.city)
        dest_label = f"City Center, {rest.city}"

    route = await map_service.compute_route(rest.lat, rest.lng, dest_lat, dest_lng)
    return {
        "restaurant": {
            "id": rest.id,
            "name": rest.name,
            "city": rest.city,
            "lat": rest.lat,
            "lng": rest.lng,
            "directions_url": f"https://www.google.com/maps/dir/?api=1&destination={rest.lat},{rest.lng}",
        },
        "destination": {
            "label": dest_label,
            "lat": dest_lat,
            "lng": dest_lng,
        },
        **route,
    }


@router.get("/orders/{order_id}/tracking-map")
async def order_tracking_map(
    order_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _, profile = auth
    order = db.query(Order).filter(Order.id == order_id.strip().upper()).first()
    if not order or order.user_id != profile.user_id:
        raise HTTPException(status_code=404, detail="Order not found.")
    rest = db.query(Restaurant).filter(Restaurant.id == order.restaurant_id).first()
    if not rest:
        raise HTTPException(status_code=404, detail="Restaurant coordinates not found.")

    route = await map_service.compute_route(rest.lat, rest.lng, profile.lat, profile.lng)
    rider = map_service.simulated_rider_position(route["polyline"], order.status)
    remaining_km = None
    if rider and route.get("distance_km") is not None:
        remaining_km = round(float(route["distance_km"]) * (1.0 - rider["progress_percent"] / 100.0), 2)

    return {
        "order_id": order.id,
        "status": order.status,
        "eta_minutes": order.eta_minutes,
        "restaurant": {
            "id": rest.id,
            "name": rest.name,
            "city": rest.city,
            "lat": rest.lat,
            "lng": rest.lng,
            "directions_url": f"https://www.google.com/maps/dir/?api=1&destination={rest.lat},{rest.lng}",
        },
        "destination": {
            "label": order.delivery_address,
            "lat": profile.lat,
            "lng": profile.lng,
        },
        "distance_remaining_km": remaining_km,
        "rider": rider,
        "simulated_tracking": True,
        **route,
    }


# ---------- Payments ----------

@router.get("/payments/config")
def payment_config():
    return payment_service.get_public_payment_config()


@router.get("/payments")
def list_payments(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return payment_service.list_user_payments(db, auth[1])


@router.get("/payments/{payment_id}")
def get_payment(
    payment_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return payment_service.get_user_payment(db, auth[1], payment_id)
    except CommerceError as exc:
        _err(exc)


@router.post("/payments/create-order")
def create_payment_order_endpoint(
    payload: CreatePaymentOrderReq,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return payment_service.create_payment_order(
            db,
            auth[1],
            confirmation_id=payload.confirmation_id,
            payment_method=payload.payment_method,
            idempotency_key=payload.idempotency_key,
            high_value_acknowledged=payload.high_value_acknowledged,
        )
    except CommerceError as exc:
        _err(exc)


@router.post("/payments/verify")
def verify_payment_endpoint(
    payload: VerifyPaymentReq,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return payment_service.verify_and_finalize_payment(
            db,
            auth[1],
            payment_id=payload.payment_id,
            razorpay_order_id=payload.razorpay_order_id,
            razorpay_payment_id=payload.razorpay_payment_id,
            razorpay_signature=payload.razorpay_signature,
            high_value_acknowledged=payload.high_value_acknowledged,
        )
    except CommerceError as exc:
        _err(exc)


@router.post("/payments/cod/confirm")
def confirm_cod_endpoint(
    payload: CodConfirmReq,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return payment_service.confirm_cod_payment(
            db,
            auth[1],
            confirmation_id=payload.confirmation_id,
            high_value_acknowledged=payload.high_value_acknowledged,
            idempotency_key=payload.idempotency_key,
        )
    except CommerceError as exc:
        _err(exc)


@router.post("/payments/{payment_id}/fail")
def fail_payment_endpoint(
    payment_id: str,
    payload: FailPaymentReq,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return payment_service.mark_payment_failed(db, auth[1], payment_id, payload.reason)
    except CommerceError as exc:
        _err(exc)


@router.post("/payments/webhook")
async def razorpay_webhook(request: Request, db: Session = Depends(get_db)):
    secret = get_settings().RAZORPAY_WEBHOOK_SECRET.strip()
    if not secret:
        raise HTTPException(status_code=503, detail="Webhook secret is not configured.")
    raw_body = await request.body()
    sig = request.headers.get("X-Razorpay-Signature", "")
    if not payment_service.verify_webhook_signature(raw_body, sig, secret):
        raise HTTPException(status_code=400, detail="Invalid webhook signature.")

    try:
        event = json.loads(raw_body.decode("utf-8"))
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON payload.")

    evt_type = event.get("event", "")
    entity = (((event.get("payload") or {}).get("payment") or {}).get("entity") or {})
    rzp_order_id = entity.get("order_id")
    rzp_payment_id = entity.get("id")

    if rzp_order_id:
        pay = db.query(Payment).filter(Payment.gateway_order_id == rzp_order_id).first()
        if pay:
            if evt_type in ("payment.captured", "order.paid"):
                pay.status = "SUCCESS"
                pay.signature_verified = True
                if rzp_payment_id:
                    pay.gateway_payment_id = rzp_payment_id
            elif evt_type == "payment.failed":
                if pay.status != "SUCCESS":
                    pay.status = "FAILED"
                    pay.failure_reason = entity.get("error_description") or "Payment failed"
            elif evt_type == "refund.processed":
                pay.status = "REFUNDED"
            pay.updated_at = utcnow()
            db.commit()

    return {"received": True, "event": evt_type}
