"""Tests for Module 4: Live Order & Payment Notifications."""
from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.services.simulator import advance_order_once
from backend.tests.test_api_and_safety import find_dish

client = TestClient(app)


def _create_eval_user(diet: str = "veg", city: str = "Bengaluru", budget: int = 1000) -> str:
    r = client.post(
        "/api/eval/token",
        json={"diet": diet, "allergens": [], "city": city, "budget": budget},
    )
    assert r.status_code == 200, r.text
    return r.json()["token"]


def _place_real_order(token: str) -> dict:
    headers = {"Authorization": f"Bearer {token}"}
    dish_id, _, _ = find_dish(lambda d, r: r.is_open and d.veg_type == "veg")
    add = client.post(
        "/api/cart/items",
        json={"dish_id": dish_id, "quantity": 1},
        headers=headers,
    )
    assert add.status_code == 200, add.text
    prev = client.post("/api/orders/preview", json={}, headers=headers)
    assert prev.status_code == 200, prev.text
    conf_id = prev.json()["confirmation_id"]
    placed = client.post(
        "/api/orders",
        json={"confirmation_id": conf_id, "high_value_acknowledged": True},
        headers=headers,
    )
    assert placed.status_code == 200, placed.text
    return placed.json()


def test_order_lifecycle_generates_deduplicated_notifications():
    token = _create_eval_user()
    headers = {"Authorization": f"Bearer {token}"}

    order = _place_real_order(token)
    oid = order["order_id"]

    # Order placement created 1 unread notification
    res = client.get("/api/notifications", headers=headers)
    assert res.status_code == 200
    data = res.json()
    assert data["unread_count"] == 1
    assert data["notifications"][0]["notification_type"] == "order_placed"
    assert data["notifications"][0]["order_id"] == oid
    assert data["notifications"][0]["restaurant_name"] == order["restaurant_name"]

    # Advance through ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
    expected_statuses = ["order_accepted", "order_preparing", "order_out_for_delivery", "order_delivered"]
    for _ in expected_statuses:
        assert advance_order_once(oid) is not None

    res2 = client.get("/api/notifications", headers=headers)
    assert res2.status_code == 200
    types = {n["notification_type"] for n in res2.json()["notifications"]}
    assert "order_placed" in types
    for t in expected_statuses:
        assert t in types
    assert res2.json()["unread_count"] == 5

    # Read single notification
    first_id = res2.json()["notifications"][0]["notification_id"]
    mr = client.patch(f"/api/notifications/{first_id}/read", headers=headers)
    assert mr.status_code == 200
    assert mr.json()["unread_count"] == 4

    # Mark all read
    ma = client.patch("/api/notifications/read-all", headers=headers)
    assert ma.status_code == 200
    assert ma.json()["unread_count"] == 0

    uc = client.get("/api/notifications/unread-count", headers=headers)
    assert uc.status_code == 200
    assert uc.json()["unread_count"] == 0


def test_cancel_order_notification_and_user_isolation():
    tok_a = _create_eval_user()
    tok_b = _create_eval_user()
    ha = {"Authorization": f"Bearer {tok_a}"}
    hb = {"Authorization": f"Bearer {tok_b}"}

    order_a = _place_real_order(tok_a)
    oid_a = order_a["order_id"]

    cancel = client.post(f"/api/orders/{oid_a}/cancel", json={"reason": "Changed mind"}, headers=ha)
    assert cancel.status_code == 200

    na = client.get("/api/notifications", headers=ha).json()
    types_a = {n["notification_type"] for n in na["notifications"]}
    assert "order_placed" in types_a
    assert "order_cancelled" in types_a

    # User B must NOT see User A's notifications or mark them read
    nb = client.get("/api/notifications", headers=hb).json()
    assert nb["total"] == 0
    notif_id_a = na["notifications"][0]["notification_id"]
    forbidden = client.patch(f"/api/notifications/{notif_id_a}/read", headers=hb)
    assert forbidden.status_code == 404


def test_notification_preferences_and_promo_opt_in():
    token = _create_eval_user()
    headers = {"Authorization": f"Bearer {token}"}

    pref = client.get("/api/notification-preferences", headers=headers)
    assert pref.status_code == 200
    p = pref.json()
    assert p["order_notifications"] is True
    assert p["payment_notifications"] is True
    assert p["promo_notifications"] is False  # Opt-in only
    assert p["in_app_enabled"] is True

    # Disable order notifications and verify new order does not create one
    upd = client.put(
        "/api/notification-preferences",
        json={"order_notifications": False, "promo_notifications": True},
        headers=headers,
    )
    assert upd.status_code == 200
    assert upd.json()["order_notifications"] is False
    assert upd.json()["promo_notifications"] is True

    _place_real_order(token)
    assert client.get("/api/notifications/unread-count", headers=headers).json()["unread_count"] == 0
