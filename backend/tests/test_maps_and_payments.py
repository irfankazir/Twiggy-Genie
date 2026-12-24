"""Tests for Saved Addresses, Map Routing/Tracking, Razorpay Verification & COD."""
from __future__ import annotations

import hashlib
import hmac

from backend.app.database.session import SessionLocal
from backend.app.models.models import Dish, Restaurant
from backend.app.services.payment_service import verify_razorpay_signature, verify_webhook_signature
from backend.tests.conftest import auth_headers, make_eval_token


def _find_open_veg_dish():
    with SessionLocal() as db:
        for d, r in db.query(Dish, Restaurant).join(Restaurant, Dish.restaurant_id == Restaurant.id).all():
            if r.is_open and d.veg_type == "veg" and d.price < 400:
                return d.id, r.id, float(d.price)
    raise AssertionError("No veg dish found")


def test_address_crud_and_user_isolation(client):
    tok1 = make_eval_token(client, diet="veg", allergens=[], city="Bengaluru", budget=500)
    tok2 = make_eval_token(client, diet="veg", allergens=[], city="Mumbai", budget=500)

    created = client.post(
        "/api/addresses",
        json={
            "label": "Home",
            "address_line": "100 Feet Road, Indiranagar, Bengaluru",
            "city": "Bengaluru",
            "lat": 12.9784,
            "lng": 77.6408,
            "is_default": True,
        },
        headers=auth_headers(tok1),
    )
    assert created.status_code == 201
    addr_id = created.json()["id"]

    # User 1 sees address; User 2 cannot see or delete it
    assert len(client.get("/api/addresses", headers=auth_headers(tok1)).json()) == 1
    assert len(client.get("/api/addresses", headers=auth_headers(tok2)).json()) == 0
    assert client.delete(f"/api/addresses/{addr_id}", headers=auth_headers(tok2)).status_code == 404

    # Default address synced to profile
    me1 = client.get("/api/auth/me", headers=auth_headers(tok1)).json()
    assert me1["address"] == "100 Feet Road, Indiranagar, Bengaluru"

    # Invalid geocode query rejected gracefully
    bad_geo = client.get("/api/maps/geocode", params={"q": "ab"})
    assert bad_geo.status_code == 422


def test_map_route_and_missing_restaurant(client):
    tok = make_eval_token(client, diet="veg", allergens=[], city="Bengaluru", budget=500)
    r = client.get("/api/maps/route", params={"restaurant_id": "R001"}, headers=auth_headers(tok))
    assert r.status_code == 200
    data = r.json()
    assert data["restaurant"]["id"] == "R001"
    assert data["distance_km"] > 0
    assert data["travel_minutes"] >= 4
    assert len(data["polyline"]) >= 2
    assert data["route_source"] in ("osrm", "haversine_fallback")

    missing = client.get("/api/maps/route", params={"restaurant_id": "R999"}, headers=auth_headers(tok))
    assert missing.status_code == 404


def test_payment_config_never_exposes_secret(client):
    cfg = client.get("/api/payments/config")
    assert cfg.status_code == 200
    body = cfg.json()
    assert "razorpay_key_secret" not in body
    assert "secret" not in str(body).lower()
    method_ids = {m["id"] for m in body["supported_methods"]}
    assert {"upi", "card", "debit_card", "netbanking", "cod"}.issubset(method_ids)


def test_cod_payment_idempotency_and_tracking_map(client):
    tok1 = make_eval_token(client, diet="veg", allergens=[], city="Bengaluru", budget=1000)
    tok2 = make_eval_token(client, diet="veg", allergens=[], city="Bengaluru", budget=1000)
    dish_id, _, _ = _find_open_veg_dish()

    client.post("/api/cart/items", json={"dish_id": dish_id, "quantity": 1}, headers=auth_headers(tok1))
    conf_id = client.post("/api/orders/preview", json={}, headers=auth_headers(tok1)).json()["confirmation_id"]

    # Confirm COD
    pay_res = client.post(
        "/api/payments/cod/confirm",
        json={"confirmation_id": conf_id, "idempotency_key": "idem-cod-001"},
        headers=auth_headers(tok1),
    )
    assert pay_res.status_code == 200
    pdata = pay_res.json()
    assert pdata["confirmed"] is True
    assert pdata["payment"]["status"] == "PENDING"
    assert pdata["payment"]["payment_method"] == "cod"
    order_id = pdata["order"]["order_id"]
    payment_id = pdata["payment"]["payment_id"]

    # Duplicate request with same idempotency key prevented
    dup = client.post(
        "/api/payments/cod/confirm",
        json={"confirmation_id": conf_id, "idempotency_key": "idem-cod-001"},
        headers=auth_headers(tok1),
    )
    assert dup.status_code == 200
    assert dup.json()["duplicate_prevented"] is True

    # Ownership isolation on payment & tracking map
    assert client.get(f"/api/payments/{payment_id}", headers=auth_headers(tok2)).status_code == 404
    assert client.get(f"/api/orders/{order_id}/tracking-map", headers=auth_headers(tok2)).status_code == 404

    # Tracking map for owner
    tmap = client.get(f"/api/orders/{order_id}/tracking-map", headers=auth_headers(tok1))
    assert tmap.status_code == 200
    tm = tmap.json()
    assert tm["order_id"] == order_id
    assert tm["simulated_tracking"] is True
    assert tm["rider"]["simulated"] is True


def test_razorpay_signature_hmac_helpers():
    secret = "rzp_test_secret_12345"
    oid = "order_ABC123"
    pid = "pay_XYZ789"
    valid_sig = hmac.new(secret.encode(), f"{oid}|{pid}".encode(), hashlib.sha256).hexdigest()

    assert verify_razorpay_signature(oid, pid, valid_sig, secret) is True
    assert verify_razorpay_signature(oid, pid, "bad_sig", secret) is False

    body = b'{"event":"payment.captured"}'
    wh_sig = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    assert verify_webhook_signature(body, wh_sig, secret) is True
    assert verify_webhook_signature(body, "wrong", secret) is False
