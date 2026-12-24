"""Main FastAPI application entry point for Twiggy Commerce & Genie Agent API."""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from backend.app.api import admin, auth, commerce, conversations, coupons_and_loyalty, inventory, maps_and_payments, notifications, preferences_and_safety, recommendations, reorder_and_favourites, reviews, support_and_refunds
from backend.app.core.config import get_settings
from backend.app.database.session import SessionLocal, init_db
from backend.app.models.models import Restaurant
from backend.app.services.coupon_loyalty_service import seed_default_coupons
from backend.app.services.notification_service import notification_broker
from backend.app.services.simulator import run_order_simulator_loop
from backend.scripts.seed_db import seed_dataset


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    init_db()
    # Auto-seed if DB is empty (idempotent)
    with SessionLocal() as db:
        if db.query(Restaurant).count() == 0:
            seed_dataset(db)
        seed_default_coupons(db)
        support_and_refunds.seed_default_faqs(db)

    stop_event = asyncio.Event()
    notification_broker.bind_loop(asyncio.get_running_loop())
    sim_task = None
    if settings.ORDER_SIMULATOR_ENABLED:
        sim_task = asyncio.create_task(run_order_simulator_loop(stop_event))

    try:
        yield
    finally:
        stop_event.set()
        if sim_task:
            sim_task.cancel()
            try:
                await sim_task
            except asyncio.CancelledError:
                pass


settings = get_settings()
app = FastAPI(
    title=settings.APP_NAME,
    version=settings.APP_VERSION,
    description="AI-powered food ordering platform backend with strict dietary, allergen, and confirmation security.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
# Register reorder_and_favourites BEFORE commerce so /api/orders/history is matched cleanly
app.include_router(reorder_and_favourites.router)
app.include_router(commerce.router)
app.include_router(conversations.router)
app.include_router(maps_and_payments.router)
app.include_router(recommendations.router)
app.include_router(preferences_and_safety.router)
app.include_router(notifications.router)
app.include_router(reviews.router)
app.include_router(coupons_and_loyalty.router)
app.include_router(admin.router)
app.include_router(inventory.router)
app.include_router(support_and_refunds.router)


@app.get("/health", tags=["System"])
def health_check():
    with SessionLocal() as db:
        rest_count = db.query(Restaurant).count()
    llm_configured = bool(settings.LLM_API_KEY and settings.LLM_API_KEY.strip())
    return {
        "status": "ok",
        "service": "twiggy-commerce-api",
        "version": settings.APP_VERSION,
        "restaurants_seeded": rest_count,
        "llm_provider": settings.LLM_PROVIDER,
        "llm_configured": llm_configured,
        "mcp_server_url": settings.MCP_SERVER_URL,
    }
