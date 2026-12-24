"""Shared fixtures for Twiggy Genie pytest suite."""
from __future__ import annotations

import os
import sys
import tempfile
import threading
import time
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

# Configure isolated temporary SQLite database before importing app modules
_TMP_DB = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
_TMP_DB.close()
os.environ["DATABASE_URL"] = f"sqlite:///{Path(_TMP_DB.name).as_posix()}"
os.environ["ORDER_SIMULATOR_ENABLED"] = "false"
os.environ["JWT_SECRET"] = "test-secret-key-at-least-32-chars-long-12345"

from backend.app.core.config import get_settings

get_settings.cache_clear()

from backend.app.database.session import SessionLocal, init_db
from backend.app.main import app
from backend.scripts.seed_db import seed_dataset


@pytest.fixture(scope="session", autouse=True)
def seeded_db():
    init_db()
    with SessionLocal() as db:
        summary = seed_dataset(db)
        assert summary["restaurants_total"] == 120
        assert summary["dishes_total"] == 3000
    yield
    try:
        os.unlink(_TMP_DB.name)
    except OSError:
        pass


@pytest.fixture()
def client():
    with TestClient(app) as c:
        yield c


def make_eval_token(client: TestClient, diet="veg", allergens=None, city="Bengaluru", budget=500) -> str:
    resp = client.post(
        "/api/eval/token",
        json={"diet": diet, "allergens": allergens or [], "city": city, "budget": budget},
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert "token" in data
    return data["token"]


def auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}
