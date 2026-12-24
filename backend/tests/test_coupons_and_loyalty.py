"""Tests for Module 6: Coupons, Offers, Loyalty Rewards & Admin Coupon Management."""
from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app.database.session import SessionLocal
from backend.app.main import app
from backend.app.models.models import LoyaltyAccount, User
from backend.app.services.coupon_loyalty_service import seed_default_coupons
from backend.app.services.simulator import advance_order_once
from backend.tests.test_api_and_safety import find_dish

client = TestClient(app)


def _eval_user(budget: int = 2000) -> tuple[str, str]:
    from backend.app.core.security import decode_access_token
    r = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": budget},
    )
    assert r.status_code == 200
    tok = r.json()["token"]
    uid = decode_access_token(tok)["sub"]
    return tok, uid


def test_public_coupons_apply_remove_and_order_discount():
    with SessionLocal() as db:
        seed_default_coupons(db)

    tok, _uid = _eval_user()
    h = {"Authorization": f"Bearer {tok}"}

    coupons = client.get("/api/coupons").json()["coupons"]
    codes = {c["code"] for c in coupons}
    assert "WELCOME10" in codes
    assert "FREEDEL" in codes

    # Add enough veg items to clear min order
    dish_id, _, price = find_dish(lambda d, r: r.is_open and d.veg_type == "veg" and d.price >= 150)
    qty = 2 if price < 300 else 1
    assert client.post("/api/cart/items", json={"dish_id": dish_id, "quantity": qty}, headers=h).status_code == 200

    # Invalid coupon rejected
    bad = client.post("/api/coupons/validate", json={"code": "NOPE999"}, headers=h)
    assert bad.status_code == 404

    # Apply WELCOME10 and verify backend discount calculation
    app_res = client.post("/api/coupons/apply", json={"code": "WELCOME10"}, headers=h)
    assert app_res.status_code == 200, app_res.text
    cart = app_res.json()["cart"]
    assert cart["coupon_code"] == "WELCOME10"
    assert cart["coupon_discount"] > 0
    assert cart["total"] >= 0

    # Remove coupon clears discount
    rem = client.delete("/api/coupons/remove", headers=h)
    assert rem.status_code == 200
    assert rem.json()["cart"]["coupon_code"] is None
    assert rem.json()["cart"]["coupon_discount"] == 0.0

    # Re-apply and place real order; verify discount persists & points awarded on delivery
    assert client.post("/api/coupons/apply", json={"code": "WELCOME10"}, headers=h).status_code == 200
    prev = client.post("/api/orders/preview", json={}, headers=h).json()
    assert prev["coupon_code"] == "WELCOME10"
    order = client.post(
        "/api/orders",
        json={"confirmation_id": prev["confirmation_id"], "high_value_acknowledged": True},
        headers=h,
    ).json()
    assert order["coupon_code"] == "WELCOME10"
    assert order["coupon_discount"] > 0

    # Advance to DELIVERED -> earn loyalty points
    for _ in range(4):
        advance_order_once(order["order_id"])

    bal = client.get("/api/loyalty/balance", headers=h).json()
    assert bal["total_points_earned"] >= 1
    txs = client.get("/api/loyalty/transactions", headers=h).json()["transactions"]
    assert any(t["transaction_type"] == "earn" and t["order_id"] == order["order_id"] for t in txs)


def test_loyalty_redeem_and_cancel_restore():
    tok, uid = _eval_user()
    h = {"Authorization": f"Bearer {tok}"}

    # Credit 120 real points in DB for redemption test
    with SessionLocal() as db:
        acct = db.query(LoyaltyAccount).filter(LoyaltyAccount.user_id == uid).first()
        if not acct:
            from backend.app.services.coupon_loyalty_service import get_or_create_loyalty_account
            acct = get_or_create_loyalty_account(db, uid)
        acct.points_balance = 120
        acct.total_points_earned = 120
        db.commit()

    dish_id, _, _ = find_dish(lambda d, r: r.is_open and d.veg_type == "veg" and d.price >= 150)
    assert client.post("/api/cart/items", json={"dish_id": dish_id, "quantity": 1}, headers=h).status_code == 200

    red = client.post("/api/loyalty/redeem", json={"points": 100}, headers=h)
    assert red.status_code == 200, red.text
    assert red.json()["loyalty_discount"] == 50.0

    prev = client.post("/api/orders/preview", json={}, headers=h).json()
    assert prev["loyalty_points_redeemed"] == 100
    order = client.post(
        "/api/orders",
        json={"confirmation_id": prev["confirmation_id"], "high_value_acknowledged": True},
        headers=h,
    ).json()
    assert client.get("/api/loyalty/balance", headers=h).json()["points_balance"] == 20

    # Cancel order restores redeemed points
    assert client.post(f"/api/orders/{order['order_id']}/cancel", json={"reason": "Test"}, headers=h).status_code == 200
    assert client.get("/api/loyalty/balance", headers=h).json()["points_balance"] == 120


def test_admin_coupon_authorization_and_crud():
    tok, uid = _eval_user()
    h = {"Authorization": f"Bearer {tok}"}

    # Non-admin blocked (403)
    assert client.get("/api/admin/coupons", headers=h).status_code == 403
    assert client.post(
        "/api/admin/coupons",
        json={"code": "ADM50", "description": "Admin test", "discount_type": "fixed", "discount_value": 50},
        headers=h,
    ).status_code == 403

    # Grant admin flag in DB and verify CRUD
    with SessionLocal() as db:
        u = db.query(User).filter(User.id == uid).first()
        u.is_admin = True
        db.commit()

    created = client.post(
        "/api/admin/coupons",
        json={
            "code": "TESTADM50",
            "description": "Flat 50 admin offer",
            "discount_type": "fixed",
            "discount_value": 50,
            "minimum_order_amount": 150,
            "usage_limit": 10,
            "per_user_limit": 1,
        },
        headers=h,
    )
    assert created.status_code == 201, created.text
    cid = created.json()["coupon_id"]

    upd = client.put(f"/api/admin/coupons/{cid}", json={"is_active": False}, headers=h)
    assert upd.status_code == 200
    assert upd.json()["is_active"] is False

    listed = client.get("/api/admin/coupons", headers=h).json()["coupons"]
    assert any(c["code"] == "TESTADM50" for c in listed)
