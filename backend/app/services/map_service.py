"""Map routing (OSRM) and geocoding (OpenStreetMap Nominatim) service.

- Uses real restaurant/customer coordinates.
- Attempts OSRM driving route first; falls back gracefully to deterministic
  Haversine straight-line + urban road factor if OSRM is unavailable/slow.
- Never invents coordinates or claims simulated rider movement is real GPS.
"""
from __future__ import annotations

from typing import Any, List

import httpx

from backend.app.core.config import get_settings
from backend.app.core.eta import calculate_travel_minutes, haversine_km

USER_AGENT = "TwiggyGenieFoodApp/1.0 (https://twiggygenie.local)"


async def geocode_address(query: str, city: str | None = None, limit: int = 5) -> dict[str, Any]:
    """Search real addresses using OpenStreetMap Nominatim with validation."""
    q = (query or "").strip()
    if len(q) < 3:
        return {"ok": False, "results": [], "source": "nominatim", "message": "Enter at least 3 characters to search an address."}

    search_text = f"{q}, {city}, India" if city and city.lower() not in q.lower() else f"{q}, India"
    settings = get_settings()
    url = f"{settings.NOMINATIM_BASE_URL.rstrip('/')}/search"
    params = {"q": search_text, "format": "jsonv2", "limit": max(1, min(limit, 8)), "addressdetails": 1}

    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(settings.MAP_REQUEST_TIMEOUT_SECONDS, connect=3.0),
            headers={"User-Agent": USER_AGENT},
        ) as client:
            resp = await client.get(url, params=params)
        if resp.status_code != 200:
            return {
                "ok": False,
                "results": [],
                "source": "nominatim",
                "message": f"Geocoding service returned HTTP {resp.status_code}.",
            }
        raw = resp.json()
        results = []
        for item in raw:
            try:
                lat = float(item["lat"])
                lng = float(item["lon"])
            except (KeyError, ValueError, TypeError):
                continue
            addr = item.get("address") or {}
            detected_city = (
                addr.get("city")
                or addr.get("town")
                or addr.get("state_district")
                or addr.get("state")
                or city
                or ""
            )
            results.append(
                {
                    "display_name": item.get("display_name", q),
                    "lat": round(lat, 6),
                    "lng": round(lng, 6),
                    "city": detected_city,
                }
            )
        return {"ok": True, "results": results, "source": "nominatim"}
    except Exception as exc:
        return {
            "ok": False,
            "results": [],
            "source": "nominatim",
            "message": f"Address search temporarily unavailable: {exc}",
        }


async def compute_route(
    rest_lat: float,
    rest_lng: float,
    dest_lat: float,
    dest_lng: float,
) -> dict[str, Any]:
    """Fetch real road route via OSRM, with honest Haversine fallback."""
    settings = get_settings()
    coords_path = f"{rest_lng:.6f},{rest_lat:.6f};{dest_lng:.6f},{dest_lat:.6f}"
    url = f"{settings.OSRM_BASE_URL.rstrip('/')}/route/v1/driving/{coords_path}"
    params = {"overview": "full", "geometries": "geojson"}

    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(settings.MAP_REQUEST_TIMEOUT_SECONDS, connect=3.0),
            headers={"User-Agent": USER_AGENT},
        ) as client:
            resp = await client.get(url, params=params)
        if resp.status_code == 200:
            data = resp.json()
            routes = data.get("routes") or []
            if routes:
                r0 = routes[0]
                dist_km = round(float(r0["distance"]) / 1000.0, 2)
                travel_min = max(4, round(float(r0["duration"]) / 60.0) + 4)
                geom_coords = (r0.get("geometry") or {}).get("coordinates") or []
                # Convert [lng, lat] -> [lat, lng] for Leaflet
                polyline: List[List[float]] = [[float(c[1]), float(c[0])] for c in geom_coords]
                if polyline:
                    return {
                        "distance_km": dist_km,
                        "travel_minutes": int(travel_min),
                        "route_source": "osrm",
                        "polyline": polyline,
                        "notice": None,
                    }
    except Exception:
        pass

    # Graceful deterministic fallback (never invents fake road turns)
    road_km, travel_min = calculate_travel_minutes(dest_lat, dest_lng, rest_lat, rest_lng)
    straight_km = round(haversine_km(rest_lat, rest_lng, dest_lat, dest_lng), 2)
    return {
        "distance_km": road_km,
        "straight_line_km": straight_km,
        "travel_minutes": int(travel_min),
        "route_source": "haversine_fallback",
        "polyline": [[rest_lat, rest_lng], [dest_lat, dest_lng]],
        "notice": "Live road routing unavailable; showing estimated straight-line path and Haversine road-distance ETA.",
    }


def simulated_rider_position(polyline: List[List[float]], status: str) -> dict[str, Any] | None:
    """Compute a clearly-labeled simulated rider marker position along the route."""
    if not polyline or len(polyline) < 2:
        return None
    progress_map = {
        "PLACED": 0.0,
        "ACCEPTED": 0.0,
        "PREPARING": 0.05,
        "OUT_FOR_DELIVERY": 0.55,
        "DELIVERED": 1.0,
    }
    if status not in progress_map:
        return None
    frac = progress_map[status]
    idx = min(len(polyline) - 1, max(0, int(round(frac * (len(polyline) - 1)))))
    pt = polyline[idx]
    return {
        "lat": pt[0],
        "lng": pt[1],
        "progress_percent": int(round(frac * 100)),
        "simulated": True,
        "label": "Simulated delivery progress (no live driver GPS)",
    }
