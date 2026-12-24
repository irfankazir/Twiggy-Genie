"""Tests for Module 2: Advanced Dietary & Allergen Management (Vegan, 10 allergens, UNKNOWN)."""
from __future__ import annotations

from backend.app.core.safety import validate_dish_for_user
from backend.app.database.session import SessionLocal
from backend.app.models.models import Dish, Restaurant
from backend.tests.conftest import auth_headers, make_eval_token


def _find_dish(predicate):
    with SessionLocal() as db:
        for d, r in db.query(Dish, Restaurant).join(Restaurant, Dish.restaurant_id == Restaurant.id).all():
            if predicate(d, r):
                return d.id, r.id
    raise AssertionError("No matching dish")


def test_vegan_and_three_state_safety_statuses():
    # Dairy dish is UNSAFE for vegan
    dairy_res = validate_dish_for_user("vegan", [], "veg", False, ["dairy"], dish_name="Paneer Butter Masala")
    assert dairy_res["status"] == "UNSAFE"
    assert dairy_res["safe"] is False

    # Plain veg dish without dairy/egg is SAFE for vegan
    plain_res = validate_dish_for_user("vegan", [], "veg", False, [], dish_name="Masala Dosa")
    assert plain_res["status"] == "SAFE"
    assert plain_res["safe"] is True

    # Missing allergens metadata MUST return UNKNOWN (never SAFE!)
    missing_res = validate_dish_for_user("veg", ["peanut"], "veg", False, None, dish_name="Mystery Curry")
    assert missing_res["status"] == "UNKNOWN"
    assert missing_res["safe"] is False
    assert missing_res["allergen_unknown"] is True

    # Custom unverifiable allergen returns UNKNOWN
    custom_res = validate_dish_for_user("veg", [], "veg", False, [], dish_name="Masala Dosa", other_allergens=["kiwi"])
    assert custom_res["status"] == "UNKNOWN"
    assert custom_res["safe"] is False


def test_preferences_endpoints_and_isolation(client):
    tok1 = make_eval_token(client, diet="veg", allergens=[], city="Bengaluru", budget=500)
    tok2 = make_eval_token(client, diet="nonveg", allergens=[], city="Mumbai", budget=800)

    upd = client.put(
        "/api/preferences",
        json={
            "diet": "vegan",
            "allergens": ["peanut", "sesame", "mustard", "fish"],
            "other_allergens": ["celery"],
            "dietary_notes": "Strict vegan please",
            "default_budget": 400,
        },
        headers=auth_headers(tok1),
    )
    assert upd.status_code == 200
    data = upd.json()
    assert data["diet"] == "vegan"
    assert "sesame" in data["allergens"]
    assert "mustard" in data["allergens"]
    assert "celery" in data["other_allergens"]

    # User 2 completely unaffected
    p2 = client.get("/api/preferences", headers=auth_headers(tok2)).json()
    assert p2["diet"] == "nonveg"
    assert p2["allergens"] == []

    # Allergens catalog exposes all 10 core allergens
    ac = client.get("/api/preferences/allergens", headers=auth_headers(tok1)).json()
    assert len(ac["catalog"]) == 10


def test_food_safety_validate_alternatives_and_cart_block(client):
    tok = make_eval_token(client, diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)
    peanut_dish, _ = _find_dish(lambda d, r: r.is_open and "peanut" in (d.allergens or []))

    # Validate endpoint flags peanut dish as UNSAFE
    val = client.post("/api/food-safety/validate", json={"dish_ids": [peanut_dish]}, headers=auth_headers(tok))
    assert val.status_code == 200
    r0 = val.json()["results"][0]
    assert r0["status"] == "UNSAFE"
    assert "peanut" in r0["allergen_conflicts"]

    # Direct cart addition blocked by backend
    cart_bad = client.post("/api/cart/items", json={"dish_id": peanut_dish, "quantity": 1}, headers=auth_headers(tok))
    assert cart_bad.status_code == 400
    assert cart_bad.json()["detail"]["code"] == "allergen_violation"

    # Safe alternatives returned
    alt = client.get(f"/api/food-safety/alternatives/{peanut_dish}", headers=auth_headers(tok))
    assert alt.status_code == 200
    assert len(alt.json()["alternatives"]) > 0
    for a in alt.json()["alternatives"]:
        assert a["status"] == "SAFE"
        assert "peanut" not in [x.lower() for x in a["allergens"]]


def test_changing_preferences_invalidates_pending_confirmation(client):
    tok = make_eval_token(client, diet="nonveg", allergens=[], city="Bengaluru", budget=1000)
    dairy_dish, _ = _find_dish(lambda d, r: r.is_open and d.veg_type == "veg" and "dairy" in (d.allergens or []))

    client.post("/api/cart/items", json={"dish_id": dairy_dish, "quantity": 1}, headers=auth_headers(tok))
    conf_id = client.post("/api/orders/preview", json={}, headers=auth_headers(tok)).json()["confirmation_id"]

    # Now switch to vegan -> confirmation invalidated!
    client.put("/api/preferences", json={"diet": "vegan", "allergens": ["dairy"]}, headers=auth_headers(tok))
    place_res = client.post("/api/orders", json={"confirmation_id": conf_id}, headers=auth_headers(tok))
    assert place_res.status_code in (400, 409)
