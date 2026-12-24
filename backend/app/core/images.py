"""Strictly separated image registries for Restaurants and Dishes.

- Dish images (`dish_image_url`) come ONLY from `dish_image_manifest.json`
  (46/46 verified real photos of the actual dishes, stored locally).
- Restaurant images (`restaurant_image_url`) come ONLY from
  `restaurant_image_manifest.json` keyed by exact restaurant ID.
  NEVER fall back to dish images, cuisine images, menu images, or generic
  stock photos for a restaurant card.
"""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Optional

_SIZE_SUFFIX_RE = re.compile(r"\s*\((Combo|Large|Regular|Special)\)\s*$", re.IGNORECASE)
_CORE_DIR = Path(__file__).resolve().parent
_DISH_MANIFEST_PATH = _CORE_DIR / "dish_image_manifest.json"
_RESTAURANT_MANIFEST_PATH = _CORE_DIR / "restaurant_image_manifest.json"


def _load_json(path: Path) -> dict:
    if not path.exists():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


_DISH_MANIFEST: dict[str, dict[str, str]] = _load_json(_DISH_MANIFEST_PATH)
_RESTAURANT_MANIFEST: dict[str, dict[str, str]] = _load_json(_RESTAURANT_MANIFEST_PATH)


def normalize_base_dish_name(name: str | None) -> str:
    if not name:
        return ""
    cleaned = _SIZE_SUFFIX_RE.sub("", name.strip())
    return re.sub(r"\s+", " ", cleaned).strip().lower()


def get_dish_image_meta(name: str | None, veg_type: str | None = None) -> dict[str, Optional[str]]:
    """Return verified exact local dish image metadata under `dish_image_url`."""
    base = normalize_base_dish_name(name)
    entry = _DISH_MANIFEST.get(base)
    if entry and entry.get("url"):
        return {
            "dish_image_url": entry["url"],
            "image_match_type": "exact",
        }
    return {
        "dish_image_url": None,
        "image_match_type": "none",
    }


def get_restaurant_image_meta(restaurant_id: str | None) -> dict[str, Optional[str]]:
    """Return verified restaurant-specific photo metadata under `restaurant_image_url`.

    Never falls back to dish images, cuisine images, or unrelated restaurant photos.
    """
    if not restaurant_id:
        return {"restaurant_image_url": None, "image_match_type": "none"}
    rid = restaurant_id.strip().upper()
    entry = _RESTAURANT_MANIFEST.get(rid)
    if isinstance(entry, dict) and entry.get("url"):
        return {
            "restaurant_image_url": entry["url"],
            "image_match_type": "exact",
        }
    return {
        "restaurant_image_url": None,
        "image_match_type": "none",
    }
