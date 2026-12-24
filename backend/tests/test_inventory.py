"""Tests for Module 9: Inventory, Stock Alerts, Order Deduct/Restore & Restaurant Availability."""
from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app.core.security import decode_access_token
from backend.app.database.session import SessionLocal
from backend.app.main import app
from backend.app.models.models import Dish, User
from backend.tests.test_api_and_safety import find_dish

client = TestClient(app)


def _user_with_role(role: str = "user") -> tuple[str, str]:
    r = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 2000},
    )
    assert r.status_code == 200
    tok = r.json()["token"]
    uid = decode_access_token(tok)["sub"]
    with SessionLocal() as db:
        u = db.query(User).filter(User.id == uid).first()
        u.role = role
        u.is_admin = role in {"admin", "super_admin"}
        db.commit()
    return tok, uid


def test_stock_adjust_alerts_order_deduct_restore_and_rbac():
    cust_tok, _ = _user_with_role("user")
    mgr_tok, _ = _user_with_role("restaurant_manager")
    hc = {"Authorization": f"Bearer {cust_tok}"}
    hm = {"Authorization": f"Bearer {mgr_tok}"}

    dish_id, rest_id, _ = find_dish(lambda d, r: r.is_open and d.veg_type == "veg")

    # Regular customer blocked from mutating inventory
    assert client.put(f"/api/inventory/{dish_id}", json={"available_quantity": 5}, headers=hc).status_code == 403

    # Manager sets stock=3, threshold=3 -> generates ONE low_stock alert
    r1 = client.put(
        f"/api/inventory/{dish_id}",
        json={"available_quantity": 3, "low_stock_threshold": 3, "is_available": True},
        headers=hm,
    )
    assert r1.status_code == 200, r1.text
    assert r1.json()["status"] == "low_stock"

    # Negative stock rejected
    neg = client.post(f"/api/inventory/{dish_id}/adjust", json={"delta": -10, "reason": "bad"}, headers=hm)
    assert neg.status_code == 400

    alerts = client.get("/api/inventory/alerts?unresolved_only=true", headers=hm).json()["alerts"]
    dish_alerts = [a for a in alerts if a["dish_id"] == dish_id]
    assert len(dish_alerts) == 1

    # Customer places order for qty=2 -> stock becomes 1
    assert client.post("/api/cart/items", json={"dish_id": dish_id, "quantity": 2}, headers=hc).status_code == 200
    conf_id = client.post("/api/orders/preview", json={}, headers=hc).json()["confirmation_id"]
    order = client.post(
        "/api/orders",
        json={"confirmation_id": conf_id, "high_value_acknowledged": True},
        headers=hc,
    )
    assert order.status_code == 200, order.text
    oid = order.json()["order_id"]
    assert client.get(f"/api/inventory/{dish_id}").json()["available_quantity"] == 1

    # Attempting to order 2 more when only 1 left is blocked!
    client.post("/api/cart/items", json={"dish_id": dish_id, "quantity": 2}, headers=hc)
    conf2 = client.post("/api/orders/preview", json={}, headers=hc).json()["confirmation_id"]
    oversell = client.post(
        "/api/orders",
        json={"confirmation_id": conf2, "high_value_acknowledged": True},
        headers=hc,
    )
    assert oversell.status_code == 409

    # Cancelling the first order restores stock back to 3!
    assert client.post(f"/api/orders/{oid}/cancel", json={"reason": "Restock test"}, headers=hc).status_code == 200
    assert client.get(f"/api/inventory/{dish_id}").json()["available_quantity"] == 3

    # Export CSV works
    csv_r = client.get(f"/api/inventory/export?restaurant_id={rest_id}", headers=hm)
    assert csv_r.status_code == 200
    assert "text/csv" in csv_r.headers.get("content-type", "")

    # Reset dish back to untracked stock so other tests are unaffected
    with SessionLocal() as db:
        d = db.query(Dish).filter(Dish.id == dish_id).first()
        d.stock_quantity = None
        d.is_available = True
        db.commit()


def test_restaurant_availability_toggle_blocks_orders():
    mgr_tok, _ = _user_with_role("restaurant_manager")
    hm = {"Authorization": f"Bearer {mgr_tok}"}

    upd = client.put(
        "/api/restaurants/R001/availability",
        json={"availability_status": "temporarily_unavailable", "accepts_orders": False, "override_note": "Kitchen maintenance"},
        headers=hm,
    )
    assert upd.status_code == 200
    assert upd.json()["accepts_orders"] is False

    # Restore R001 back to open!
    restore = client.put(
        "/api/restaurants/R001/availability",
        json={"availability_status": "open", "accepts_orders": True, "override_note": ""},
        headers=hm,
    )
    assert restore.status_code == 200
    assert restore.json()["accepts_orders"] is True
