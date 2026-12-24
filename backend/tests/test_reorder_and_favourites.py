"""Tests for Module 8: Smart Reorder, Order History & Persistent Favourites."""
from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app.main import app
from backend.tests.test_api_and_safety import find_dish

client = TestClient(app)


def _eval_user(diet: str = "nonveg", allergens: list[str] | None = None) -> str:
    r = client.post(
        "/api/eval/token",
        json={"diet": diet, "allergens": allergens or [], "city": "Bengaluru", "budget": 1500},
    )
    assert r.status_code == 200
    return r.json()["token"]


def test_order_history_reorder_safety_and_favourites():
    tok_a = _eval_user(diet="nonveg", allergens=[])
    tok_b = _eval_user(diet="veg", allergens=[])
    ha = {"Authorization": f"Bearer {tok_a}"}
    hb = {"Authorization": f"Bearer {tok_b}"}

    # Order a non-veg dish
    nv_dish_id, rest_id, _ = find_dish(lambda d, r: r.is_open and d.veg_type == "nonveg")
    assert client.post("/api/cart/items", json={"dish_id": nv_dish_id, "quantity": 1}, headers=ha).status_code == 200
    conf_id = client.post("/api/orders/preview", json={}, headers=ha).json()["confirmation_id"]
    order = client.post(
        "/api/orders",
        json={"confirmation_id": conf_id, "high_value_acknowledged": True},
        headers=ha,
    ).json()
    oid = order["order_id"]

    # Order history filter & isolation
    hist_a = client.get("/api/orders/history?status=all", headers=ha).json()
    assert hist_a["total"] == 1
    assert hist_a["orders"][0]["order_id"] == oid
    hist_b = client.get("/api/orders/history?status=all", headers=hb).json()
    assert hist_b["total"] == 0

    # Dry-run reorder succeeds while user is still nonveg
    dry = client.post(f"/api/orders/{oid}/reorder", json={"dry_run": True}, headers=ha).json()
    assert len(dry["eligible_items"]) == 1
    assert dry["added_to_cart"] is False

    # Change user diet to veg -> reorder MUST BLOCK non-veg dish and offer safe alternatives!
    client.put("/api/profile", json={"diet": "veg"}, headers=ha)
    upd = client.patch("/api/profile", json={"diet": "veg"}, headers=ha)
    if upd.status_code != 200:
        client.put("/api/preferences", json={"diet": "veg"}, headers=ha)
    re_blocked = client.post(f"/api/orders/{oid}/reorder", json={"dry_run": True}, headers=ha).json()
    assert len(re_blocked["blocked_items"]) == 1
    assert len(re_blocked["eligible_items"]) == 0

    # Order Again returns real history
    oa = client.get("/api/recommendations/order-again", headers=ha).json()
    assert oa["has_history"] is True
    assert len(oa["frequently_ordered_dishes"]) >= 1

    # Favourites CRUD + isolation
    assert client.post(f"/api/favourites/restaurants/{rest_id}", headers=ha).status_code == 201
    assert client.post(f"/api/favourites/dishes/{nv_dish_id}", headers=ha).status_code == 201
    assert len(client.get("/api/favourites/restaurants", headers=ha).json()["restaurants"]) == 1
    assert len(client.get("/api/favourites/dishes", headers=ha).json()["dishes"]) == 1
    assert len(client.get("/api/favourites/restaurants", headers=hb).json()["restaurants"]) == 0
    assert client.delete(f"/api/favourites/restaurants/{rest_id}", headers=ha).status_code == 200
    assert client.delete(f"/api/favourites/dishes/{nv_dish_id}", headers=ha).status_code == 200
    assert len(client.get("/api/favourites/restaurants", headers=ha).json()["restaurants"]) == 0
