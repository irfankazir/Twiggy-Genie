"""Pydantic v2 request and response schemas for Twiggy Genie API."""
from __future__ import annotations

from datetime import datetime
from typing import Any, List, Optional

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from backend.app.core.safety import normalize_allergens, normalize_diet


# ---------- Auth & User Profile ----------

class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=6, max_length=128)
    full_name: str = Field(default="Twiggy Guest", min_length=1, max_length=120)
    address: str = Field(default="MG Road, City Center", max_length=500)
    city: str = Field(default="Bengaluru", min_length=2, max_length=80)
    diet: str = Field(default="veg")
    allergens: List[str] = Field(default_factory=list)
    default_budget: float = Field(default=500.0, gt=0, le=50000)

    @field_validator("diet")
    @classmethod
    def _val_diet(cls, v: str) -> str:
        return normalize_diet(v)

    @field_validator("allergens")
    @classmethod
    def _val_allergens(cls, v: List[str]) -> List[str]:
        return normalize_allergens(v)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class EvalTokenRequest(BaseModel):
    diet: str = Field(default="veg")
    allergens: List[str] = Field(default_factory=list)
    city: str = Field(default="Bengaluru")
    budget: float = Field(default=500.0, gt=0)

    @field_validator("diet")
    @classmethod
    def _val_diet(cls, v: str) -> str:
        return normalize_diet(v)

    @field_validator("allergens")
    @classmethod
    def _val_allergens(cls, v: List[str]) -> List[str]:
        return normalize_allergens(v)


class EvalTokenResponse(BaseModel):
    token: str


