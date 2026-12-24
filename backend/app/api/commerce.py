"""REST endpoints for Restaurants, Menus, Dishes, Cart, Orders, and Live Order SSE."""
from __future__ import annotations

import asyncio
import json
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.orm import Session
from sse_starlette.sse import EventSourceResponse

from backend.app.api.deps import get_current_user, get_optional_user
from backend.app.core.eta import get_city_coords
from backend.app.database.session import get_db
from backend.app.models.models import Restaurant, User, UserProfile
from backend.app.schemas.schemas import (
    AddToCartRequest,
    CartOut,
    DishOut,
    MenuResponse,
    OrderOut,
    OrderPreviewOut,
    PlaceOrderRequest,
    PreviewOrderRequest,
    RestaurantOut,
    UpdateCartItemRequest,
)
from backend.app.services import commerce, order_service
from backend.app.services.commerce import CommerceError
from backend.app.services.simulator import order_broker

router = APIRouter(prefix="/api", tags=["Commerce"])


def _handle_commerce_error(exc: CommerceError):
    raise HTTPException(
        status_code=exc.status_code,
        detail={"code": exc.code, "message": exc.message, "details": exc.details},
    )


def _guest_profile(city: str = "Bengaluru") -> UserProfile:
    lat, lng = get_city_coords(city)
    return UserProfile(
        user_id="guest",
        full_name="Guest",
        address=f"City Center, {city}",
        city=city,
        lat=lat,
        lng=lng,
        diet="nonveg",
        allergens=[],
        default_budget=1000.0,
    )


# ---------- Restaurants ----------

