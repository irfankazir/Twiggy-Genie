"""Fetch strictly verified REAL modern restaurant, cafe, bistro, bakery, diner,
and coffee-shop interior/exterior photographs from Wikimedia Commons.

- Keeps already-verified local photos from the manifest.
- Paginates Wikimedia Commons with `gsroffset` to cover up to all 120 restaurants.
- Enforces uniqueness by source title, URL, AND SHA-256 content hash.
- Rejects food/dish close-ups, airports, museums, stairs, hotels, signs, SVGs,
  and vintage pre-1980 photos.
"""
from __future__ import annotations

import hashlib
import json
import re
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "frontend" / "public" / "images" / "restaurants"
MANIFEST_PATH = ROOT / "backend" / "app" / "core" / "restaurant_image_manifest.json"
RESTAURANTS_PATH = ROOT / "backend" / "data" / "twiggy_genie_v1" / "restaurants.json"

HEADERS = {"User-Agent": "TwiggyGenie/1.0 (contact@twiggygenie.org)"}

SEARCH_QUERIES = [
    'intitle:"restaurant interior"',
    'intitle:"cafe interior"',
    'intitle:"café interior"',
    'intitle:"Indian restaurant"',
    'intitle:"bistro interior"',
    'intitle:"bakery interior"',
    'intitle:"pizzeria interior"',
    'intitle:"diner interior"',
    'intitle:"coffee shop interior"',
    'intitle:"dining room" restaurant',
    'intitle:"restaurant exterior"',
    'intitle:"cafe exterior"',
    'intitle:"trattoria"',
    'intitle:"brasserie" interior',
    'intitle:"teahouse" interior',
    'intitle:"patisserie"',
    'intitle:"eatery"',
    'intitle:"restaurant" Bengaluru OR Bangalore',
    'intitle:"restaurant" Mumbai OR Delhi',
    'intitle:"restaurant" Chennai OR Hyderabad',
    'intitle:"restaurant" dining',
    'intitle:"bistro"',
    'intitle:"pizzeria"',
    'intitle:"bakery"',
    'intitle:"cafe" storefront OR facade',
    'intitle:"restaurant" storefront OR facade',
]

REQUIRE_WORDS = (
    "restaurant", "cafe", "café", "bistro", "bakery", "diner", "dining",
    "coffee shop", "pizzeria", "trattoria", "brasserie", "teahouse",
    "patisserie", "eatery", "tavern", "ramen", "sushi bar", "steakhouse",
)

BLOCK_WORDS = (
    "dish", "plate", "bowl", "curry", "biryani", "dosa", "food", "recipe",
    "menu", "logo", "icon", "map", "diagram", "svg", "poster", "portrait",
    "airport", "museum", "stairs", "beach", "coast", "hotel", "suite", "pool",
    "ruin", "abandoned", "fire", "demolish", "closed", "plaque", "stamp",
    "painting", "drawing", "illustration", "sketch", "newspaper", "book", "chart",
    "car", "bus", "train", "station", "church", "temple", "hospital", "school",
    "naan", "paneer", "chicken", "pizza ", "burger", "salad", "cake", "rice",
    "tea ", "coffee cup", "mug", "sandwich", "noodle", "bread", "muffin",
    "croissant", "bar ", "sign ", "sign.", "signage", "billboard", "sticker",
    "people", "crowd", "wedding", "concert", "rally", "protest", "grave",
    "cemetery", "statue", "monument", "postcard", "brochure", "flyer",
    "kitchen sink", "toilet", "restroom", "bathroom", "parking", "alley",
    "construction", "scaffolding", "damage", "flood", "earthquake",
)

VINTAGE_YEAR_RE = re.compile(r"\b(18\d\d|19[0-7]\d)\b")


def is_valid_image_bytes(data: bytes) -> bool:
    if len(data) < 15000:
        return False
    # JPEG, PNG, or WebP magic bytes
    if data[:3] == b"\xff\xd8\xff":
        return True
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return True
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return True
    return False


