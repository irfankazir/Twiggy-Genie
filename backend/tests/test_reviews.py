"""Tests for Module 5: Restaurant Reviews, Ratings & Helpful Votes."""
from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.services.simulator import advance_order_once
from backend.tests.test_api_and_safety import find_dish

client = TestClient(app)


def _eval_user(name: str = "Asha Rao") -> str:
    r = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 1000},
    )
    assert r.status_code == 200
    tok = r.json()["token"]
    upd = client.put("/api/auth/profile", json={"full_name": name}, headers={"Authorization": f"Bearer {tok}"})
    if upd.status_code != 200:
        client.patch("/api/auth/profile", json={"full_name": name}, headers={"Authorization": f"Bearer {tok}"})
    return tok


def _place_and_deliver_order(token: str) -> tuple[str, str]:
    headers = {"Authorization": f"Bearer {token}"}
    dish_id, rest_id, _ = find_dish(lambda d, r: r.is_open and d.veg_type == "veg")
    add = client.post("/api/cart/items", json={"dish_id": dish_id, "quantity": 1}, headers=headers)
    assert add.status_code == 200
    conf_id = client.post("/api/orders/preview", json={}, headers=headers).json()["confirmation_id"]
    order = client.post(
        "/api/orders",
        json={"confirmation_id": conf_id, "high_value_acknowledged": True},
        headers=headers,
    ).json()
    oid = order["order_id"]
    # Advance through ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
    for _ in range(4):
        advance_order_once(oid)
    return oid, rest_id


def test_review_eligibility_verified_badge_and_summary():
    tok_unverified = _eval_user("No Order")
    tok_verified = _eval_user("Priya Sharma")

    oid, rest_id = _place_and_deliver_order(tok_verified)

    # User without delivered order is blocked (403)
    bad = client.post(
        f"/api/restaurants/{rest_id}/reviews",
        json={"rating": 5, "review_text": "Fake review attempt!"},
        headers={"Authorization": f"Bearer {tok_unverified}"},
    )
    assert bad.status_code == 403

    # Verified buyer submits review
    ok = client.post(
        f"/api/restaurants/{rest_id}/reviews",
        json={
            "rating": 5,
            "order_id": oid,
            "food_quality_rating": 5,
            "delivery_rating": 4,
            "service_rating": 5,
            "review_text": "Fresh food and super fast delivery!",
        },
        headers={"Authorization": f"Bearer {tok_verified}"},
    )
    assert ok.status_code == 201, ok.text
    rev = ok.json()
    assert rev["is_verified_order"] is True
    assert rev["author_name"] and "@" not in rev["author_name"]  # Privacy-safe display name

    # Duplicate review for same order blocked (409)
    dup = client.post(
        f"/api/restaurants/{rest_id}/reviews",
        json={"rating": 4, "order_id": oid, "review_text": "Second review same order"},
        headers={"Authorization": f"Bearer {tok_verified}"},
    )
    assert dup.status_code == 409

    # Rating summary reflects real review
    summary = client.get(f"/api/restaurants/{rest_id}/rating-summary").json()
    assert summary["total_reviews"] >= 1
    assert summary["verified_reviews"] >= 1
    assert summary["has_customer_reviews"] is True
    assert summary["average_rating"] is not None

    # Owner can edit; other user cannot edit/delete
    rev_id = rev["review_id"]
    unauth_edit = client.put(
        f"/api/reviews/{rev_id}",
        json={"rating": 1, "review_text": "Tampering attempt"},
        headers={"Authorization": f"Bearer {tok_unverified}"},
    )
    assert unauth_edit.status_code == 403

    edit = client.put(
        f"/api/reviews/{rev_id}",
        json={"rating": 4, "review_text": "Updated review text after second taste."},
        headers={"Authorization": f"Bearer {tok_verified}"},
    )
    assert edit.status_code == 200
    assert edit.json()["rating"] == 4

    # Helpful voting: self-vote blocked, other user can vote & remove vote
    self_vote = client.post(f"/api/reviews/{rev_id}/helpful", headers={"Authorization": f"Bearer {tok_verified}"})
    assert self_vote.status_code == 400

    vote = client.post(f"/api/reviews/{rev_id}/helpful", headers={"Authorization": f"Bearer {tok_unverified}"})
    assert vote.status_code == 200
    assert vote.json()["helpful_count"] == 1

    # Duplicate vote is idempotent (still 1)
    vote2 = client.post(f"/api/reviews/{rev_id}/helpful", headers={"Authorization": f"Bearer {tok_unverified}"})
    assert vote2.status_code == 200
    assert vote2.json()["helpful_count"] == 1

    # Unvote
    unvote = client.delete(f"/api/reviews/{rev_id}/helpful", headers={"Authorization": f"Bearer {tok_unverified}"})
    assert unvote.status_code == 200
    assert unvote.json()["helpful_count"] == 0

    # Delete own review
    dele = client.delete(f"/api/reviews/{rev_id}", headers={"Authorization": f"Bearer {tok_verified}"})
    assert dele.status_code == 200
