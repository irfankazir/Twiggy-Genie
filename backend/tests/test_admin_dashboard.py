"""Tests for Module 7: Admin Dashboard RBAC, CRUD, Reports & Audit Logs."""
from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app.core.security import decode_access_token
from backend.app.database.session import SessionLocal
from backend.app.main import app
from backend.app.models.models import User

client = TestClient(app)


def _create_user_with_role(role: str = "user") -> tuple[str, str]:
    r = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 1000},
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


def test_regular_customer_blocked_from_admin_apis():
    tok, _ = _create_user_with_role("user")
    h = {"Authorization": f"Bearer {tok}"}
    assert client.get("/api/admin/me", headers=h).status_code == 403
    assert client.get("/api/admin/dashboard", headers=h).status_code == 403
    assert client.get("/api/admin/customers", headers=h).status_code == 403
    assert client.get("/api/admin/audit-logs", headers=h).status_code == 403


def test_admin_dashboard_analytics_csv_and_audit_log():
    tok, _ = _create_user_with_role("admin")
    h = {"Authorization": f"Bearer {tok}"}

    me = client.get("/api/admin/me", headers=h)
    assert me.status_code == 200
    assert me.json()["role"] == "admin"

    dash = client.get("/api/admin/dashboard", headers=h)
    assert dash.status_code == 200
    assert dash.json()["total_restaurants"] >= 120

    analytics = client.get("/api/admin/analytics?days=30", headers=h)
    assert analytics.status_code == 200
    assert "cancellation_rate_pct" in analytics.json()

    csv_res = client.get("/api/admin/reports?report_type=restaurants", headers=h)
    assert csv_res.status_code == 200
    assert "text/csv" in csv_res.headers.get("content-type", "")

    # Update restaurant open status -> creates audit log entry
    upd = client.put("/api/admin/restaurants/R001", json={"is_open": True}, headers=h)
    assert upd.status_code == 200

    logs = client.get("/api/admin/audit-logs", headers=h).json()["logs"]
    assert any(l["action"] == "update_restaurant" and l["entity_id"] == "R001" for l in logs)
    assert all("password" not in str(l["details"]).lower() for l in logs)


def test_support_staff_rbac_boundaries():
    tok, _ = _create_user_with_role("support_staff")
    h = {"Authorization": f"Bearer {tok}"}
    assert client.get("/api/admin/dashboard", headers=h).status_code == 200
    assert client.get("/api/admin/reviews", headers=h).status_code == 200
    # Support staff cannot view payments or audit logs or mutate restaurants
    assert client.get("/api/admin/payments", headers=h).status_code == 403
    assert client.get("/api/admin/audit-logs", headers=h).status_code == 403
    assert client.put("/api/admin/restaurants/R001", json={"is_open": False}, headers=h).status_code == 403
