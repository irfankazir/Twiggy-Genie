"""Tests for Module 10: AI Customer Support Tickets, Refunds & Knowledge Base FAQs."""
from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app.core.security import decode_access_token
from backend.app.database.session import SessionLocal
from backend.app.main import app
from backend.app.models.models import User
from backend.app.api.support_and_refunds import seed_default_faqs
from backend.tests.test_api_and_safety import find_dish

client = TestClient(app)


def _user(role: str = "user") -> tuple[str, str]:
    r = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 1500},
    )
    assert r.status_code == 200
    tok = r.json()["token"]
    uid = decode_access_token(tok)["sub"]
    if role != "user":
        with SessionLocal() as db:
            u = db.query(User).filter(User.id == uid).first()
            u.role = role
            u.is_admin = role in {"admin", "super_admin"}
            db.commit()
    return tok, uid


def test_faqs_tickets_isolation_and_refund_authorization():
    with SessionLocal() as db:
        seed_default_faqs(db)

    tok_a, _ = _user("user")
    tok_b, _ = _user("user")
    adm_tok, _ = _user("admin")
    ha = {"Authorization": f"Bearer {tok_a}"}
    hb = {"Authorization": f"Bearer {tok_b}"}
    hadm = {"Authorization": f"Bearer {adm_tok}"}

    # Public FAQs seeded
    faqs = client.get("/api/support/faqs").json()["faqs"]
    assert len(faqs) >= 9

    # Place real order for user A
    dish_id, _, _ = find_dish(lambda d, r: r.is_open and d.veg_type == "veg")
    client.post("/api/cart/items", json={"dish_id": dish_id, "quantity": 1}, headers=ha)
    conf = client.post("/api/orders/preview", json={}, headers=ha).json()["confirmation_id"]
    order = client.post(
        "/api/orders",
        json={"confirmation_id": conf, "high_value_acknowledged": True},
        headers=ha,
    ).json()
    oid = order["order_id"]

    # Create ticket & isolate from user B
    tkt = client.post(
        "/api/support/tickets",
        json={"order_id": oid, "category": "late_delivery", "description": "Order is delayed beyond ETA."},
        headers=ha,
    )
    assert tkt.status_code == 201, tkt.text
    tid = tkt.json()["ticket_id"]
    assert client.get(f"/api/support/tickets/{tid}", headers=hb).status_code == 403

    # Admin replies & updates status
    rep = client.post(f"/api/support/tickets/{tid}/messages", json={"message": "Checking with rider now."}, headers=hadm)
    assert rep.status_code == 201
    assert rep.json()["sender_role"] == "support_agent"

    # Refund request validation: over-amount rejected, duplicate rejected, customer approval blocked (403)
    over = client.post(
        "/api/refunds",
        json={"order_id": oid, "refund_amount": order["total"] + 500, "refund_reason": "Too high"},
        headers=ha,
    )
    assert over.status_code == 400

    rf = client.post(
        "/api/refunds",
        json={"order_id": oid, "refund_amount": 50.0, "refund_reason": "Missing item"},
        headers=ha,
    )
    assert rf.status_code == 201, rf.text
    rid = rf.json()["refund_id"]

    dup = client.post(
        "/api/refunds",
        json={"order_id": oid, "refund_amount": 50.0, "refund_reason": "Duplicate"},
        headers=ha,
    )
    assert dup.status_code == 409

    # Customer cannot approve own refund (403)
    assert client.put(
        f"/api/admin/refunds/{rid}/review",
        json={"decision": "APPROVED"},
        headers=ha,
    ).status_code == 403

    # Admin approves refund
    rev = client.put(
        f"/api/admin/refunds/{rid}/review",
        json={"decision": "APPROVED", "review_note": "Verified missing item"},
        headers=hadm,
    )
    assert rev.status_code == 200
    assert rev.json()["status"] == "APPROVED"

    # Attachment security: executable rejected (400), valid PNG saved & isolated
    bad_up = client.post(
        f"/api/support/tickets/{tid}/attachments",
        files={"file": ("evil.exe", b"MZ\x90\x00notanimage", "application/octet-stream")},
        headers=ha,
    )
    assert bad_up.status_code == 400

    png_bytes = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
    ok_up = client.post(
        f"/api/support/tickets/{tid}/attachments",
        files={"file": ("damage.png", png_bytes, "image/png")},
        headers=ha,
    )
    assert ok_up.status_code == 201, ok_up.text
    att_url = ok_up.json()["download_url"]
    assert client.get(att_url, headers=hb).status_code == 403
    assert client.get(att_url, headers=ha).status_code == 200
    assert client.get(att_url, headers=hadm).status_code == 200
