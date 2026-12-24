"""Live Order & Payment Notification service with user-isolated SSE pub/sub.

Guarantees:
- Only creates notifications for real persisted backend events.
- Deduplicates status/payment events via unique `dedupe_key`.
- Respects per-user `NotificationPreference` (promotional notifications are opt-in only).
- Enforces strict per-user ownership on reads, updates, and SSE subscriptions.
"""
from __future__ import annotations

import asyncio
import logging
from typing import Dict, List, Optional, Set

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.core.security import generate_id, utcnow
from backend.app.models.models import Notification, NotificationPreference

logger = logging.getLogger("twiggy.notifications")

ORDER_STATUS_COPY: dict[str, tuple[str, str, str]] = {
    "PLACED": (
        "order_placed",
        "Order Placed",
        "Your order has been placed successfully!",
    ),
    "ACCEPTED": (
        "order_accepted",
        "Order Accepted",
        "The restaurant has accepted your order.",
    ),
    "PREPARING": (
        "order_preparing",
        "Preparing Your Food",
        "Your food is being prepared.",
    ),
    "OUT_FOR_DELIVERY": (
        "order_out_for_delivery",
        "Out for Delivery",
        "Your order is out for delivery.",
    ),
    "DELIVERED": (
        "order_delivered",
        "Order Delivered",
        "Your order has been delivered. Enjoy your meal!",
    ),
    "CANCELLED": (
        "order_cancelled",
        "Order Cancelled",
        "Your order has been cancelled.",
    ),
}

ORDER_TYPES = set(v[0] for v in ORDER_STATUS_COPY.values()) | {"order_update"}
PAYMENT_TYPES = {"payment_success", "payment_failed", "refund_initiated", "refund_completed"}
PROMO_TYPES = {"promo"}


class NotificationBroker:
    """In-memory per-user SSE pub/sub broker for real-time notification push."""

    def __init__(self) -> None:
        self._subscribers: Dict[str, Set[asyncio.Queue]] = {}
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def subscribe(self, user_id: str) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=100)
        self._subscribers.setdefault(user_id, set()).add(q)
        try:
            self._loop = asyncio.get_running_loop()
        except RuntimeError:
            pass
        return q

    def unsubscribe(self, user_id: str, q: asyncio.Queue) -> None:
        subs = self._subscribers.get(user_id)
        if subs:
            subs.discard(q)
            if not subs:
                self._subscribers.pop(user_id, None)

    def publish_threadsafe(self, user_id: str, payload: dict) -> None:
        """Push notification payload from sync FastAPI routes or async tasks."""
        subs = list(self._subscribers.get(user_id, set()))
        if not subs:
            return

        def _deliver() -> None:
            for q in subs:
                try:
                    q.put_nowait(payload)
                except asyncio.QueueFull:
                    pass

        try:
            running = asyncio.get_running_loop()
            if self._loop and self._loop is not running and self._loop.is_running():
                self._loop.call_soon_threadsafe(_deliver)
            else:
                _deliver()
        except RuntimeError:
            if self._loop and self._loop.is_running():
                self._loop.call_soon_threadsafe(_deliver)


notification_broker = NotificationBroker()


def serialize_notification(n: Notification) -> dict:
    return {
        "notification_id": n.id,
        "user_id": n.user_id,
        "order_id": n.order_id,
        "restaurant_name": n.restaurant_name,
        "order_status": n.order_status,
        "notification_type": n.notification_type,
        "title": n.title,
        "message": n.message,
        "is_read": bool(n.is_read),
        "created_at": n.created_at.isoformat() if n.created_at else utcnow().isoformat(),
    }


def serialize_preferences(p: NotificationPreference) -> dict:
    return {
        "order_notifications": bool(p.order_notifications),
        "payment_notifications": bool(p.payment_notifications),
        "promo_notifications": bool(p.promo_notifications),
        "in_app_enabled": bool(p.in_app_enabled),
        "email_enabled": bool(p.email_enabled),
        "email_configured": False,  # Honest flag: SMTP is not configured in this deployment
        "updated_at": p.updated_at.isoformat() if p.updated_at else utcnow().isoformat(),
    }


def get_or_create_preferences(db: Session, user_id: str) -> NotificationPreference:
    pref = db.query(NotificationPreference).filter(NotificationPreference.user_id == user_id).first()
    if pref:
        return pref
    pref = NotificationPreference(
        user_id=user_id,
        order_notifications=True,
        payment_notifications=True,
        promo_notifications=False,
        in_app_enabled=True,
        email_enabled=False,
    )
    db.add(pref)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        pref = db.query(NotificationPreference).filter(NotificationPreference.user_id == user_id).first()
        if pref:
            return pref
        raise
    db.refresh(pref)
    return pref


def update_preferences(db: Session, user_id: str, updates: dict) -> dict:
    pref = get_or_create_preferences(db, user_id)
    allowed = (
        "order_notifications",
        "payment_notifications",
        "promo_notifications",
        "in_app_enabled",
        "email_enabled",
    )
    for key in allowed:
        if key in updates and updates[key] is not None:
            setattr(pref, key, bool(updates[key]))
    pref.updated_at = utcnow()
    db.commit()
    db.refresh(pref)
    return serialize_preferences(pref)


