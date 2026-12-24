"""REST & SSE endpoints for Live Order & Payment Notifications."""
from __future__ import annotations

import asyncio
import json
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from backend.app.api.deps import get_current_user
from backend.app.database.session import get_db
from backend.app.models.models import User, UserProfile
from backend.app.services.notification_service import (
    get_or_create_preferences,
    get_unread_count,
    list_notifications,
    mark_all_read,
    mark_notification_read,
    notification_broker,
    serialize_preferences,
    update_preferences,
)

router = APIRouter(tags=["Notifications"])


class NotificationPreferencesUpdate(BaseModel):
    order_notifications: Optional[bool] = None
    payment_notifications: Optional[bool] = None
    promo_notifications: Optional[bool] = None
    in_app_enabled: Optional[bool] = None
    email_enabled: Optional[bool] = None


@router.get("/api/notifications")
def api_list_notifications(
    unread_only: bool = Query(default=False),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    return list_notifications(db, profile.user_id, unread_only=unread_only, limit=limit, offset=offset)


@router.get("/api/notifications/unread-count")
def api_unread_count(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    return {"unread_count": get_unread_count(db, profile.user_id)}


@router.patch("/api/notifications/{notification_id}/read")
def api_mark_read(
    notification_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    updated = mark_notification_read(db, profile.user_id, notification_id)
    if not updated:
        raise HTTPException(status_code=404, detail="Notification not found.")
    return {
        "notification": updated,
        "unread_count": get_unread_count(db, profile.user_id),
    }


@router.patch("/api/notifications/read-all")
def api_mark_all_read(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    count = mark_all_read(db, profile.user_id)
    return {"marked_read": count, "unread_count": 0}


@router.get("/api/notifications/stream")
async def api_notifications_stream(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
):
    """Authenticated, user-isolated SSE stream pushing real-time order & payment notifications."""
    _user, profile = auth
    user_id = profile.user_id
    queue = notification_broker.subscribe(user_id)

    async def event_generator():
        try:
            yield f"event: connected\ndata: {json.dumps({'status': 'connected'})}\n\n"
            while True:
                try:
                    payload = await asyncio.wait_for(queue.get(), timeout=20.0)
                    yield f"event: notification\ndata: {json.dumps(payload)}\n\n"
                except asyncio.TimeoutError:
                    yield ": keep-alive\n\n"
        except asyncio.CancelledError:
            pass
        finally:
            notification_broker.unsubscribe(user_id, queue)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/api/notification-preferences")
def api_get_notification_preferences(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    return serialize_preferences(get_or_create_preferences(db, profile.user_id))


@router.put("/api/notification-preferences")
def api_update_notification_preferences(
    body: NotificationPreferencesUpdate,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    return update_preferences(db, profile.user_id, body.model_dump(exclude_none=True))
