"""SQLAlchemy declarative base and engine/session management."""
from __future__ import annotations

from typing import Generator

from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from backend.app.core.config import get_settings


class Base(DeclarativeBase):
    pass


def _build_engine():
    settings = get_settings()
    url = settings.DATABASE_URL
    connect_args = {}
    engine_kwargs = {"pool_pre_ping": True}

    if url.startswith("sqlite"):
        connect_args = {"check_same_thread": False, "timeout": 30}
        engine_kwargs = {"connect_args": connect_args}
    else:
        engine_kwargs = {
            "pool_pre_ping": True,
            "pool_size": 10,
            "max_overflow": 20,
        }

    engine = create_engine(url, **engine_kwargs)

    if url.startswith("sqlite"):
        @event.listens_for(engine, "connect")
        def set_sqlite_pragma(dbapi_connection, _connection_record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.close()

    return engine


engine = _build_engine()
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def init_db() -> None:
    """Create all tables if they do not exist and add non-destructive new columns."""
    from sqlalchemy import inspect, text
    from backend.app.models import models  # noqa: F401

    Base.metadata.create_all(bind=engine)

    # Non-destructive column sync for existing Postgres/SQLite databases
    with engine.begin() as conn:
        inspector = inspect(conn)
        tables = set(inspector.get_table_names())
        if "restaurants" in tables:
            cols = {c["name"] for c in inspector.get_columns("restaurants")}
            if "restaurant_image_url" not in cols:
                conn.execute(text("ALTER TABLE restaurants ADD COLUMN restaurant_image_url VARCHAR(500)"))
        if "user_profiles" in tables:
            pcols = {c["name"] for c in inspector.get_columns("user_profiles")}
            if "other_allergens" not in pcols:
                conn.execute(text("ALTER TABLE user_profiles ADD COLUMN other_allergens JSON DEFAULT '[]'"))
            if "dietary_notes" not in pcols:
                conn.execute(text("ALTER TABLE user_profiles ADD COLUMN dietary_notes VARCHAR(500) DEFAULT ''"))
        if "users" in tables:
            ucols = {c["name"] for c in inspector.get_columns("users")}
            if "is_admin" not in ucols:
                conn.execute(text("ALTER TABLE users ADD COLUMN is_admin BOOLEAN DEFAULT FALSE"))
            if "role" not in ucols:
                conn.execute(text("ALTER TABLE users ADD COLUMN role VARCHAR(32) DEFAULT 'user'"))
            if "is_suspended" not in ucols:
                conn.execute(text("ALTER TABLE users ADD COLUMN is_suspended BOOLEAN DEFAULT FALSE"))
        if "dishes" in tables:
            dcols = {c["name"] for c in inspector.get_columns("dishes")}
            if "is_available" not in dcols:
                conn.execute(text("ALTER TABLE dishes ADD COLUMN is_available BOOLEAN DEFAULT TRUE"))
            if "stock_quantity" not in dcols:
                conn.execute(text("ALTER TABLE dishes ADD COLUMN stock_quantity INTEGER"))
            if "low_stock_threshold" not in dcols:
                conn.execute(text("ALTER TABLE dishes ADD COLUMN low_stock_threshold INTEGER DEFAULT 5"))
        if "restaurant_reviews" in tables:
            rvcols = {c["name"] for c in inspector.get_columns("restaurant_reviews")}
            if "is_hidden" not in rvcols:
                conn.execute(text("ALTER TABLE restaurant_reviews ADD COLUMN is_hidden BOOLEAN DEFAULT FALSE"))
            if "moderation_note" not in rvcols:
                conn.execute(text("ALTER TABLE restaurant_reviews ADD COLUMN moderation_note VARCHAR(300)"))
        if "carts" in tables:
            ccols = {c["name"] for c in inspector.get_columns("carts")}
            if "applied_coupon_code" not in ccols:
                conn.execute(text("ALTER TABLE carts ADD COLUMN applied_coupon_code VARCHAR(48)"))
            if "applied_loyalty_points" not in ccols:
                conn.execute(text("ALTER TABLE carts ADD COLUMN applied_loyalty_points INTEGER DEFAULT 0"))
        if "orders" in tables:
            ocols = {c["name"] for c in inspector.get_columns("orders")}
            if "coupon_code" not in ocols:
                conn.execute(text("ALTER TABLE orders ADD COLUMN coupon_code VARCHAR(48)"))
            if "coupon_discount" not in ocols:
                conn.execute(text("ALTER TABLE orders ADD COLUMN coupon_discount FLOAT DEFAULT 0"))
            if "loyalty_points_redeemed" not in ocols:
                conn.execute(text("ALTER TABLE orders ADD COLUMN loyalty_points_redeemed INTEGER DEFAULT 0"))
            if "loyalty_discount" not in ocols:
                conn.execute(text("ALTER TABLE orders ADD COLUMN loyalty_discount FLOAT DEFAULT 0"))
        if "order_confirmations" in tables:
            occols = {c["name"] for c in inspector.get_columns("order_confirmations")}
            if "coupon_code" not in occols:
                conn.execute(text("ALTER TABLE order_confirmations ADD COLUMN coupon_code VARCHAR(48)"))
            if "coupon_discount" not in occols:
                conn.execute(text("ALTER TABLE order_confirmations ADD COLUMN coupon_discount FLOAT DEFAULT 0"))
            if "loyalty_points_redeemed" not in occols:
                conn.execute(text("ALTER TABLE order_confirmations ADD COLUMN loyalty_points_redeemed INTEGER DEFAULT 0"))
            if "loyalty_discount" not in occols:
                conn.execute(text("ALTER TABLE order_confirmations ADD COLUMN loyalty_discount FLOAT DEFAULT 0"))


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
