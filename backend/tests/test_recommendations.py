"""Comprehensive tests for Module 1: AI-Powered Food Recommendation Engine."""
from __future__ import annotations

from backend.app.database.session import SessionLocal
from backend.app.models.models import Dish, Restaurant
from backend.tests.conftest import auth_headers, make_eval_token


def _find_dish(predicate):
    with SessionLocal() as db:
        for d, r in db.query(Dish, Restaurant).join(Restaurant, Dish.restaurant_id == Restaurant.id).all():
            if predicate(d, r):
                return d.id, r.id, r.cuisine, float(d.price)
    raise AssertionError("No matching dish")


def test_recommendations_respect_diet_allergen_budget_and_open_status(client):
    tok = make_eval_token(client, diet="jain", allergens=["dairy"], city="Bengaluru", budget=300)
    res = client.get("/api/recommendations/dishes", params={"max_price": 300, "limit": 15}, headers=auth_headers(tok))
    assert res.status_code == 200
    items = res.json()["items"]
    assert len(items) > 0
    for d in items:
        assert d["veg_type"] == "veg"
        assert d["jain_friendly"] is True
        assert "dairy" not in [a.lower() for a in d["allergens"]]
        assert d["price"] <= 300
        assert d["is_open"] is True
        assert len(d["reasons"]) >= 1
        assert d["dish_image_url"] is not None
        assert "restaurant_image_url" not in d


def test_restaurant_recommendations_separate_images_and_cuisine_filter(client):
    tok = make_eval_token(client, diet="veg", allergens=[], city="Bengaluru", budget=500)
    res = client.get("/api/recommendations/restaurants", params={"cuisine": "South Indian"}, headers=auth_headers(tok))
    assert res.status_code == 200
    items = res.json()["items"]
    assert len(items) > 0
    for r in items:
        assert r["cuisine"] == "South Indian"
        assert r["is_open"] is True
        assert "restaurant_image_url" in r
        assert "dish_image_url" not in r
        assert len(r["reasons"]) >= 1


def test_feedback_dislike_suppresses_and_isolation_enforced(client):
    tok1 = make_eval_token(client, diet="veg", allergens=[], city="Bengaluru", budget=500)
    tok2 = make_eval_token(client, diet="veg", allergens=[], city="Bengaluru", budget=500)

    picks1 = client.get("/api/recommendations/dishes", params={"limit": 5}, headers=auth_headers(tok1)).json()["items"]
    target_id = picks1[0]["id"]

    # User 1 dislikes target dish
    fb = client.post(
        "/api/recommendations/feedback",
        json={"target_type": "dish", "target_id": target_id, "feedback": "dislike"},
        headers=auth_headers(tok1),
    )
    assert fb.status_code == 200

    # User 1 no longer gets disliked dish; User 2's feedback list remains isolated/empty
    picks1_after = client.get("/api/recommendations/dishes", params={"limit": 20}, headers=auth_headers(tok1)).json()["items"]
    assert all(d["id"] != target_id for d in picks1_after)
    assert len(client.get("/api/recommendations/feedback", headers=auth_headers(tok2)).json()) == 0

    # Unauthenticated feedback rejected
    assert client.post("/api/recommendations/feedback", json={"target_type": "dish", "target_id": target_id, "feedback": "like"}).status_code == 401


def test_similar_dishes_and_honest_trending_labels(client):
    tok = make_eval_token(client, diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)
    dish_id, _, _, _ = _find_dish(lambda d, r: r.is_open and d.veg_type == "veg" and "paneer" in d.name.lower())

    sim = client.get(f"/api/recommendations/similar/{dish_id}", headers=auth_headers(tok))
    assert sim.status_code == 200
    sdata = sim.json()
    assert sdata["reference_dish"]["id"] == dish_id
    for item in sdata["items"]:
        assert item["id"] != dish_id
        assert item["veg_type"] == "veg"
        assert "peanut" not in [a.lower() for a in item["allergens"]]

    tr = client.get("/api/recommendations/trending", headers=auth_headers(tok))
    assert tr.status_code == 200
    tdata = tr.json()
    assert tdata["trending_dishes"]["data_source"] in ("order_activity", "dataset_rating")
    assert tdata["popular_near_you"]["data_source"] == "dataset_rating"
    assert len(tdata["popular_near_you"]["items"]) > 0
    assert len(tdata["trending_dishes"]["items"]) > 0


def test_personalization_after_real_order_and_view_history(client):
    tok = make_eval_token(client, diet="veg", allergens=[], city="Bengaluru", budget=600)
    dish_id, _, cuisine, _ = _find_dish(lambda d, r: r.is_open and d.veg_type == "veg")

    # Record view + place real order
    client.post("/api/recommendations/view", json={"target_type": "dish", "target_id": dish_id}, headers=auth_headers(tok))
    client.post("/api/cart/items", json={"dish_id": dish_id, "quantity": 1}, headers=auth_headers(tok))
    conf_id = client.post("/api/orders/preview", json={}, headers=auth_headers(tok)).json()["confirmation_id"]
    client.post("/api/orders", json={"confirmation_id": conf_id}, headers=auth_headers(tok))

    tr = client.get("/api/recommendations/trending", headers=auth_headers(tok)).json()
    assert any(d["id"] == dish_id for d in tr["frequently_ordered"]["items"])
    assert any(d["id"] == dish_id for d in tr["recently_viewed"]["items"])

    rr = client.get("/api/recommendations/restaurants", headers=auth_headers(tok)).json()
    assert rr["personalized"] is True