def _is_allowed_by_preferences(pref: NotificationPreference, notification_type: str) -> bool:
    if not pref.in_app_enabled:
        return False
    if notification_type in PROMO_TYPES:
        return bool(pref.promo_notifications)
    if notification_type in PAYMENT_TYPES:
        return bool(pref.payment_notifications)
    if notification_type in ORDER_TYPES:
        return bool(pref.order_notifications)
    return True


def create_notification(
    db: Session,
    user_id: str,
    notification_type: str,
    title: str,
    message: str,
    *,
    order_id: str | None = None,
    restaurant_name: str | None = None,
    order_status: str | None = None,
    dedupe_key: str | None = None,
) -> dict | None:
    """Persist and push a real notification if allowed by preferences and not duplicate."""
    pref = get_or_create_preferences(db, user_id)
    if not _is_allowed_by_preferences(pref, notification_type):
        return None

    if dedupe_key:
        existing = db.query(Notification).filter(Notification.dedupe_key == dedupe_key).first()
        if existing:
            return serialize_notification(existing)

    notif = Notification(
        id=generate_id("NTF"),
        user_id=user_id,
        order_id=order_id,
        restaurant_name=restaurant_name,
        order_status=order_status,
        notification_type=notification_type,
        title=title[:160],
        message=message[:500],
        dedupe_key=dedupe_key,
        is_read=False,
        created_at=utcnow(),
    )
    db.add(notif)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        if dedupe_key:
            existing = db.query(Notification).filter(Notification.dedupe_key == dedupe_key).first()
            if existing:
                return serialize_notification(existing)
        return None

    db.refresh(notif)
    payload = serialize_notification(notif)
    notification_broker.publish_threadsafe(user_id, payload)
    return payload


def notify_order_status(
    db: Session,
    user_id: str,
    order_id: str,
    restaurant_name: str,
    status: str,
    custom_message: str | None = None,
) -> dict | None:
    status_upper = status.strip().upper()
    ntype, title, default_msg = ORDER_STATUS_COPY.get(
        status_upper,
        ("order_update", f"Order {status_upper.replace('_', ' ').title()}", f"Order {order_id} moved to {status_upper}."),
    )
    return create_notification(
        db,
        user_id=user_id,
        notification_type=ntype,
        title=title,
        message=custom_message or default_msg,
        order_id=order_id,
        restaurant_name=restaurant_name,
        order_status=status_upper,
        dedupe_key=f"order:{order_id}:{status_upper}",
    )


def notify_payment_event(
    db: Session,
    user_id: str,
    payment_id: str,
    event_type: str,
    amount: float,
    *,
    order_id: str | None = None,
    restaurant_name: str | None = None,
    reason: str | None = None,
) -> dict | None:
    copy = {
        "payment_success": (
            "Payment Successful",
            f"Payment of ₹{amount:.2f} was verified successfully.",
        ),
        "payment_failed": (
            "Payment Failed",
            f"Payment of ₹{amount:.2f} failed." + (f" Reason: {reason}" if reason else " Please retry."),
        ),
        "refund_initiated": (
            "Refund Initiated",
            f"A refund of ₹{amount:.2f} has been initiated for your cancelled order.",
        ),
        "refund_completed": (
            "Refund Completed",
            f"Your refund of ₹{amount:.2f} has been completed.",
        ),
    }
    title, msg = copy.get(event_type, ("Payment Update", f"Payment update for ₹{amount:.2f}."))
    return create_notification(
        db,
        user_id=user_id,
        notification_type=event_type,
        title=title,
        message=msg,
        order_id=order_id,
        restaurant_name=restaurant_name,
        dedupe_key=f"payment:{payment_id}:{event_type.upper()}",
    )


def list_notifications(
    db: Session,
    user_id: str,
    *,
    unread_only: bool = False,
    limit: int = 50,
    offset: int = 0,
) -> dict:
    q = db.query(Notification).filter(Notification.user_id == user_id)
    if unread_only:
        q = q.filter(Notification.is_read.is_(False))
    total = q.count()
    rows: List[Notification] = (
        q.order_by(Notification.created_at.desc()).offset(max(0, offset)).limit(max(1, min(limit, 100))).all()
    )
    unread_count = (
        db.query(Notification)
        .filter(Notification.user_id == user_id, Notification.is_read.is_(False))
        .count()
    )
    return {
        "notifications": [serialize_notification(n) for n in rows],
        "total": total,
        "unread_count": unread_count,
    }


def get_unread_count(db: Session, user_id: str) -> int:
    return (
        db.query(Notification)
        .filter(Notification.user_id == user_id, Notification.is_read.is_(False))
        .count()
    )


def mark_notification_read(db: Session, user_id: str, notification_id: str) -> dict | None:
    notif = (
        db.query(Notification)
        .filter(Notification.id == notification_id, Notification.user_id == user_id)
        .first()
    )
    if not notif:
        return None
    if not notif.is_read:
        notif.is_read = True
        db.commit()
        db.refresh(notif)
    return serialize_notification(notif)


def mark_all_read(db: Session, user_id: str) -> int:
    updated = (
        db.query(Notification)
        .filter(Notification.user_id == user_id, Notification.is_read.is_(False))
        .update({"is_read": True}, synchronize_session=False)
    )
    db.commit()
    return int(updated)