def search_commons(
    client: httpx.Client, query: str, limit: int = 30, offset: int = 0
) -> tuple[list[dict], int | None]:
    url = "https://commons.wikimedia.org/w/api.php"
    params = {
        "action": "query",
        "format": "json",
        "generator": "search",
        "gsrnamespace": "6",
        "gsrsearch": f"{query} filetype:bitmap",
        "gsrlimit": str(limit),
        "gsroffset": str(offset),
        "prop": "imageinfo",
        "iiprop": "url|size|mime",
        "iiurlwidth": "640",
    }
    try:
        r = client.get(url, params=params)
        if r.status_code != 200:
            return [], None
        payload = r.json()
        pages = (payload.get("query") or {}).get("pages") or {}
        next_offset = (payload.get("continue") or {}).get("gsroffset")
    except Exception:
        return [], None

    out = []
    for p in pages.values():
        title = p.get("title", "")
        tl = title.lower()
        if any(bw in tl for bw in BLOCK_WORDS):
            continue
        if VINTAGE_YEAR_RE.search(title):
            continue
        if not any(k in tl for k in REQUIRE_WORDS):
            continue
        infos = p.get("imageinfo") or []
        if not infos:
            continue
        info = infos[0]
        mime = info.get("mime", "")
        w = info.get("width", 0)
        h = info.get("height", 0)
        thumb = info.get("thumburl") or info.get("url")
        if (
            mime in ("image/jpeg", "image/webp", "image/png")
            and w >= 600
            and h >= 360
            and w >= h * 1.05
            and thumb
        ):
            out.append({"title": title, "url": thumb, "width": w, "height": h})
    return out, next_offset


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    restaurants = json.loads(RESTAURANTS_PATH.read_text(encoding="utf-8"))
    priority_ids = [
        "R031", "R001", "R085", "R073", "R109", "R019",
        "R049", "R055", "R115", "R097", "R061", "R079",
        "R007", "R023", "R041", "R058", "R077", "R096",
    ]
    all_ids = priority_ids + [r["id"] for r in restaurants if r["id"] not in priority_ids]
    target_total = len(all_ids)

    # Preserve existing valid manifest entries (skipping vintage ones)
    existing_manifest: dict[str, dict] = {}
    if MANIFEST_PATH.exists():
        try:
            existing_manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        except Exception:
            existing_manifest = {}

    manifest: dict[str, dict] = {}
    seen_titles: set[str] = set()
    seen_hashes: set[str] = set()
    used_files: set[str] = set()

    for rid in all_ids:
        entry = existing_manifest.get(rid)
        if not isinstance(entry, dict):
            continue
        url = entry.get("url", "")
        source = entry.get("source", "")
        if not url.startswith("/images/restaurants/"):
            continue
        fname = url.split("/")[-1]
        fpath = OUT_DIR / fname
        if not fpath.exists() or VINTAGE_YEAR_RE.search(source):
            continue
        data = fpath.read_bytes()
        if not is_valid_image_bytes(data):
            continue
        digest = hashlib.sha256(data).hexdigest()
        if digest in seen_hashes or source in seen_titles:
            continue
        seen_hashes.add(digest)
        seen_titles.add(source)
        used_files.add(fname)
        manifest[rid] = {
            "url": url,
            "source": source,
            "representative": True,
        }

    print(f"Preserved {len(manifest)}/{target_total} existing verified modern restaurant photos.")
    missing_ids = [rid for rid in all_ids if rid not in manifest]
    if not missing_ids:
        print("All restaurants already have verified unique photos.")
        return

    # Find next available numeric filename
    next_idx = 1
    def alloc_filename(ext: str = ".jpg") -> str:
        nonlocal next_idx
        while True:
            cand = f"rest_photo_{next_idx:03d}{ext}"
            next_idx += 1
            if cand not in used_files and not (OUT_DIR / cand).exists():
                used_files.add(cand)
                return cand

    candidates: list[dict] = []
    with httpx.Client(headers=HEADERS, timeout=20.0, follow_redirects=True) as client:
        for q in SEARCH_QUERIES:
            if len(candidates) >= len(missing_ids) * 2.2:
                break
            offset = 0
            for _page in range(3):
                found, next_offset = search_commons(client, q, limit=30, offset=offset)
                for item in found:
                    if item["title"] not in seen_titles:
                        seen_titles.add(item["title"])
                        candidates.append(item)
                if next_offset is None or len(candidates) >= len(missing_ids) * 2.2:
                    break
                offset = next_offset
                time.sleep(0.15)
            time.sleep(0.15)

        print(f"Found {len(candidates)} new unique candidates for {len(missing_ids)} missing restaurants.")

        assigned = 0
        for cand in candidates:
            if assigned >= len(missing_ids):
                break
            try:
                resp = client.get(cand["url"])
                ct = resp.headers.get("content-type", "").lower()
                if resp.status_code != 200 or not ct.startswith("image/"):
                    continue
                data = resp.content
                if not is_valid_image_bytes(data):
                    continue
                digest = hashlib.sha256(data).hexdigest()
                if digest in seen_hashes:
                    continue
                seen_hashes.add(digest)

                ext = ".jpg"
                if "webp" in ct:
                    ext = ".webp"
                elif "png" in ct:
                    ext = ".png"
                fname = alloc_filename(ext)
                (OUT_DIR / fname).write_bytes(data)

                rid = missing_ids[assigned]
                manifest[rid] = {
                    "url": f"/images/restaurants/{fname}",
                    "source": cand["title"],
                    "representative": True,
                }
                assigned += 1
                if assigned % 10 == 0 or assigned == len(missing_ids):
                    print(f"  Progress: {len(manifest)}/{target_total} mapped ({assigned} new)")
            except Exception:
                continue
            time.sleep(0.08)

    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2, sort_keys=True), encoding="utf-8")
    still_missing = [rid for rid in all_ids if rid not in manifest]
    print(f"\nDONE: {len(manifest)}/{target_total} restaurants mapped with unique photos.")
    print(f"Unique SHA-256 hashes: {len(seen_hashes)}")
    print(f"Still missing: {len(still_missing)}")
    if still_missing:
        print(f"  IDs: {still_missing[:20]}")


if __name__ == "__main__":
    main()
