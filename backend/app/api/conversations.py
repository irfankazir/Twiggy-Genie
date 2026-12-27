"""Conversation persistence and SSE streaming chat endpoint."""
from __future__ import annotations

import json
import logging
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from sse_starlette.sse import EventSourceResponse

from backend.agent.graph import run_genie_turn
from backend.agent.llm import LLMConfigError
from backend.app.api.deps import get_current_token, get_current_user
from backend.app.core.security import generate_id, utcnow
from backend.app.database.session import SessionLocal, get_db
from backend.app.models.models import Conversation, ConversationMessage, User, UserProfile
from backend.app.schemas.schemas import (
    ChatRequest,
    ConversationOut,
    CreateConversationRequest,
    MessageOut,
)

router = APIRouter(prefix="/api", tags=["Conversations & Genie Chat"])
logger = logging.getLogger(__name__)


def _ensure_conversation(db: Session, user_id: str, conv_id: str | None, first_message: str) -> Conversation:
    if conv_id:
        conv = db.query(Conversation).filter(Conversation.id == conv_id).first()
        if not conv or conv.user_id != user_id:
            raise HTTPException(status_code=404, detail="Conversation not found.")
        return conv
    title = (first_message or "New craving").strip()[:60]
    if len(first_message) > 60:
        title += "…"
    conv = Conversation(id=generate_id("CONV"), user_id=user_id, title=title)
    db.add(conv)
    db.commit()
    db.refresh(conv)
    return conv


@router.get("/conversations", response_model=List[ConversationOut])
def list_conversations(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user, _ = auth
    convs = (
        db.query(Conversation)
        .filter(Conversation.user_id == user.id)
        .order_by(Conversation.updated_at.desc())
        .all()
    )
    out = []
    for c in convs:
        cnt = db.query(ConversationMessage).filter(ConversationMessage.conversation_id == c.id).count()
        out.append(
            ConversationOut(
                id=c.id,
                title=c.title,
                created_at=c.created_at,
                updated_at=c.updated_at,
                message_count=cnt,
            )
        )
    return out


@router.post("/conversations", response_model=ConversationOut)
def create_conversation(
    payload: CreateConversationRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user, _ = auth
    conv = Conversation(id=generate_id("CONV"), user_id=user.id, title=payload.title.strip() or "New craving")
    db.add(conv)
    db.commit()
    db.refresh(conv)
    return ConversationOut(
        id=conv.id,
        title=conv.title,
        created_at=conv.created_at,
        updated_at=conv.updated_at,
        message_count=0,
    )


@router.delete("/conversations/{conversation_id}")
def delete_conversation(
    conversation_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user, _ = auth
    conv = db.query(Conversation).filter(Conversation.id == conversation_id).first()
    if not conv or conv.user_id != user.id:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    db.delete(conv)
    db.commit()
    return {"deleted": True}


@router.get("/conversations/{conversation_id}/messages", response_model=List[MessageOut])
def get_messages(
    conversation_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user, _ = auth
    conv = db.query(Conversation).filter(Conversation.id == conversation_id).first()
    if not conv or conv.user_id != user.id:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    msgs = (
        db.query(ConversationMessage)
        .filter(ConversationMessage.conversation_id == conv.id)
        .order_by(ConversationMessage.created_at.asc())
        .all()
    )
    return [
        MessageOut(
            id=m.id,
            conversation_id=m.conversation_id,
            role=m.role,
            content=m.content,
            tool_traces=list(m.tool_traces or []),
            metadata_json=dict(m.metadata_json or {}),
            created_at=m.created_at,
        )
        for m in msgs
    ]


@router.post("/chat/stream")
async def chat_stream(
    payload: ChatRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    token: str = Depends(get_current_token),
    db: Session = Depends(get_db),
):
    user, profile = auth
    conv = _ensure_conversation(db, user.id, payload.conversation_id, payload.message)

    # Save user message immediately
    user_msg = ConversationMessage(
        id=generate_id("MSG"),
        conversation_id=conv.id,
        role="user",
        content=payload.message.strip(),
        tool_traces=[],
        metadata_json={},
    )
    db.add(user_msg)
    conv.updated_at = utcnow()
    db.commit()

    # Load prior conversation history for multi-turn state
    prior_rows = (
        db.query(ConversationMessage)
        .filter(ConversationMessage.conversation_id == conv.id, ConversationMessage.id != user_msg.id)
        .order_by(ConversationMessage.created_at.asc())
        .all()
    )
    history = [{"role": r.role, "content": r.content} for r in prior_rows]

    profile_dict = {
        "user_id": user.id,
        "city": profile.city,
        "address": profile.address,
        "diet": profile.diet,
        "allergens": list(profile.allergens or []),
        "default_budget": float(profile.default_budget),
    }
    conv_id = conv.id

    async def event_generator():
        yield {"event": "conversation", "data": json.dumps({"conversation_id": conv_id})}
        try:
            async for evt in run_genie_turn(
                bearer_token=token,
                user_profile=profile_dict,
                history=history,
                user_message=payload.message.strip(),
                high_value_acknowledged_flag=payload.high_value_acknowledged,
            ):
                if evt["event"] == "done":
                    d = evt["data"]
                    with SessionLocal() as sdb:
                        msg_row = ConversationMessage(
                            id=generate_id("MSG"),
                            conversation_id=conv_id,
                            role="assistant",
                            content=d["content"],
                            tool_traces=d.get("tool_traces", []),
                            metadata_json={
                                "recommendations": d.get("recommendations", []),
                                "order_preview": d.get("order_preview"),
                                "placed_order": d.get("placed_order"),
                            },
                        )
                        sdb.add(msg_row)
                        c = sdb.query(Conversation).filter(Conversation.id == conv_id).first()
                        if c:
                            c.updated_at = utcnow()
                        sdb.commit()
                        saved_id = msg_row.id
                    d["conversation_id"] = conv_id
                    d["message_id"] = saved_id
                    yield {"event": "done", "data": json.dumps(d, default=str)}
                else:
                    yield {"event": evt["event"], "data": json.dumps(evt["data"], default=str)}

        except LLMConfigError as exc:
            err_msg = str(exc)
            with SessionLocal() as sdb:
                sdb.add(
                    ConversationMessage(
                        id=generate_id("MSG"),
                        conversation_id=conv_id,
                        role="assistant",
                        content=err_msg,
                        tool_traces=[],
                        metadata_json={"error_code": "llm_not_configured"},
                    )
                )
                sdb.commit()
            yield {
                "event": "error",
                "data": json.dumps({"code": "llm_not_configured", "message": err_msg}),
            }

        except Exception:
            logger.exception("Genie agent execution failed")

            yield {
                "event": "error",
                "data": json.dumps({
                    "code": "agent_error",
                    "message": "Genie encountered an error. Please try again.",
                }),
            }

    return EventSourceResponse(
        event_generator(),
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )
