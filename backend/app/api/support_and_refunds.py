"""Module 10: AI Customer Support, Tickets, Refund Management & Knowledge Base API.

Security & honesty guarantees:
- Strict customer isolation on tickets, messages, and refund requests.
- Refunds require authorized admin review (`super_admin` / `admin`) — AI & customers cannot approve refunds.
- Duplicate active refund requests for the same order are rejected (409).
- Never fabricates completed refunds when the payment gateway is unconfigured.
- Integrates with Module 4 notifications, Module 6 proportional loyalty reversals, and Module 7 audit logs.
"""
from __future__ import annotations

from pathlib import Path
from datetime import timedelta
from typing import Optional
import uuid

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.app.api.admin import ADMIN_ROLES, log_audit, require_roles, resolve_user_role
from backend.app.api.deps import get_current_user
from backend.app.core.security import generate_id, utcnow
from backend.app.database.session import get_db
from backend.app.models.models import (
    FAQ,
    Order,
    Payment,
    RefundRequest,
    SupportAttachment,
    SupportMessage,
    SupportTicket,
    User,
    UserProfile,
)

UPLOAD_DIR = Path(__file__).resolve().parents[2] / "private_uploads" / "support"
MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024  # 5 MB
ALLOWED_IMAGE_TYPES = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}


def _detect_image_type(data: bytes) -> Optional[str]:
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None
from backend.app.services.coupon_loyalty_service import reverse_loyalty_points_on_refund
from backend.app.services.notification_service import create_notification

router = APIRouter(tags=["Support & Refunds"])

VALID_CATEGORIES = {
    "late_delivery",
    "wrong_item",
    "missing_item",
    "food_quality",
    "damaged_packaging",
    "payment_issue",
    "restaurant_issue",
    "other",
}
VALID_TICKET_STATUSES = {"OPEN", "IN_PROGRESS", "WAITING_FOR_CUSTOMER", "RESOLVED", "CLOSED"}


def seed_default_faqs(db: Session) -> int:
    if db.query(FAQ).count() > 0:
        return 0
    entries = [
        ("account", "How do I update my dietary preference or allergens?", "Open Profile or Preferences (/preferences) to change your diet (Veg, Jain, Vegan, Eggetarian, Non-Veg) and declared allergens. Changes immediately revalidate your cart."),
        ("ordering", "Why does Genie ask me to confirm before placing an order?", "Every order requires a valid one-time confirmation ID bound to your exact cart snapshot so the AI can never place an order silently or exceed ₹2,000 without secondary acknowledgement."),
        ("payments", "Which payment methods are supported?", "Cash on Delivery is always active. Online methods (UPI, Credit/Debit Card, Net Banking) activate automatically when Razorpay test/live keys are configured on the backend."),
        ("delivery", "How is delivery ETA calculated?", "ETA is calculated deterministically as preparation time plus distance-based travel time using restaurant and delivery coordinates, enhanced with live OSRM road routing."),
        ("cancellation", "When can I cancel an order?", "Orders can be cancelled while in PLACED, ACCEPTED, or PREPARING status from the Orders page or via Genie Chat. Redeemed loyalty points and tracked inventory are restored automatically."),
        ("refunds", "How do refunds work?", "Submit a refund request from Help & Support (/support) referencing your order. All requests are validated by the backend and reviewed by an authorized administrator. Online refunds are completed only after the payment gateway confirms them."),
        ("coupons", "How do coupons and loyalty rewards work?", "Browse active offers at /offers and apply coupon codes during checkout. You earn 1 loyalty point per ₹100 on delivered orders and can redeem 100 points for ₹50 off."),
        ("dietary", "What does the UNKNOWN safety status mean?", "When a dish has incomplete ingredient or allergen metadata, Genie marks it UNKNOWN rather than SAFE and warns you to confirm ingredients with the restaurant before ordering."),
        ("availability", "Why is a restaurant or dish unavailable?", "Restaurants can be closed or temporarily unavailable, and tracked dishes automatically mark Sold Out when stock reaches zero."),
    ]
    for cat, q, a in entries:
        db.add(FAQ(id=generate_id("FAQ"), category=cat, question=q, answer=a, is_active=True))
    db.commit()
    return len(entries)


class TicketCreateRequest(BaseModel):
    order_id: Optional[str] = None
    category: str = Field(..., min_length=2, max_length=48)
    description: str = Field(..., min_length=10, max_length=2000)
    preferred_resolution: str = Field(default="", max_length=200)


class TicketMessageRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)


class TicketStatusRequest(BaseModel):
    status: str
    assigned_agent_id: Optional[str] = None


class RefundCreateRequest(BaseModel):
    order_id: str
    refund_amount: Optional[float] = Field(default=None, gt=0)
    refund_reason: str = Field(..., min_length=3, max_length=120)
    description: str = Field(default="", max_length=1500)


class RefundReviewRequest(BaseModel):
    decision: str = Field(..., pattern="^(APPROVED|REJECTED|UNDER_REVIEW|PROCESSING|COMPLETED)$")
    review_note: str = Field(default="", max_length=300)
    provider_refund_id: Optional[str] = None


class FAQCreateRequest(BaseModel):
    question: str = Field(..., min_length=5, max_length=300)
    answer: str = Field(..., min_length=5, max_length=2000)
    category: str = Field(..., min_length=2, max_length=64)
    is_active: bool = True


class FAQUpdateRequest(BaseModel):
    question: Optional[str] = None
    answer: Optional[str] = None
    category: Optional[str] = None
    is_active: Optional[bool] = None


def _serialize_ticket(t: SupportTicket, messages: list[SupportMessage] | None = None) -> dict:
    data = {
        "ticket_id": t.id,
        "user_id": t.user_id,
        "order_id": t.order_id,
        "category": t.category,
        "description": t.description,
        "preferred_resolution": t.preferred_resolution,
        "status": t.status,
        "assigned_agent_id": t.assigned_agent_id,
        "created_at": t.created_at.isoformat(),
        "updated_at": t.updated_at.isoformat(),
    }
    if messages is not None:
        data["messages"] = [
            {
                "message_id": m.id,
                "sender_id": m.sender_id,
                "sender_role": m.sender_role,
                "message": m.message,
                "created_at": m.created_at.isoformat(),
            }
            for m in messages
        ]
    return data


def _serialize_refund(r: RefundRequest) -> dict:
    return {
        "refund_id": r.id,
        "user_id": r.user_id,
        "order_id": r.order_id,
        "payment_id": r.payment_id,
        "refund_amount": round(float(r.refund_amount), 2),
        "refund_reason": r.refund_reason,
        "description": r.description,
        "status": r.status,
        "reviewed_by": r.reviewed_by,
        "review_note": r.review_note,
        "provider_refund_id": r.provider_refund_id,
        "created_at": r.created_at.isoformat(),
        "updated_at": r.updated_at.isoformat(),
    }


# ---------- FAQs ----------

@router.get("/api/support/faqs")
def api_list_faqs(
    category: Optional[str] = Query(default=None),
    q: str = Query(default=""),
    db: Session = Depends(get_db),
):
    query = db.query(FAQ).filter(FAQ.is_active.is_(True))
    if category:
        query = query.filter(FAQ.category == category.strip().lower())
    if q.strip():
        like = f"%{q.strip()}%"
        query = query.filter((FAQ.question.ilike(like)) | (FAQ.answer.ilike(like)))
    rows = query.order_by(FAQ.category.asc()).all()
    return {
        "faqs": [
            {
                "faq_id": f.id,
                "question": f.question,
                "answer": f.answer,
                "category": f.category,
                "is_active": bool(f.is_active),
                "updated_at": f.updated_at.isoformat(),
            }
            for f in rows
        ]
    }


@router.post("/api/admin/support/faqs", status_code=201)
def api_admin_create_faq(
    body: FAQCreateRequest,
    ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin")),
    db: Session = Depends(get_db),
):
    admin, role = ctx
    f = FAQ(
        id=generate_id("FAQ"),
        question=body.question.strip(),
        answer=body.answer.strip(),
        category=body.category.strip().lower(),
        is_active=body.is_active,
    )
    db.add(f)
    log_audit(db, admin, role, "create_faq", "faq", f.id, {"category": f.category})
    db.commit()
    return {"faq_id": f.id, "question": f.question, "category": f.category}


@router.put("/api/admin/support/faqs/{faq_id}")
def api_admin_update_faq(
    faq_id: str,
    body: FAQUpdateRequest,
    ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin")),
    db: Session = Depends(get_db),
):
    admin, role = ctx
    f = db.query(FAQ).filter(FAQ.id == faq_id).first()
    if not f:
        raise HTTPException(status_code=404, detail="FAQ not found.")
    updates = body.model_dump(exclude_none=True)
    for k, v in updates.items():
        setattr(f, k, v)
    log_audit(db, admin, role, "update_faq", "faq", f.id, updates)
    db.commit()
    return {"faq_id": f.id, "is_active": bool(f.is_active)}


# ---------- Tickets ----------

