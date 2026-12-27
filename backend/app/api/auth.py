
"""Authentication, user profile, password management, and mandatory /api/eval/token endpoints."""
from __future__ import annotations

import secrets

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.app.api.deps import get_current_user
from backend.app.core.config import get_settings
from backend.app.core.eta import get_city_coords
from backend.app.core.security import (
    create_access_token,
    generate_id,
    hash_password,
    verify_password,
)
from backend.app.database.session import get_db
from backend.app.models.models import User, UserProfile
from backend.app.schemas.schemas import (
    AuthResponse,
    EvalTokenRequest,
    EvalTokenResponse,
    LoginRequest,
    RegisterRequest,
    UserProfileOut,
    UserProfileUpdate,
)

router = APIRouter(tags=["Auth & Eval"])


# -------------------------
# Request Schemas
# -------------------------

class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=128)


# -------------------------
# Helper Functions
# -------------------------

def _profile_out(user: User, profile: UserProfile) -> UserProfileOut:
    return UserProfileOut(
        user_id=user.id,
        email=user.email,
        full_name=profile.full_name,
        address=profile.address,
        city=profile.city,
        lat=profile.lat,
        lng=profile.lng,
        diet=profile.diet,
        allergens=list(profile.allergens or []),
        default_budget=float(profile.default_budget),
        created_at=user.created_at,
    )


# -------------------------
# Register
# -------------------------

@router.post(
    "/api/auth/register",
    response_model=AuthResponse,
    status_code=status.HTTP_201_CREATED,
)
def register(payload: RegisterRequest, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()

    if db.query(User).filter(User.email == email).first():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    lat, lng = get_city_coords(payload.city)
    user_id = generate_id("USR")

    user = User(
        id=user_id,
        email=email,
        password_hash=hash_password(payload.password),
        is_eval=False,
    )

    profile = UserProfile(
        user_id=user_id,
        full_name=payload.full_name.strip(),
        address=payload.address.strip() or f"City Center, {payload.city}",
        city=payload.city.strip(),
        lat=lat,
        lng=lng,
        diet=payload.diet,
        allergens=payload.allergens,
        default_budget=float(payload.default_budget),
    )

    db.add(user)
    db.add(profile)
    db.commit()
    db.refresh(user)
    db.refresh(profile)

    settings = get_settings()
    token = create_access_token(user_id=user.id, email=user.email)

    return AuthResponse(
        token=token,
        expires_in_hours=settings.TOKEN_TTL_HOURS,
        user=_profile_out(user, profile),
    )


# -------------------------
# Login
# -------------------------

@router.post("/api/auth/login", response_model=AuthResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()
    user = db.query(User).filter(User.email == email).first()

    if not user or not verify_password(
        payload.password, user.password_hash
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    settings = get_settings()
    token = create_access_token(user_id=user.id, email=user.email)

    return AuthResponse(
        token=token,
        expires_in_hours=settings.TOKEN_TTL_HOURS,
        user=_profile_out(user, user.profile),
    )


# -------------------------
# Change Password
# -------------------------

@router.post("/api/auth/change-password")
def change_password(
    payload: ChangePasswordRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user, _ = auth

    # Verify current password
    if not verify_password(
        payload.current_password,
        user.password_hash,
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect.",
        )

    # Prevent reusing the same password
    if verify_password(
        payload.new_password,
        user.password_hash,
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="New password must be different from the current password.",
        )

    # Securely hash and update password
    user.password_hash = hash_password(payload.new_password)
    db.commit()

    return {
        "message": "Password changed successfully."
    }


# -------------------------
# Get Current User
# -------------------------

@router.get("/api/auth/me", response_model=UserProfileOut)
def get_me(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
):
    user, profile = auth
    return _profile_out(user, profile)


# -------------------------
# Update User Profile
# -------------------------

@router.put("/api/auth/me", response_model=UserProfileOut)
@router.patch("/api/auth/me", response_model=UserProfileOut)
def update_me(
    payload: UserProfileUpdate,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user, profile = auth

    if payload.full_name is not None:
        profile.full_name = payload.full_name.strip()

    if payload.address is not None:
        profile.address = payload.address.strip()

    if payload.city is not None:
        profile.city = payload.city.strip()

        if payload.lat is None or payload.lng is None:
            lat, lng = get_city_coords(payload.city)
            profile.lat = lat
            profile.lng = lng

    if payload.lat is not None:
        profile.lat = float(payload.lat)

    if payload.lng is not None:
        profile.lng = float(payload.lng)

    if payload.diet is not None:
        profile.diet = payload.diet

    if payload.allergens is not None:
        profile.allergens = payload.allergens

    if payload.default_budget is not None:
        profile.default_budget = float(payload.default_budget)

    db.commit()
    db.refresh(profile)

    return _profile_out(user, profile)


# -------------------------
# Evaluation Token
# -------------------------

@router.post(
    "/api/eval/token",
    response_model=EvalTokenResponse,
)
def create_eval_token(
    payload: EvalTokenRequest,
    db: Session = Depends(get_db),
):
    """Create a fresh isolated evaluation user and return a valid Bearer JWT."""

    user_id = generate_id("EVAL")
    email = f"{user_id.lower()}@eval.twiggygenie.local"

    lat, lng = get_city_coords(payload.city)

    user = User(
        id=user_id,
        email=email,
        password_hash=hash_password(secrets.token_urlsafe(24)),
        is_eval=True,
    )

    profile = UserProfile(
        user_id=user_id,
        full_name=f"Eval User ({payload.diet})",
        address=f"City Center, {payload.city}",
        city=payload.city.strip(),
        lat=lat,
        lng=lng,
        diet=payload.diet,
        allergens=payload.allergens,
        default_budget=float(payload.budget),
    )

    db.add(user)
    db.add(profile)
    db.commit()

    token = create_access_token(
        user_id=user.id,
        email=user.email,
        extra_claims={
            "eval": True,
            "diet": profile.diet,
            "city": profile.city,
        },
    )

    return EvalTokenResponse(token=token)