@router.get("/restaurants", response_model=List[RestaurantOut])
def list_restaurants(
    city: Optional[str] = Query(default=None),
    cuisine: Optional[str] = Query(default=None),
    diet: Optional[str] = Query(default=None),
    max_price: Optional[float] = Query(default=None, gt=0),
    min_rating: Optional[float] = Query(default=None, ge=0, le=5),
    max_eta_minutes: Optional[int] = Query(default=None, gt=0),
    query: Optional[str] = Query(default=None),
    min_spice: Optional[int] = Query(default=None, ge=0, le=5),
    max_spice: Optional[int] = Query(default=None, ge=0, le=5),
    include_closed: bool = Query(default=True),
    limit: int = Query(default=40, ge=1, le=120),
    offset: int = Query(default=0, ge=0),
    auth: Optional[tuple[User, UserProfile]] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    profile = auth[1] if auth else _guest_profile(city or "Bengaluru")
    try:
        return commerce.search_restaurants(
            db,
            profile,
            city=city if city is not None else (profile.city if auth else None),
            cuisine=cuisine,
            diet=diet,
            max_price=max_price,
            min_rating=min_rating,
            max_eta_minutes=max_eta_minutes,
            query=query,
            min_spice=min_spice,
            max_spice=max_spice,
            include_closed=include_closed,
            limit=limit,
            offset=offset,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/restaurants/meta")
def get_restaurant_metadata(db: Session = Depends(get_db)):
    cities = sorted({r[0] for r in db.query(Restaurant.city).distinct().all()})
    cuisines = sorted({r[0] for r in db.query(Restaurant.cuisine).distinct().all()})
    total = db.query(Restaurant).count()
    open_count = db.query(Restaurant).filter(Restaurant.is_open.is_(True)).count()
    return {
        "total_restaurants": total,
        "open_restaurants": open_count,
        "closed_restaurants": total - open_count,
        "cities": cities,
        "cuisines": cuisines,
    }


@router.get("/restaurants/{restaurant_id}", response_model=RestaurantOut)
def get_restaurant(
    restaurant_id: str,
    auth: Optional[tuple[User, UserProfile]] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    profile = auth[1] if auth else _guest_profile()
    try:
        return commerce.get_restaurant_detail(db, profile, restaurant_id)
    except CommerceError as exc:
        _handle_commerce_error(exc)


@router.get("/restaurants/{restaurant_id}/menu", response_model=MenuResponse)
def get_restaurant_menu(
    restaurant_id: str,
    veg_type: Optional[str] = Query(default=None),
    jain_only: bool = Query(default=False),
    min_spice: Optional[int] = Query(default=None, ge=0, le=5),
    max_spice: Optional[int] = Query(default=None, ge=0, le=5),
    max_price: Optional[float] = Query(default=None, gt=0),
    exclude_allergens: Optional[str] = Query(default=None, description="Comma-separated allergens"),
    include_unsafe: bool = Query(default=False),
    auth: Optional[tuple[User, UserProfile]] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    profile = auth[1] if auth else _guest_profile()
    excl = [a.strip() for a in exclude_allergens.split(",")] if exclude_allergens else None
    try:
        return commerce.get_menu(
            db,
            profile,
            restaurant_id,
            veg_type=veg_type,
            jain_only=jain_only,
            min_spice=min_spice,
            max_spice=max_spice,
            max_price=max_price,
            exclude_allergens=excl,
            include_unsafe=include_unsafe,
        )
    except CommerceError as exc:
        _handle_commerce_error(exc)


# ---------- Dishes ----------

@router.get("/dishes", response_model=List[DishOut])
def search_dishes_endpoint(
    query: Optional[str] = Query(default=None),
    city: Optional[str] = Query(default=None),
    cuisine: Optional[str] = Query(default=None),
    jain_only: bool = Query(default=False),
    min_spice: Optional[int] = Query(default=None, ge=0, le=5),
    max_spice: Optional[int] = Query(default=None, ge=0, le=5),
    max_price: Optional[float] = Query(default=None, gt=0),
    max_eta_minutes: Optional[int] = Query(default=None, gt=0),
    only_open: bool = Query(default=True),
    limit: int = Query(default=30, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    auth: Optional[tuple[User, UserProfile]] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    profile = auth[1] if auth else _guest_profile(city or "Bengaluru")
    return commerce.search_dishes(
        db,
        profile,
        query=query,
        city=city,
        cuisine=cuisine,
        jain_only=jain_only,
        min_spice=min_spice,
        max_spice=max_spice,
        max_price=max_price,
        max_eta_minutes=max_eta_minutes,
        only_open=only_open,
        limit=limit,
        offset=offset,
    )


# ---------- Cart ----------

@router.get("/cart", response_model=CartOut)
def get_cart(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return commerce.view_cart(db, auth[1])


@router.post("/cart/items")
def add_cart_item(
    payload: AddToCartRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return commerce.add_to_cart(
            db,
            auth[1],
            payload.dish_id,
            quantity=payload.quantity,
            replace_cart_if_different_restaurant=payload.replace_cart_if_different_restaurant,
        )
    except CommerceError as exc:
        _handle_commerce_error(exc)


@router.patch("/cart/items/{dish_id}", response_model=CartOut)
def update_cart_item(
    dish_id: str,
    payload: UpdateCartItemRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return commerce.update_cart_item(db, auth[1], dish_id, payload.quantity)
    except CommerceError as exc:
        _handle_commerce_error(exc)


@router.delete("/cart/items/{dish_id}", response_model=CartOut)
def delete_cart_item(
    dish_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return commerce.remove_cart_item(db, auth[1], dish_id)
    except CommerceError as exc:
        _handle_commerce_error(exc)


@router.delete("/cart", response_model=CartOut)
def empty_cart(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return commerce.clear_cart(db, auth[1])


# ---------- Orders ----------

@router.post("/orders/preview", response_model=OrderPreviewOut)
def preview_order_endpoint(
    payload: PreviewOrderRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return order_service.preview_order(db, auth[1], payload.delivery_instructions)
    except CommerceError as exc:
        _handle_commerce_error(exc)


@router.post("/orders/confirmations/{confirmation_id}/acknowledge-high-value")
def ack_high_value(
    confirmation_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return order_service.acknowledge_high_value_confirmation(db, auth[1], confirmation_id)
    except CommerceError as exc:
        _handle_commerce_error(exc)


@router.post("/orders", response_model=OrderOut)
def place_order_endpoint(
    payload: PlaceOrderRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        result = order_service.place_order(
            db,
            auth[1],
            payload.confirmation_id,
            high_value_acknowledged=payload.high_value_acknowledged,
        )
        return result
    except CommerceError as exc:
        _handle_commerce_error(exc)


@router.get("/orders", response_model=List[OrderOut])
def list_user_orders(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return order_service.list_orders(db, auth[1])


@router.get("/orders/stream")
async def stream_order_updates(
    request: Request,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
):
    user_id = auth[0].id
    queue = order_broker.subscribe(user_id)

    async def event_generator():
        try:
            yield {"event": "connected", "data": json.dumps({"status": "listening"})}
            while True:
                if await request.is_disconnected():
                    break
                try:
                    evt = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield {"event": "order_status", "data": json.dumps(evt)}
                except asyncio.TimeoutError:
                    yield {"event": "ping", "data": "{}"}
        finally:
            order_broker.unsubscribe(user_id, queue)

    return EventSourceResponse(event_generator())


@router.get("/orders/{order_id}", response_model=OrderOut)
def get_order_endpoint(
    order_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return order_service.track_order(db, auth[1], order_id)
    except CommerceError as exc:
        _handle_commerce_error(exc)


@router.post("/orders/{order_id}/cancel")
def cancel_order_endpoint(
    order_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    try:
        return order_service.cancel_order(db, auth[1], order_id)
    except CommerceError as exc:
        _handle_commerce_error(exc)
