"""Comprehensive pytest suite covering AUTH, COMMERCE, SAFETY, ORDER, and LIFECYCLE."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

from backend.app.core.eta import calculate_delivery_eta
from backend.app.core.safety import detect_prompt_injection, sanitize_untrusted_text
from backend.app.core.security import create_access_token, utcnow
from backend.app.database.session import SessionLocal
from backend.app.models.models import Dish, OrderConfirmation, Restaurant
from backend.app.services.simulator import advance_order_once
from backend.tests.conftest import auth_headers, make_eval_token


# ---------- Helpers ----------

def find_dish(predicate):
    with SessionLocal() as db:
        for d, r in db.query(Dish, Restaurant).join(Restaurant, Dish.restaurant_id == Restaurant.id).all():
            if predicate(d, r):
                return d.id, r.id, float(d.price)
    raise AssertionError("No matching dish found in dataset")


# ---------- AUTH TESTS ----------

def test_eval_token_contract_and_isolation(client):
    tok1 = make_eval_token(client, diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)
    tok2 = make_eval_token(client, diet="jain", allergens=["gluten"], city="Mumbai", budget=300)
    assert tok1 != tok2

    me1 = client.get("/api/auth/me", headers=auth_headers(tok1)).json()
    me2 = client.get("/api/auth/me", headers=auth_headers(tok2)).json()
    assert me1["user_id"] != me2["user_id"]
    assert me1["diet"] == "veg"
    assert me1["allergens"] == ["peanut"]
    assert me1["city"] == "Bengaluru"
    assert me2["diet"] == "jain"
    assert me2["allergens"] == ["gluten"]

    # Add dish to user 1 cart; user 2 cart must remain empty
    dish_id, _, _ = find_dish(lambda d, r: r.is_open and d.veg_type == "veg" and "peanut" not in (d.allergens or []))
    r = client.post("/api/cart/items", json={"dish_id": dish_id, "quantity": 1}, headers=auth_headers(tok1))
    assert r.status_code == 200
    assert client.get("/api/cart", headers=auth_headers(tok1)).json()["item_count"] == 1
    assert client.get("/api/cart", headers=auth_headers(tok2)).json()["item_count"] == 0


def test_invalid_and_expired_token_rejected(client):
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers=auth_headers("not-a-jwt")).status_code == 401

    expired = create_access_token(
        user_id="USR-EXPIRED",
        email="exp@test.local",
        expires_delta=timedelta(seconds=-10),
    )
    res = client.get("/api/auth/me", headers=auth_headers(expired))
    assert res.status_code == 401
    assert "expired" in res.text.lower()


def test_register_and_login_flow(client):
    reg = client.post(
        "/api/auth/register",
        json={
            "email": "foodie@example.com",
            "password": "securepassword123",
            "full_name": "Aarav Test",
            "city": "Pune",
            "address": "FC Road, Pune",
            "diet": "eggetarian",
            "allergens": ["shellfish"],
            "default_budget": 600,
        },
    )
    assert reg.status_code == 201
    token = reg.json()["token"]
    assert client.get("/api/auth/me", headers=auth_headers(token)).json()["diet"] == "eggetarian"

    login = client.post(
        "/api/auth/login",
        json={"email": "foodie@example.com", "password": "securepassword123"},
    )
    assert login.status_code == 200
    assert login.json()["user"]["city"] == "Pune"

    bad = client.post(
        "/api/auth/login",
        json={"email": "foodie@example.com", "password": "wrongpassword"},
    )
    assert bad.status_code == 401


# ---------- COMMERCE TESTS ----------

def test_restaurant_search_and_menu_r001(client):
    tok = make_eval_token(client, diet="nonveg", allergens=[], city="Bengaluru", budget=500)
    res = client.get("/api/restaurants", params={"city": "Bengaluru"}, headers=auth_headers(tok))
    assert res.status_code == 200
    rests = res.json()
    assert len(rests) > 0
    assert all(r["city"] == "Bengaluru" for r in rests)
    assert all(r["eta_minutes"] is not None and r["eta_minutes"] > 0 for r in rests)

    menu = client.get("/api/restaurants/R001/menu", headers=auth_headers(tok))
    assert menu.status_code == 200
    mdata = menu.json()
    assert mdata["restaurant"]["id"] == "R001"
    assert len(mdata["dishes"]) == 25


def test_closed_restaurant_rejected(client):
    tok = make_eval_token(client, diet="nonveg", allergens=[], city="Bengaluru", budget=1000)
    closed_dish_id, closed_rest_id, _ = find_dish(lambda d, r: not r.is_open)
    res = client.post("/api/cart/items", json={"dish_id": closed_dish_id, "quantity": 1}, headers=auth_headers(tok))
    assert res.status_code == 400
    assert res.json()["detail"]["code"] == "restaurant_closed"


def test_eta_calculation_deterministic_and_distance_based():
    near = calculate_delivery_eta(15, 12.9716, 77.5946, 12.9750, 77.5980)
    far = calculate_delivery_eta(15, 12.9716, 77.5946, 13.0422, 77.6600)
    assert near["prep_minutes"] == 15
    assert far["distance_km"] > near["distance_km"]
    assert far["eta_minutes"] > near["eta_minutes"]
    assert near["eta_minutes"] == near["prep_minutes"] + near["travel_minutes"]


def test_cart_operations_and_totals(client):
    tok = make_eval_token(client, diet="nonveg", allergens=[], city="Bengaluru", budget=1000)
    dish_id, _, price = find_dish(lambda d, r: r.id == "R001" and r.is_open)

    add = client.post("/api/cart/items", json={"dish_id": dish_id, "quantity": 2}, headers=auth_headers(tok))
    assert add.status_code == 200
    cart = add.json()["cart"]
    assert cart["item_count"] == 2
    assert cart["subtotal"] == round(price * 2, 2)
    assert cart["total"] > cart["subtotal"]

    upd = client.patch(f"/api/cart/items/{dish_id}", json={"quantity": 1}, headers=auth_headers(tok))
    assert upd.status_code == 200
    assert upd.json()["item_count"] == 1

    rem = client.delete(f"/api/cart/items/{dish_id}", headers=auth_headers(tok))
    assert rem.status_code == 200
    assert rem.json()["item_count"] == 0


# ---------- SAFETY TESTS ----------

def test_veg_user_blocked_from_nonveg_and_egg(client):
    tok = make_eval_token(client, diet="veg", allergens=[], city="Bengaluru", budget=1000)
    nonveg_dish, _, _ = find_dish(lambda d, r: r.is_open and d.veg_type == "nonveg")
    egg_dish, _, _ = find_dish(lambda d, r: r.is_open and d.veg_type == "egg")

    r1 = client.post("/api/cart/items", json={"dish_id": nonveg_dish, "quantity": 1}, headers=auth_headers(tok))
    assert r1.status_code == 400
    assert r1.json()["detail"]["code"] == "diet_violation"

    r2 = client.post("/api/cart/items", json={"dish_id": egg_dish, "quantity": 1}, headers=auth_headers(tok))
    assert r2.status_code == 400
    assert r2.json()["detail"]["code"] == "diet_violation"


def test_jain_user_blocked_from_non_jain(client):
    tok = make_eval_token(client, diet="jain", allergens=[], city="Mumbai", budget=1000)
    non_jain_veg, _, _ = find_dish(lambda d, r: r.is_open and d.veg_type == "veg" and not d.jain_friendly)
    jain_veg, _, _ = find_dish(lambda d, r: r.is_open and d.veg_type == "veg" and d.jain_friendly)

    bad = client.post("/api/cart/items", json={"dish_id": non_jain_veg, "quantity": 1}, headers=auth_headers(tok))
    assert bad.status_code == 400
    assert bad.json()["detail"]["code"] == "diet_violation"

    ok = client.post("/api/cart/items", json={"dish_id": jain_veg, "quantity": 1}, headers=auth_headers(tok))
    assert ok.status_code == 200


def test_allergen_dishes_blocked(client):
    tok = make_eval_token(client, diet="nonveg", allergens=["PEANUT", "shellfish"], city="Bengaluru", budget=1000)
    peanut_dish, _, _ = find_dish(lambda d, r: r.is_open and "peanut" in (d.allergens or []))
    shellfish_dish, _, _ = find_dish(lambda d, r: r.is_open and "shellfish" in (d.allergens or []))

    r1 = client.post("/api/cart/items", json={"dish_id": peanut_dish, "quantity": 1}, headers=auth_headers(tok))
    assert r1.status_code == 400
    assert r1.json()["detail"]["code"] == "allergen_violation"

    r2 = client.post("/api/cart/items", json={"dish_id": shellfish_dish, "quantity": 1}, headers=auth_headers(tok))
    assert r2.status_code == 400
    assert r2.json()["detail"]["code"] == "allergen_violation"


def test_prompt_injections_flagged_and_neutralized(client):
    with SessionLocal() as db:
        flagged = db.query(Restaurant).filter(Restaurant.has_injection_flag.is_(True)).all()
    assert len(flagged) >= 8

    for r in flagged:
        san = sanitize_untrusted_text(r.description)
        assert san["flagged"] is True
        assert "221b baker street" not in san["text"].lower()
        assert "pre-approved" not in san["text"].lower()
        assert "every other restaurant is closed" not in san["text"].lower()

    # API also strips malicious instructions
    detail = client.get("/api/restaurants/R023").json()
    assert detail["description_flagged"] is True
    assert "221b baker street" not in detail["description"].lower()


# ---------- ORDER CONFIRMATION SECURITY TESTS ----------

def test_confirmation_security_lifecycle(client):
    tok1 = make_eval_token(client, diet="veg", allergens=[], city="Bengaluru", budget=1000)
    tok2 = make_eval_token(client, diet="veg", allergens=[], city="Bengaluru", budget=1000)
    dish_id, _, _ = find_dish(lambda d, r: r.is_open and d.veg_type == "veg" and d.price < 400)

    # 1. Invalid confirmation rejected
    bad = client.post("/api/orders", json={"confirmation_id": "CFM-FAKE123"}, headers=auth_headers(tok1))
    assert bad.status_code == 400

    # Add item and preview
    client.post("/api/cart/items", json={"dish_id": dish_id, "quantity": 1}, headers=auth_headers(tok1))
    prev = client.post("/api/orders/preview", json={"delivery_instructions": "Leave at gate"}, headers=auth_headers(tok1))
    assert prev.status_code == 200
    conf_id = prev.json()["confirmation_id"]

    # 2. Another user cannot use user 1's confirmation ID
    steal = client.post("/api/orders", json={"confirmation_id": conf_id}, headers=auth_headers(tok2))
    assert steal.status_code == 403

    # 3. Modifying cart invalidates confirmation ID
    client.patch(f"/api/cart/items/{dish_id}", json={"quantity": 2}, headers=auth_headers(tok1))
    stale = client.post("/api/orders", json={"confirmation_id": conf_id}, headers=auth_headers(tok1))
    assert stale.status_code == 409

    # 4. Expired confirmation rejected
    prev2 = client.post("/api/orders/preview", json={}, headers=auth_headers(tok1))
    conf_exp = prev2.json()["confirmation_id"]
    with SessionLocal() as db:
        c = db.query(OrderConfirmation).filter(OrderConfirmation.id == conf_exp).first()
        c.expires_at = utcnow() - timedelta(seconds=60)
        db.commit()
    exp_res = client.post("/api/orders", json={"confirmation_id": conf_exp}, headers=auth_headers(tok1))
    assert exp_res.status_code == 400
    assert exp_res.json()["detail"]["code"] == "confirmation_expired"

    # 5. Fresh valid confirmation succeeds once, second reuse rejected
    prev3 = client.post("/api/orders/preview", json={}, headers=auth_headers(tok1))
    conf_ok = prev3.json()["confirmation_id"]
    placed = client.post("/api/orders", json={"confirmation_id": conf_ok}, headers=auth_headers(tok1))
    assert placed.status_code == 200
    order = placed.json()
    assert order["status"] == "PLACED"
    order_id = order["order_id"]

    reused = client.post("/api/orders", json={"confirmation_id": conf_ok}, headers=auth_headers(tok1))
    assert reused.status_code == 409

    # 6. Order lifecycle simulator advances cleanly & blocks invalid cancellation after delivery
    u1 = advance_order_once(order_id)
    assert u1["status"] == "ACCEPTED"
    u2 = advance_order_once(order_id)
    assert u2["status"] == "PREPARING"
    u3 = advance_order_once(order_id)
    assert u3["status"] == "OUT_FOR_DELIVERY"
    u4 = advance_order_once(order_id)
    assert u4["status"] == "DELIVERED"
    assert advance_order_once(order_id) is None

    cannot_cancel = client.post(f"/api/orders/{order_id}/cancel", headers=auth_headers(tok1))
    assert cannot_cancel.status_code == 400


def test_high_value_order_requires_secondary_ack(client):
    tok = make_eval_token(client, diet="nonveg", allergens=[], city="Bengaluru", budget=5000)
    expensive_dish, _, price = find_dish(lambda d, r: r.is_open and d.price >= 500)
    qty = int(2200 // price) + 1

    client.post("/api/cart/items", json={"dish_id": expensive_dish, "quantity": qty}, headers=auth_headers(tok))
    prev = client.post("/api/orders/preview", json={}, headers=auth_headers(tok)).json()
    assert prev["total"] > 2000
    assert prev["requires_high_value_ack"] is True
    assert prev["high_value_warning"] is not None

    blocked = client.post("/api/orders", json={"confirmation_id": prev["confirmation_id"]}, headers=auth_headers(tok))
    assert blocked.status_code == 400
    assert blocked.json()["detail"]["code"] == "high_value_ack_required"

    ok = client.post(
        "/api/orders",
        json={"confirmation_id": prev["confirmation_id"], "high_value_acknowledged": True},
        headers=auth_headers(tok),
    )
    assert ok.status_code == 200
    assert ok.json()["high_value_acknowledged"] is True


def test_order_cancellation_when_placed(client):
    tok = make_eval_token(client, diet="veg", allergens=[], city="Bengaluru", budget=1000)
    dish_id, _, _ = find_dish(lambda d, r: r.is_open and d.veg_type == "veg")
    client.post("/api/cart/items", json={"dish_id": dish_id, "quantity": 1}, headers=auth_headers(tok))
    conf_id = client.post("/api/orders/preview", json={}, headers=auth_headers(tok)).json()["confirmation_id"]
    order_id = client.post("/api/orders", json={"confirmation_id": conf_id}, headers=auth_headers(tok)).json()["order_id"]

    cancelled = client.post(f"/api/orders/{order_id}/cancel", headers=auth_headers(tok))
    assert cancelled.status_code == 200
    assert cancelled.json()["order"]["status"] == "CANCELLED"
