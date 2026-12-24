"""Deterministic distance-based Delivery ETA calculation.

Assumptions (documented for evaluation & API consumers):
- Straight-line distance computed via the Haversine formula between user delivery
  coordinates (lat, lng) and restaurant coordinates (lat, lng).
- Urban road-distance multiplier: 1.28x straight-line distance.
- Average two-wheeler delivery speed in Indian metro traffic: 22 km/h.
- Fixed pickup, packing, and last-mile handoff buffer: 4 minutes.
- Minimum travel time: 4 minutes (for hyperlocal same-block orders).
- Total ETA = max(dish prep_minutes) + travel_minutes.
"""
from __future__ import annotations

import math
from typing import Dict, Iterable, Tuple

ROAD_DISTANCE_FACTOR = 1.28
AVG_SPEED_KMH = 22.0
HANDOFF_BUFFER_MIN = 4
MIN_TRAVEL_MIN = 4

# City-center fallback coordinates inside each city's dataset bounding box.
CITY_DEFAULT_COORDS: Dict[str, Tuple[float, float]] = {
    "bengaluru": (12.9716, 77.5946),
    "mumbai": (19.0760, 72.8777),
    "delhi": (28.6139, 77.2090),
    "hyderabad": (17.3850, 78.4867),
    "chennai": (13.0827, 80.2707),
    "pune": (18.5204, 73.8567),
}


def get_city_coords(city: str | None) -> Tuple[float, float]:
    """Return deterministic default (lat, lng) for a supported city."""
    if not city:
        return CITY_DEFAULT_COORDS["bengaluru"]
    key = city.strip().lower()
    aliases = {
        "bangalore": "bengaluru",
        "bombay": "mumbai",
        "new delhi": "delhi",
        "ncr": "delhi",
        "madras": "chennai",
    }
    key = aliases.get(key, key)
    return CITY_DEFAULT_COORDS.get(key, CITY_DEFAULT_COORDS["bengaluru"])


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Calculate great-circle distance in kilometers between two coordinates."""
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
    return r * c


def calculate_travel_minutes(
    user_lat: float,
    user_lng: float,
    rest_lat: float,
    rest_lng: float,
) -> tuple[float, int]:
    """Return (road_distance_km, travel_minutes) deterministically."""
    straight_km = haversine_km(user_lat, user_lng, rest_lat, rest_lng)
    road_km = round(straight_km * ROAD_DISTANCE_FACTOR, 2)
    travel_min = max(MIN_TRAVEL_MIN, round((road_km / AVG_SPEED_KMH) * 60.0 + HANDOFF_BUFFER_MIN))
    return road_km, int(travel_min)


def calculate_delivery_eta(
    prep_minutes: int | Iterable[int],
    user_lat: float,
    user_lng: float,
    rest_lat: float,
    rest_lng: float,
) -> dict:
    """Compute complete ETA breakdown."""
    if isinstance(prep_minutes, (int, float)):
        effective_prep = int(round(prep_minutes))
    else:
        values = [int(round(p)) for p in prep_minutes if p is not None]
        effective_prep = max(values) if values else 15

    road_km, travel_min = calculate_travel_minutes(user_lat, user_lng, rest_lat, rest_lng)
    total_eta = effective_prep + travel_min
    return {
        "prep_minutes": effective_prep,
        "distance_km": road_km,
        "travel_minutes": travel_min,
        "eta_minutes": total_eta,
    }