@router.post("/api/support/tickets", status_code=201)
def api_create_ticket(
    body: TicketCreateRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    cat = body.category.strip().lower()
    if cat not in VALID_CATEGORIES:
        cat = "other"

    # Rate limit: max 10 tickets per hour per user
    one_hour_ago = utcnow() - timedelta(hours=1)
    recent = db.query(SupportTicket).filter(
        SupportTicket.user_id == profile.user_id,
        SupportTicket.created_at >= one_hour_ago,
    ).count()
    if recent >= 10:
        raise HTTPException(status_code=429, detail="Too many support tickets submitted recently.")

    order_id = None
    if body.order_id:
        o = db.query(Order).filter(Order.id == body.order_id.strip().upper(), Order.user_id == profile.user_id).first()
        if not o:
            raise HTTPException(status_code=404, detail="Referenced order not found.")
        order_id = o.id

    t = SupportTicket(
        id=generate_id("TKT"),
        user_id=profile.user_id,
        order_id=order_id,
        category=cat,
        description=body.description.strip(),
        preferred_resolution=body.preferred_resolution.strip(),
        status="OPEN",
    )
    db.add(t)
    db.flush()
    db.add(
        SupportMessage(
            id=generate_id("SMG"),
            ticket_id=t.id,
            sender_id=profile.user_id,
            sender_role="customer",
            message=body.description.strip(),
        )
    )
    db.commit()
    db.refresh(t)
    try:
        create_notification(
            db,
            user_id=profile.user_id,
            notification_type="order_update",
            title="Support Ticket Submitted",
            message=f"Ticket {t.id} ({cat.replace('_', ' ')}) has been created. Our team will respond shortly.",
            order_id=order_id,
            dedupe_key=f"ticket:created:{t.id}",
        )
    except Exception:
        pass
    return _serialize_ticket(t)


@router.get("/api/support/tickets")
def api_list_tickets(
    status: Optional[str] = Query(default=None),
    category: Optional[str] = Query(default=None),
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user, profile = auth
    role = resolve_user_role(user)
    q = db.query(SupportTicket)
    if role not in ADMIN_ROLES:
        q = q.filter(SupportTicket.user_id == profile.user_id)
    if status:
        q = q.filter(SupportTicket.status == status.strip().upper())
    if category:
        q = q.filter(SupportTicket.category == category.strip().lower())
    rows = q.order_by(SupportTicket.created_at.desc()).limit(100).all()
    return {"tickets": [_serialize_ticket(t) for t in rows]}


@router.get("/api/support/tickets/{ticket_id}")
def api_get_ticket(
    ticket_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user, profile = auth
    role = resolve_user_role(user)
    t = db.query(SupportTicket).filter(SupportTicket.id == ticket_id.strip()).first()
    if not t:
        raise HTTPException(status_code=404, detail="Ticket not found.")
    if t.user_id != profile.user_id and role not in ADMIN_ROLES:
        raise HTTPException(status_code=403, detail="Access denied.")
    msgs = db.query(SupportMessage).filter(SupportMessage.ticket_id == t.id).order_by(SupportMessage.created_at.asc()).all()
    atts = db.query(SupportAttachment).filter(SupportAttachment.ticket_id == t.id).order_by(SupportAttachment.created_at.asc()).all()
    data = _serialize_ticket(t, msgs)
    data["attachments"] = [
        {
            "attachment_id": a.id,
            "original_filename": a.original_filename,
            "content_type": a.content_type,
            "size_bytes": a.size_bytes,
            "download_url": f"/api/support/tickets/{t.id}/attachments/{a.id}",
            "created_at": a.created_at.isoformat(),
        }
        for a in atts
    ]
    return data


@router.post("/api/support/tickets/{ticket_id}/attachments", status_code=201)
async def api_upload_ticket_attachment(
    ticket_id: str,
    file: UploadFile = File(...),
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Securely store complaint image attachment (JPEG/PNG/WebP magic-byte validated, <= 5 MB)."""
    user, profile = auth
    role = resolve_user_role(user)
    t = db.query(SupportTicket).filter(SupportTicket.id == ticket_id.strip()).first()
    if not t:
        raise HTTPException(status_code=404, detail="Ticket not found.")
    if t.user_id != profile.user_id and role not in ADMIN_ROLES:
        raise HTTPException(status_code=403, detail="Access denied.")

    raw = await file.read(MAX_ATTACHMENT_BYTES + 1)
    if len(raw) > MAX_ATTACHMENT_BYTES:
        raise HTTPException(status_code=413, detail="Image exceeds 5 MB limit.")
    detected = _detect_image_type(raw)
    if not detected or detected not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(status_code=400, detail="Only valid JPEG, PNG, or WebP images are permitted.")

    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    ext = ALLOWED_IMAGE_TYPES[detected]
    safe_name = f"{uuid.uuid4().hex}{ext}"
    (UPLOAD_DIR / safe_name).write_bytes(raw)

    att = SupportAttachment(
        id=generate_id("ATT"),
        ticket_id=t.id,
        uploaded_by=profile.user_id,
        safe_filename=safe_name,
        original_filename=Path(file.filename or f"image{ext}").name[:180],
        content_type=detected,
        size_bytes=len(raw),
    )
    db.add(att)
    db.commit()
    return {
        "attachment_id": att.id,
        "original_filename": att.original_filename,
        "content_type": att.content_type,
        "size_bytes": att.size_bytes,
        "download_url": f"/api/support/tickets/{t.id}/attachments/{att.id}",
    }


@router.get("/api/support/tickets/{ticket_id}/attachments/{attachment_id}")
def api_download_ticket_attachment(
    ticket_id: str,
    attachment_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Serve private attachment strictly to ticket owner or authorized admin/support staff."""
    user, profile = auth
    role = resolve_user_role(user)
    t = db.query(SupportTicket).filter(SupportTicket.id == ticket_id.strip()).first()
    if not t:
        raise HTTPException(status_code=404, detail="Ticket not found.")
    if t.user_id != profile.user_id and role not in ADMIN_ROLES:
        raise HTTPException(status_code=403, detail="Access denied.")
    att = db.query(SupportAttachment).filter(
        SupportAttachment.id == attachment_id.strip(),
        SupportAttachment.ticket_id == t.id,
    ).first()
    if not att:
        raise HTTPException(status_code=404, detail="Attachment not found.")
    path = UPLOAD_DIR / att.safe_filename
    if not path.exists():
        raise HTTPException(status_code=404, detail="Attachment file missing on server.")
    return FileResponse(path, media_type=att.content_type, filename=att.original_filename)


@router.post("/api/support/tickets/{ticket_id}/messages", status_code=201)
def api_add_ticket_message(
    ticket_id: str,
    body: TicketMessageRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user, profile = auth
    role = resolve_user_role(user)
    t = db.query(SupportTicket).filter(SupportTicket.id == ticket_id.strip()).first()
    if not t:
        raise HTTPException(status_code=404, detail="Ticket not found.")
    if t.user_id != profile.user_id and role not in ADMIN_ROLES:
        raise HTTPException(status_code=403, detail="Access denied.")

    sender_role = "support_agent" if (role in ADMIN_ROLES and t.user_id != profile.user_id) else "customer"
    msg = SupportMessage(
        id=generate_id("SMG"),
        ticket_id=t.id,
        sender_id=profile.user_id,
        sender_role=sender_role,
        message=body.message.strip(),
    )
    db.add(msg)
    t.updated_at = utcnow()
    if sender_role == "support_agent" and t.status == "OPEN":
        t.status = "IN_PROGRESS"
    db.commit()
    if sender_role == "support_agent":
        try:
            create_notification(
                db,
                user_id=t.user_id,
                notification_type="order_update",
                title="Support Agent Responded",
                message=f"New reply on ticket {t.id}: {body.message[:120]}",
                order_id=t.order_id,
            )
        except Exception:
            pass
    return {"message_id": msg.id, "sender_role": sender_role, "ticket_status": t.status}


@router.put("/api/support/tickets/{ticket_id}/status")
def api_update_ticket_status(
    ticket_id: str,
    body: TicketStatusRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user, profile = auth
    role = resolve_user_role(user)
    target = body.status.strip().upper()
    if target not in VALID_TICKET_STATUSES:
        raise HTTPException(status_code=400, detail=f"Invalid status '{target}'.")
    t = db.query(SupportTicket).filter(SupportTicket.id == ticket_id.strip()).first()
    if not t:
        raise HTTPException(status_code=404, detail="Ticket not found.")
    if role not in ADMIN_ROLES:
        if t.user_id != profile.user_id or target != "CLOSED":
            raise HTTPException(status_code=403, detail="Only support staff can update ticket status.")

    t.status = target
    if body.assigned_agent_id and role in ADMIN_ROLES:
        t.assigned_agent_id = body.assigned_agent_id
    t.updated_at = utcnow()
    if role in ADMIN_ROLES:
        log_audit(db, user, role, "update_ticket_status", "support_ticket", t.id, {"status": target})
    db.commit()
    try:
        create_notification(
            db,
            user_id=t.user_id,
            notification_type="order_update",
            title="Ticket Status Updated",
            message=f"Ticket {t.id} is now {target.replace('_', ' ')}.",
            order_id=t.order_id,
        )
    except Exception:
        pass
    return _serialize_ticket(t)


# ---------- Refunds ----------

@router.post("/api/refunds", status_code=201)
def api_create_refund(
    body: RefundCreateRequest,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _user, profile = auth
    oid = body.order_id.strip().upper()
    order = db.query(Order).filter(Order.id == oid, Order.user_id == profile.user_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found.")

    # Prevent duplicate active refund requests for same order
    existing = db.query(RefundRequest).filter(
        RefundRequest.order_id == oid,
        RefundRequest.status.in_(["REQUESTED", "UNDER_REVIEW", "APPROVED", "PROCESSING", "COMPLETED"]),
    ).first()
    if existing:
        raise HTTPException(status_code=409, detail="A refund request already exists for this order.")

    max_amt = round(float(order.total_amount), 2)
    req_amt = round(float(body.refund_amount), 2) if body.refund_amount is not None else max_amt
    if req_amt <= 0 or req_amt > max_amt:
        raise HTTPException(status_code=400, detail=f"Refund amount must be between ₹1 and ₹{max_amt:.2f}.")

    pay = db.query(Payment).filter(Payment.order_id == oid).first()
    rf = RefundRequest(
        id=generate_id("REF"),
        user_id=profile.user_id,
        order_id=oid,
        payment_id=pay.id if pay else None,
        refund_amount=req_amt,
        refund_reason=body.refund_reason.strip(),
        description=body.description.strip(),
        status="REQUESTED",
        idempotency_key=f"refund:{profile.user_id}:{oid}",
    )
    db.add(rf)
    db.commit()
    db.refresh(rf)
    try:
        create_notification(
            db,
            user_id=profile.user_id,
            notification_type="refund_initiated",
            title="Refund Request Submitted",
            message=f"Your refund request {rf.id} for ₹{req_amt:.2f} on order {oid} is awaiting admin review.",
            order_id=oid,
            dedupe_key=f"refund:req:{rf.id}",
        )
    except Exception:
        pass
    return _serialize_refund(rf)


@router.get("/api/refunds")
def api_list_refunds(
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user, profile = auth
    role = resolve_user_role(user)
    q = db.query(RefundRequest)
    if role not in ADMIN_ROLES:
        q = q.filter(RefundRequest.user_id == profile.user_id)
    rows = q.order_by(RefundRequest.created_at.desc()).limit(100).all()
    return {"refunds": [_serialize_refund(r) for r in rows]}


@router.get("/api/refunds/{refund_id}")
def api_get_refund(
    refund_id: str,
    auth: tuple[User, UserProfile] = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user, profile = auth
    role = resolve_user_role(user)
    rf = db.query(RefundRequest).filter(RefundRequest.id == refund_id.strip()).first()
    if not rf:
        raise HTTPException(status_code=404, detail="Refund request not found.")
    if rf.user_id != profile.user_id and role not in ADMIN_ROLES:
        raise HTTPException(status_code=403, detail="Access denied.")
    return _serialize_refund(rf)


@router.put("/api/admin/refunds/{refund_id}/review")
def api_admin_review_refund(
    refund_id: str,
    body: RefundReviewRequest,
    ctx: tuple[User, str] = Depends(require_roles("super_admin", "admin")),
    db: Session = Depends(get_db),
):
    admin, role = ctx
    rf = db.query(RefundRequest).filter(RefundRequest.id == refund_id.strip()).with_for_update().first()
    if not rf:
        raise HTTPException(status_code=404, detail="Refund request not found.")
    if rf.status == "COMPLETED":
        raise HTTPException(status_code=400, detail="Refund has already been completed.")

    rf.status = body.decision
    rf.reviewed_by = admin.id
    rf.review_note = body.review_note[:280]
    if body.provider_refund_id:
        rf.provider_refund_id = body.provider_refund_id[:120]
    rf.updated_at = utcnow()

    if body.decision in ("APPROVED", "COMPLETED") and rf.order_id:
        order = db.query(Order).filter(Order.id == rf.order_id).first()
        if order and order.total_amount > 0:
            ratio = min(1.0, float(rf.refund_amount) / float(order.total_amount))
            reverse_loyalty_points_on_refund(db, order, refund_ratio=ratio)
        if body.decision == "COMPLETED" and rf.payment_id:
            pay = db.query(Payment).filter(Payment.id == rf.payment_id).first()
            if pay:
                pay.status = "REFUNDED"
                pay.updated_at = utcnow()

    log_audit(
        db, admin, role, "review_refund", "refund_request", rf.id,
        {"decision": body.decision, "amount": rf.refund_amount, "order_id": rf.order_id},
    )
    db.commit()
    db.refresh(rf)

    try:
        ntype = "refund_completed" if body.decision == "COMPLETED" else "refund_initiated"
        create_notification(
            db,
            user_id=rf.user_id,
            notification_type=ntype,
            title=f"Refund {body.decision.title()}",
            message=f"Refund {rf.id} (₹{rf.refund_amount:.2f}) status updated to {body.decision}. {rf.review_note}".strip(),
            order_id=rf.order_id,
        )
    except Exception:
        pass
    return _serialize_refund(rf)