class UserProfileUpdate(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    address: Optional[str] = Field(default=None, max_length=500)
    city: Optional[str] = Field(default=None, min_length=2, max_length=80)
    lat: Optional[float] = Field(default=None, ge=-90, le=90)
    lng: Optional[float] = Field(default=None, ge=-180, le=180)
    diet: Optional[str] = None
    allergens: Optional[List[str]] = None
    default_budget: Optional[float] = Field(default=None, gt=0, le=50000)

    @field_validator("diet")
    @classmethod
    def _val_diet(cls, v: Optional[str]) -> Optional[str]:
        return normalize_diet(v) if v is not None else None

    @field_validator("allergens")
    @classmethod
    def _val_allergens(cls, v: Optional[List[str]]) -> Optional[List[str]]:
        return normalize_allergens(v) if v is not None else None


class UserProfileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    user_id: str
    email: str
    full_name: str
    address: str
    city: str
    lat: float
    lng: float
    diet: str
    allergens: List[str]
    default_budget: float
    created_at: datetime


class AuthResponse(BaseModel):
    token: str
    token_type: str = "bearer"
    expires_in_hours: int
    user: UserProfileOut


# ---------- Restaurants & Dishes ----------

class DishOut(BaseModel):
    id: str
    restaurant_id: str
    restaurant_name: Optional[str] = None
    name: str
    veg_type: str
    jain_friendly: bool
    spice_level: int
    allergens: List[str]
    price: float
    prep_minutes: int
    rating: float
    eta_minutes: Optional[int] = None
    diet_compatible: bool = True
    allergen_safe: bool = True
    safety_note: Optional[str] = None
    dish_image_url: Optional[str] = None
    image_match_type: str = "none"


class RestaurantOut(BaseModel):
    id: str
    name: str
    city: str
    cuisine: str
    description: str
    description_flagged: bool = False
    safety_notice: Optional[str] = None
    lat: float
    lng: float
    rating: float
    review_count: int = 0
    customer_rating: Optional[float] = None
    open_hours: str
    is_open: bool
    price_band: int
    distance_km: Optional[float] = None
    travel_minutes: Optional[int] = None
    eta_minutes: Optional[int] = None
    matching_dish_count: Optional[int] = None
    min_safe_dish_price: Optional[float] = None
    sample_dishes: List[DishOut] = Field(default_factory=list)
    restaurant_image_url: Optional[str] = None
    image_match_type: str = "none"


class MenuResponse(BaseModel):
    restaurant: RestaurantOut
    dishes: List[DishOut]
    filtered_out_count: int = 0
    user_diet: str
    user_allergens: List[str] = Field(default_factory=list)


# ---------- Cart ----------

class AddToCartRequest(BaseModel):
    dish_id: str
    quantity: int = Field(default=1, ge=1, le=50)
    replace_cart_if_different_restaurant: bool = False


class UpdateCartItemRequest(BaseModel):
    quantity: int = Field(ge=0, le=50)


class CartItemOut(BaseModel):
    dish_id: str
    dish_name: str
    veg_type: str
    jain_friendly: bool
    spice_level: int
    allergens: List[str]
    quantity: int
    unit_price: float
    line_total: float
    prep_minutes: int
    dish_image_url: Optional[str] = None


class CartOut(BaseModel):
    restaurant_id: Optional[str] = None
    restaurant_name: Optional[str] = None
    restaurant_is_open: Optional[bool] = None
    cuisine: Optional[str] = None
    items: List[CartItemOut] = Field(default_factory=list)
    item_count: int = 0
    subtotal: float = 0.0
    delivery_fee: float = 0.0
    platform_fee: float = 0.0
    taxes: float = 0.0
    coupon_code: Optional[str] = None
    coupon_discount: float = 0.0
    loyalty_points_redeemed: int = 0
    loyalty_discount: float = 0.0
    total: float = 0.0
    eta_minutes: Optional[int] = None
    distance_km: Optional[float] = None
    requires_high_value_ack: bool = False
    validation_ok: bool = True
    validation_messages: List[str] = Field(default_factory=list)
    active_confirmation_id: Optional[str] = None


# ---------- Order Preview, Placement, Tracking ----------

class PreviewOrderRequest(BaseModel):
    delivery_instructions: str = Field(default="", max_length=500)


class OrderPreviewOut(BaseModel):
    confirmation_id: str
    expires_at: datetime
    expires_in_seconds: int
    restaurant_id: str
    restaurant_name: str
    delivery_address: str
    delivery_instructions: str
    items: List[CartItemOut]
    subtotal: float
    delivery_fee: float
    platform_fee: float
    taxes: float
    coupon_code: Optional[str] = None
    coupon_discount: float = 0.0
    loyalty_points_redeemed: int = 0
    loyalty_discount: float = 0.0
    total: float
    eta_minutes: int
    distance_km: Optional[float] = None
    requires_high_value_ack: bool
    high_value_warning: Optional[str] = None
    safety_checks: dict[str, Any]


class PlaceOrderRequest(BaseModel):
    confirmation_id: str
    high_value_acknowledged: bool = False


class OrderStatusHistoryOut(BaseModel):
    status: str
    note: str
    timestamp: datetime


class OrderItemOut(BaseModel):
    dish_id: str
    dish_name: str
    veg_type: str
    jain_friendly: bool
    quantity: int
    unit_price: float
    line_total: float


class OrderOut(BaseModel):
    order_id: str
    restaurant_id: str
    restaurant_name: str
    status: str
    delivery_address: str
    delivery_instructions: str
    items: List[OrderItemOut]
    subtotal: float
    delivery_fee: float
    platform_fee: float
    taxes: float
    coupon_code: Optional[str] = None
    coupon_discount: float = 0.0
    loyalty_points_redeemed: int = 0
    loyalty_discount: float = 0.0
    total: float
    eta_minutes: int
    high_value_acknowledged: bool
    created_at: datetime
    updated_at: datetime
    status_history: List[OrderStatusHistoryOut] = Field(default_factory=list)


# ---------- Conversations & Chat ----------

class ConversationOut(BaseModel):
    id: str
    title: str
    created_at: datetime
    updated_at: datetime
    message_count: int = 0


class MessageOut(BaseModel):
    id: str
    conversation_id: str
    role: str
    content: str
    tool_traces: List[dict[str, Any]] = Field(default_factory=list)
    metadata_json: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class ChatRequest(BaseModel):
    conversation_id: Optional[str] = None
    message: str = Field(min_length=1, max_length=2000)
    high_value_acknowledged: bool = False


class CreateConversationRequest(BaseModel):
    title: str = Field(default="New conversation", max_length=200)
