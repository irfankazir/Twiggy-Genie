"""Application configuration loaded from environment variables."""
from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic_settings import BaseSettings, SettingsConfigDict


ROOT_DIR = Path(__file__).resolve().parents[3]
BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(str(ROOT_DIR / ".env"), str(BACKEND_DIR / ".env")),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "Twiggy Genie API"
    APP_VERSION: str = "1.0.0"
    ENVIRONMENT: str = "development"

    # Database
    DATABASE_URL: str = f"sqlite:///{(BACKEND_DIR / 'twiggy_genie.db').as_posix()}"

    # Auth / Security
    JWT_SECRET: str = "twiggy-genie-dev-secret-change-in-production-min-32-bytes"
    JWT_ALGORITHM: str = "HS256"
    TOKEN_TTL_HOURS: int = 24

    # LLM Config
    LLM_PROVIDER: str = "gemini"
    LLM_API_KEY: str = ""
    LLM_MODEL: str = "gemini-3.5-flash-lite"
    LLM_BASE_URL: str = ""

    # Service URLs
    COMMERCE_API_URL: str = "http://localhost:8000"
    MCP_SERVER_URL: str = "http://localhost:8001/mcp"
    FRONTEND_URL: str = "http://localhost:3000"

    # Order & Pricing Rules
    CONFIRMATION_TTL_SECONDS: int = 600
    HIGH_VALUE_THRESHOLD_INR: float = 2000.0
    DEFAULT_DELIVERY_FEE_INR: float = 35.0
    PLATFORM_FEE_INR: float = 5.0
    TAX_RATE: float = 0.05

    # Lifecycle Simulator
    ORDER_SIMULATOR_ENABLED: bool = True
    ORDER_SIMULATOR_INTERVAL_SECONDS: int = 12

    # CORS
    CORS_ORIGINS: str = "http://localhost:3000,http://127.0.0.1:3000"

    # Maps & Routing (OpenStreetMap Nominatim + OSRM)
    OSRM_BASE_URL: str = "https://router.project-osrm.org"
    NOMINATIM_BASE_URL: str = "https://nominatim.openstreetmap.org"
    MAP_REQUEST_TIMEOUT_SECONDS: float = 6.0

    # Payment Gateway (Razorpay TEST MODE — keep secret strictly backend-only!)
    RAZORPAY_KEY_ID: str = ""
    RAZORPAY_KEY_SECRET: str = ""
    RAZORPAY_WEBHOOK_SECRET: str = ""
    PAYMENT_CURRENCY: str = "INR"

    # Coupons, Loyalty & Admin Authorization
    LOYALTY_EARN_RUPEES_PER_POINT: float = 100.0
    LOYALTY_REDEEM_POINTS_BLOCK: int = 100
    LOYALTY_REDEEM_VALUE_INR: float = 50.0
    ADMIN_EMAILS: str = ""

    # Dataset path
    DATASET_DIR: str = str(BACKEND_DIR / "data" / "twiggy_genie_v1")

    @property
    def cors_origins_list(self) -> List[str]:
        origins = [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]
        if self.FRONTEND_URL and self.FRONTEND_URL not in origins:
            origins.append(self.FRONTEND_URL)
        return origins


@lru_cache
def get_settings() -> Settings:
    return Settings()
