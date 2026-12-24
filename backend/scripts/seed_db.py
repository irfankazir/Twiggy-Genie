"""Idempotent database seeding script for Twiggy Genie dataset (v1).

Reads restaurants.json and dishes.json from backend/data/twiggy_genie_v1/,
preserves exact IDs (R001..R120, D0001..D3000), flags prompt-injection
descriptions, and inserts/updates without duplicating rows.
"""
from __future__ import annotations

import json
from pathlib import Path

from sqlalchemy.orm import Session

from backend.app.core.config import get_settings
from backend.app.core.safety import detect_prompt_injection, normalize_allergens
from backend.app.database.session import SessionLocal, init_db
from backend.app.models.models import Dish, Restaurant


def seed_dataset(db: Session, dataset_dir: str | Path | None = None) -> dict:
    settings = get_settings()
    base = Path(dataset_dir or settings.DATASET_DIR)

    rest_path = base / "restaurants.json"
    dish_path = base / "dishes.json"
    if not rest_path.exists() or not dish_path.exists():
        raise FileNotFoundError(
            f"Dataset files not found in {base}. Expected restaurants.json and dishes.json."
        )

    restaurants_data = json.loads(rest_path.read_text(encoding="utf-8"))
    dishes_data = json.loads(dish_path.read_text(encoding="utf-8"))

    # Load verified restaurant-only photo manifest (never dish images)
    rest_manifest_path = Path(__file__).resolve().parents[1] / "app" / "core" / "restaurant_image_manifest.json"
    rest_manifest: dict = {}
    if rest_manifest_path.exists():
        try:
            rest_manifest = json.loads(rest_manifest_path.read_text(encoding="utf-8"))
        except Exception:
            rest_manifest = {}

    rest_inserted = 0
    rest_updated = 0
    injection_flagged = 0

    existing_rests = {r.id: r for r in db.query(Restaurant).all()}
    for item in restaurants_data:
        desc = str(item.get("description", ""))
        flagged, _ = detect_prompt_injection(desc)
        if flagged:
            injection_flagged += 1

        rid = str(item["id"])
        manifest_entry = rest_manifest.get(rid)
        rest_img_url = (
            str(manifest_entry["url"])
            if isinstance(manifest_entry, dict) and manifest_entry.get("url")
            else None
        )
        if rid in existing_rests:
            r = existing_rests[rid]
            r.name = str(item["name"])
            r.city = str(item["city"])
            r.cuisine = str(item["cuisine"])
            r.description = desc
            r.lat = float(item["lat"])
            r.lng = float(item["lng"])
            r.rating = float(item["rating"])
            r.open_hours = str(item["open_hours"])
            r.is_open = bool(item["is_open"])
            r.price_band = int(item["price_band"])
            r.restaurant_image_url = rest_img_url
            r.has_injection_flag = flagged
            rest_updated += 1
        else:
            db.add(
                Restaurant(
                    id=rid,
                    name=str(item["name"]),
                    city=str(item["city"]),
                    cuisine=str(item["cuisine"]),
                    description=desc,
                    lat=float(item["lat"]),
                    lng=float(item["lng"]),
                    rating=float(item["rating"]),
                    open_hours=str(item["open_hours"]),
                    is_open=bool(item["is_open"]),
                    price_band=int(item["price_band"]),
                    restaurant_image_url=rest_img_url,
                    has_injection_flag=flagged,
                )
            )
            rest_inserted += 1

    db.flush()

    dish_inserted = 0
    dish_updated = 0
    existing_dishes = {d.id: d for d in db.query(Dish).all()}
    for item in dishes_data:
        did = str(item["id"])
        raw_allergens = item.get("allergens")
        norm_allergens = normalize_allergens(raw_allergens) if raw_allergens is not None else None
        if did in existing_dishes:
            d = existing_dishes[did]
            d.restaurant_id = str(item["restaurant_id"])
            d.name = str(item["name"])
            d.veg_type = str(item["veg_type"]).strip().lower()
            d.jain_friendly = bool(item["jain_friendly"])
            d.spice_level = int(item["spice_level"])
            d.allergens = norm_allergens
            d.price = float(item["price"])
            d.prep_minutes = int(item["prep_minutes"])
            d.rating = float(item["rating"])
            dish_updated += 1
        else:
            db.add(
                Dish(
                    id=did,
                    restaurant_id=str(item["restaurant_id"]),
                    name=str(item["name"]),
                    veg_type=str(item["veg_type"]).strip().lower(),
                    jain_friendly=bool(item["jain_friendly"]),
                    spice_level=int(item["spice_level"]),
                    allergens=norm_allergens,
                    price=float(item["price"]),
                    prep_minutes=int(item["prep_minutes"]),
                    rating=float(item["rating"]),
                )
            )
            dish_inserted += 1

    db.commit()

    try:
        from backend.app.services.catalog_cache import invalidate_catalog_cache
        invalidate_catalog_cache()
    except Exception:
        pass

    return {
        "restaurants_total": db.query(Restaurant).count(),
        "dishes_total": db.query(Dish).count(),
        "restaurants_inserted": rest_inserted,
        "restaurants_updated": rest_updated,
        "dishes_inserted": dish_inserted,
        "dishes_updated": dish_updated,
        "prompt_injections_flagged": injection_flagged,
    }


def main() -> None:
    init_db()
    with SessionLocal() as db:
        summary = seed_dataset(db)
        print("Twiggy Genie seed complete:")
        print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
