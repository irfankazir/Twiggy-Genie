"""Download real, verified dish photos from Wikipedia REST API into frontend/public/images/dishes/.

- Never invents URLs.
- Saves verified images locally for instant, offline-safe loading in Docker.
- Validates HTTP 200, image content-type, and minimum file size.
- Writes manifest to backend/app/core/dish_image_manifest.json.
"""
from __future__ import annotations

import json
import re
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[2]
IMG_DIR = ROOT / "frontend" / "public" / "images" / "dishes"
MANIFEST_PATH = ROOT / "backend" / "app" / "core" / "dish_image_manifest.json"
DISHES_PATH = ROOT / "backend" / "data" / "twiggy_genie_v1" / "dishes.json"

HEADERS = {
    "User-Agent": "TwiggyGenieFoodApp/1.0 (https://example.com; dev@twiggygenie.local)"
}

# Reuse our 6 already-generated local high-res images for the exact dishes they depict
PREEXISTING_LOCAL = {
    "paneer butter masala": "/images/cuisine-north-indian.jpg",
    "masala dosa": "/images/cuisine-south-indian.jpg",
    "mysore masala dosa": "/images/cuisine-south-indian.jpg",
    "bhel puri": "/images/cuisine-street-food.jpg",
    "quinoa salad": "/images/cuisine-healthy.jpg",
    "chocolate brownie": "/images/cuisine-desserts.jpg",
    "gulab jamun": "/images/cuisine-desserts.jpg",
}

# Exact Wikipedia article titles for each of the 46 base dishes
WIKI_TITLES = {
    "aloo paratha": ["Aloo paratha", "Paratha"],
    "bhel puri": ["Bhelpuri"],
    "butter chicken": ["Butter chicken"],
    "chettinad chicken": ["Chicken Chettinad"],
    "chicken kathi roll": ["Kati roll"],
    "chilli paneer": ["Chilli paneer"],
    "chocolate brownie": ["Chocolate brownie"],
    "chole bhature": ["Chole bhature"],
    "crab masala": ["Crab curry"],
    "dabeli": ["Dabeli"],
    "dal makhani": ["Dal makhani"],
    "egg biryani": ["Biryani"],
    "egg fried rice": ["Fried rice"],
    "fish fry": ["Fish fry"],
    "fruit custard": ["Custard"],
    "grilled chicken bowl": ["Grilled chicken"],
    "gulab jamun": ["Gulab jamun"],
    "hyderabadi chicken biryani": ["Hyderabadi biryani"],
    "idli sambar": ["Idli"],
    "jeera rice": ["Jeera rice"],
    "kadai paneer": ["Kadai paneer", "Paneer"],
    "kung pao chicken": ["Kung Pao chicken"],
    "lemon rice": ["Chitranna", "Lemon rice"],
    "masala dosa": ["Masala dosa"],
    "medu vada": ["Medu vada"],
    "millet khichdi": ["Khichdi (dish)"],
    "mutton biryani": ["Biryani"],
    "mysore masala dosa": ["Masala dosa"],
    "paneer biryani": ["Biryani"],
    "paneer butter masala": ["Paneer makhani"],
    "paneer tikka salad": ["Paneer tikka"],
    "pani puri": ["Panipuri"],
    "pav bhaji": ["Pav bhaji"],
    "peanut chikki": ["Chikki"],
    "prawn curry": ["Shrimp curry", "Prawn curry"],
    "quinoa salad": ["Quinoa"],
    "rasmalai": ["Ras malai"],
    "rava upma": ["Upma"],
    "rogan josh": ["Rogan josh"],
    "schezwan fried rice": ["Fried rice"],
    "sprouts chaat": ["Chaat"],
    "vada pav": ["Vada pav"],
    "veg dum biryani": ["Biryani"],
    "veg hakka noodles": ["Chow mein", "Hakka noodles"],
    "veg manchurian": ["Manchurian (dish)"],
    "veg thali (coastal)": ["Thali"],
}

_SUFFIX_RE = re.compile(r"\s*\((Combo|Large|Regular|Special)\)\s*$", re.IGNORECASE)


def slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def fetch_wiki_thumb(client: httpx.Client, title: str) -> str | None:
    url = f"https://en.wikipedia.org/api/rest_v1/page/summary/{title.replace(' ', '_')}"
    try:
        r = client.get(url, follow_redirects=True)
        if r.status_code != 200:
            return None
        data = r.json()
        thumb = (data.get("thumbnail") or {}).get("source") or (data.get("originalimage") or {}).get("source")
        if thumb and not thumb.lower().endswith(".svg"):
            return thumb
    except Exception:
        return None
    return None


def main() -> None:
    IMG_DIR.mkdir(parents=True, exist_ok=True)
    dishes = json.loads(DISHES_PATH.read_text(encoding="utf-8"))
    base_names = sorted({_SUFFIX_RE.sub("", d["name"]).strip().lower() for d in dishes})

    manifest: dict[str, dict] = {}
    if MANIFEST_PATH.exists():
        try:
            manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        except Exception:
            manifest = {}

    downloaded = 0
    reused = 0
    failed = []

    with httpx.Client(headers=HEADERS, timeout=15.0, follow_redirects=True) as client:
        for base in base_names:
            slug = slugify(base)
            dest = IMG_DIR / f"{slug}.jpg"

            # Keep preexisting exact local file if already present & non-empty
            if dest.exists() and dest.stat().st_size > 5000:
                manifest[base] = {"url": f"/images/dishes/{slug}.jpg", "source": "wikimedia-local"}
                reused += 1
                continue

            if base in PREEXISTING_LOCAL and (ROOT / "frontend" / "public" / PREEXISTING_LOCAL[base].lstrip("/")).exists():
                manifest[base] = {"url": PREEXISTING_LOCAL[base], "source": "local-generated"}
                reused += 1
                continue

            titles = WIKI_TITLES.get(base, [base.title()])
            saved = False
            for title in titles:
                thumb_url = fetch_wiki_thumb(client, title)
                if not thumb_url:
                    continue
                try:
                    img_resp = client.get(thumb_url)
                    ct = img_resp.headers.get("content-type", "")
                    if img_resp.status_code == 200 and ct.startswith("image/") and len(img_resp.content) > 5000:
                        ext = ".png" if "png" in ct else (".webp" if "webp" in ct else ".jpg")
                        out_path = IMG_DIR / f"{slug}{ext}"
                        out_path.write_bytes(img_resp.content)
                        manifest[base] = {
                            "url": f"/images/dishes/{slug}{ext}",
                            "source": f"wikipedia:{title}",
                        }
                        print(f"OK   {base:<28} -> {out_path.name} ({len(img_resp.content)//1024} KB)")
                        downloaded += 1
                        saved = True
                        break
                except Exception:
                    pass
                time.sleep(0.1)

            if not saved:
                print(f"MISS {base}")
                failed.append(base)
            time.sleep(0.15)

    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2, sort_keys=True), encoding="utf-8")
    print(f"\nDone: downloaded={downloaded}, reused={reused}, total_mapped={len(manifest)}/{len(base_names)}, failed={failed}")


if __name__ == "__main__":
    main()
