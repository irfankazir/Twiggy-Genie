"""Background Order Lifecycle Simulator with SSE broadcast support.

Valid state transitions:
PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
CANCELLED is terminal and never advanced.
"""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Dict, Set

from backend.app.core.config import get_settings
from backend.app.core.security import generate_id, utcnow
from backend.app.database.session import SessionLocal
from backend.app.models.models import Order, OrderStatusHistory
from backend.app.services.notification_service import notify_order_status
from backend.app.services.coupon_loyalty_service import award_loyalty_points_for_delivered_order
from backend.app.services.order_service import ORDER_SEQUENCE, serialize_order

logger = logging.getLogger("twiggy.simulator")

STATUS_NOTES = {
    "ACCEPTED": "Restaurant accepted your order and confirmed ingredient availability.",
    "PREPARING": "Kitchen is actively preparing your dishes fresh.",
    "OUT_FOR_DELIVERY": "Delivery partner picked up your order and is on the way.",
    "DELIVERED": "Order delivered! Enjoy your meal.",
}


class OrderEventBroker:
    """In-memory pub/sub broker for pushing live order status changes over SSE."""

    def __init__(self) -> None:
        self._subscribers: Dict[str, Set[asyncio.Queue]] = {}

    def subscribe(self, user_id: str) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=100)
        self._subscribers.setdefault(user_id, set()).add(q)
        return q

    def unsubscribe(self, user_id: str, q: asyncio.Queue) -> None:
        subs = self._subscribers.get(user_id)
        if subs:
            subs.discard(q)
            if not subs:
                self._subscribers.pop(user_id, None)

    async def publish(self, user_id: str, event_payload: dict) -> None:
        subs = list(self._subscribers.get(user_id, set()))
        for q in subs:
            try:
                q.put_nowait(event_payload)
            except asyncio.QueueFull:
                pass


order_broker = OrderEventBroker()


def advance_order_once(order_id: str) -> dict | None:
    """Advance a single order by one valid step (used by simulator & tests)."""
    with SessionLocal() as db:
        order = db.query(Order).filter(Order.id == order_id).first()
        if not order or order.status in ("DELIVERED", "CANCELLED"):
            return None
        try:
            idx = ORDER_SEQUENCE.index(order.status)
        except ValueError:
            return None
        if idx + 1 >= len(ORDER_SEQUENCE):
            return None

        next_status = ORDER_SEQUENCE[idx + 1]
        now = utcnow()
        order.status = next_status
        order.updated_at = now
        db.add(
            OrderStatusHistory(
                id=generate_id("OSH"),
                order_id=order.id,
                status=next_status,
                note=STATUS_NOTES.get(next_status, f"Moved to {next_status}"),
                timestamp=now,
            )
        )
        db.commit()
        db.refresh(order)
        if next_status == "DELIVERED":
            try:
                award_loyalty_points_for_delivered_order(db, order)
            except Exception:
                pass
        try:
            notify_order_status(
                db,
                user_id=order.user_id,
                order_id=order.id,
                restaurant_name=order.restaurant_name,
                status=next_status,
            )
        except Exception:
            pass
        data = serialize_order(order)
        data["_user_id"] = order.user_id
        return data


async def run_order_simulator_loop(stop_event: asyncio.Event) -> None:
    """Periodically advance active orders through the realistic lifecycle."""
    settings = get_settings()
    interval = max(3, int(settings.ORDER_SIMULATOR_INTERVAL_SECONDS))
    logger.info("Order lifecycle simulator started (interval=%ss)", interval)

    while not stop_event.is_set():
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval)
            break
        except asyncio.TimeoutError:
            pass

        try:
            with SessionLocal() as db:
                active = (
                    db.query(Order.id, Order.user_id, Order.updated_at, Order.status)
                    .filter(Order.status.in_(ORDER_SEQUENCE[:-1]))
                    .all()
                )
            now = utcnow()
            for oid, uid, updated_at, _status in active:
                if updated_at.tzinfo is None:
                    from datetime import timezone
                    updated_at = updated_at.replace(tzinfo=timezone.utc)
                elapsed = (now - updated_at).total_seconds()
                if elapsed >= interval:
                    updated = advance_order_once(oid)
                    if updated:
                        target_uid = updated.pop("_user_id", uid)
                        await order_broker.publish(
                            target_uid,
                            {
                                "type": "order_status",
                                "order_id": updated["order_id"],
                                "status": updated["status"],
                                "restaurant_name": updated["restaurant_name"],
                                "eta_minutes": updated["eta_minutes"],
                                "updated_at": updated["updated_at"].isoformat(),
                                "note": STATUS_NOTES.get(updated["status"], ""),
                            },
                        )
        except Exception as exc:
            logger.exception("Simulator loop tick error: %s", exc)
