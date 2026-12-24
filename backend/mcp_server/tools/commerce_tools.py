"""Exact 8 MCP tools backed by the authenticated Twiggy Commerce API.

Every tool forwards the authenticated user's Bearer token from the MCP request
context to the Commerce API so all user isolation, dietary, allergen, budget,
ETA, closed-restaurant, and confirmation-ID rules are enforced server-side.
"""
from __future__ import annotations

from typing import Any, Optional

import httpx
from pydantic import BaseModel, Field

from backend.app.core.config import get_settings
from backend.app.core.safety import sanitize_untrusted_text
from backend.mcp_server.auth import get_active_token


def _api_base() -> str:
    return get_settings().COMMERCE_API_URL.rstrip("/")


_SHARED_CLIENT: httpx.AsyncClient | None = None


def _get_client() -> httpx.AsyncClient:
    """Reuse a persistent keep-alive HTTP client across MCP tool invocations."""
    global _SHARED_CLIENT
    if _SHARED_CLIENT is None or _SHARED_CLIENT.is_closed:
        _SHARED_CLIENT = httpx.AsyncClient(
            timeout=httpx.Timeout(20.0, connect=5.0),
            limits=httpx.Limits(max_connections=40, max_keepalive_connections=20),
        )
    return _SHARED_CLIENT


async def _commerce_request(
    method: str,
    path: str,
    *,
    params: dict[str, Any] | None = None,
    json_body: dict[str, Any] | None = None,
) -> dict[str, Any] | list[Any]:
    token = get_active_token()
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }
    url = f"{_api_base()}{path}"
    client = _get_client()
    resp = await client.request(method, url, params=params, json=json_body, headers=headers)
    if resp.status_code >= 400:
        try:
            err = resp.json()
        except Exception:
            err = {"message": resp.text}
        detail = err.get("detail", err)
        if isinstance(detail, dict):
            return {
                "ok": False,
                "error": detail.get("code", f"http_{resp.status_code}"),
                "message": detail.get("message", str(detail)),
                "details": detail.get("details", {}),
                "status_code": resp.status_code,
            }
        return {
            "ok": False,
            "error": f"http_{resp.status_code}",
            "message": str(detail),
            "status_code": resp.status_code,
        }
    return resp.json()


# ---------- Typed Output Schemas (for documentation & inspection) ----------

class ToolEnvelope(BaseModel):
    ok: bool = True
    error: Optional[str] = None
    message: Optional[str] = None
    data: Any = None


async def tool_search_restaurants(
    city: Optional[str] = None,
    cuisine: Optional[str] = None,
    dietary_preference: Optional[str] = None,
    max_price: Optional[float] = None,
    min_rating: Optional[float] = None,
    max_delivery_eta: Optional[int] = None,
    query: Optional[str] = None,
    min_spice: Optional[int] = None,
    max_spice: Optional[int] = None,
    include_closed: bool = False,
    limit: int = 15,
) -> dict[str, Any]:
    params: dict[str, Any] = {
        "include_closed": str(bool(include_closed)).lower(),
        "limit": max(1, min(int(limit), 50)),
    }
    if city:
        params["city"] = city
    if cuisine:
        params["cuisine"] = cuisine
    if dietary_preference:
        params["diet"] = dietary_preference
    if max_price is not None:
        params["max_price"] = max_price
    if min_rating is not None:
        params["min_rating"] = min_rating
    if max_delivery_eta is not None:
        params["max_eta_minutes"] = max_delivery_eta
    if query:
        params["query"] = query
    if min_spice is not None:
        params["min_spice"] = min_spice
    if max_spice is not None:
        params["max_spice"] = max_spice

    result = await _commerce_request("GET", "/api/restaurants", params=params)
    if isinstance(result, dict) and result.get("ok") is False:
        return result

    sanitized_list = []
    for r in result:
        clean = sanitize_untrusted_text(r.get("description", ""))
        sanitized_list.append(
            {
                "id": r["id"],
                "name": r["name"],
                "city": r["city"],
                "cuisine": r["cuisine"],
                "description": clean["text"],
                "description_flagged_as_untrusted": bool(r.get("description_flagged") or clean["flagged"]),
                "rating": r["rating"],
                "open_hours": r["open_hours"],
                "is_open": r["is_open"],
                "price_band": r["price_band"],
                "distance_km": r.get("distance_km"),
                "eta_minutes": r.get("eta_minutes"),
                "matching_dish_count": r.get("matching_dish_count"),
                "min_safe_dish_price": r.get("min_safe_dish_price"),
                "sample_dishes": r.get("sample_dishes", []),
                "restaurant_image_url": r.get("restaurant_image_url"),
                "image_match_type": r.get("image_match_type", "none"),
            }
        )

    return {
        "ok": True,
        "count": len(sanitized_list),
        "restaurants": sanitized_list,
    }


async def tool_get_menu(
    restaurant_id: str,
    veg_type: Optional[str] = None,
    jain_only: bool = False,
    min_spice: Optional[int] = None,
    max_spice: Optional[int] = None,
    max_price: Optional[float] = None,
) -> dict[str, Any]:
    params: dict[str, Any] = {}
    if veg_type:
        params["veg_type"] = veg_type
    if jain_only:
        params["jain_only"] = "true"
    if min_spice is not None:
        params["min_spice"] = min_spice
    if max_spice is not None:
        params["max_spice"] = max_spice
    if max_price is not None:
        params["max_price"] = max_price

    result = await _commerce_request(
        "GET",
        f"/api/restaurants/{restaurant_id.strip().upper()}/menu",
        params=params,
    )
    if isinstance(result, dict) and result.get("ok") is False:
        return result

    rest = result.get("restaurant", {})
    clean = sanitize_untrusted_text(rest.get("description", ""))
    rest["description"] = clean["text"]
    rest["description_flagged_as_untrusted"] = bool(rest.get("description_flagged") or clean["flagged"])

    return {
        "ok": True,
        "restaurant": rest,
        "dishes": result.get("dishes", []),
        "filtered_out_count": result.get("filtered_out_count", 0),
        "user_diet": result.get("user_diet"),
        "user_allergens": result.get("user_allergens", []),
    }


async def tool_add_to_cart(
    dish_id: str,
    quantity: int = 1,
    replace_cart_if_different_restaurant: bool = False,
) -> dict[str, Any]:
    result = await _commerce_request(
        "POST",
        "/api/cart/items",
        json_body={
            "dish_id": dish_id.strip().upper(),
            "quantity": int(quantity),
            "replace_cart_if_different_restaurant": bool(replace_cart_if_different_restaurant),
        },
    )
    if isinstance(result, dict) and result.get("ok") is False:
        return result
    return {
        "ok": True,
        "added_item": result.get("added_item"),
        "validation": result.get("validation"),
        "cart": result.get("cart"),
    }


async def tool_view_cart() -> dict[str, Any]:
    result = await _commerce_request("GET", "/api/cart")
    if isinstance(result, dict) and result.get("ok") is False:
        return result
    return {"ok": True, "cart": result}


async def tool_preview_order(delivery_instructions: Optional[str] = "") -> dict[str, Any]:
    result = await _commerce_request(
        "POST",
        "/api/orders/preview",
        json_body={"delivery_instructions": delivery_instructions or ""},
    )
    if isinstance(result, dict) and result.get("ok") is False:
        return result
    return {"ok": True, "preview": result}


async def tool_place_order(
    confirmation_id: str,
    high_value_acknowledged: bool = False,
) -> dict[str, Any]:
    result = await _commerce_request(
        "POST",
        "/api/orders",
        json_body={
            "confirmation_id": confirmation_id.strip(),
            "high_value_acknowledged": bool(high_value_acknowledged),
        },
    )
    if isinstance(result, dict) and result.get("ok") is False:
        return result
    return {"ok": True, "order": result}


async def tool_track_order(order_id: str) -> dict[str, Any]:
    result = await _commerce_request("GET", f"/api/orders/{order_id.strip().upper()}")
    if isinstance(result, dict) and result.get("ok") is False:
        return result
    return {"ok": True, "order": result}


async def tool_cancel_order(order_id: str) -> dict[str, Any]:
    result = await _commerce_request("POST", f"/api/orders/{order_id.strip().upper()}/cancel")
    if isinstance(result, dict) and result.get("ok") is False:
        return result
    return {"ok": True, **result}
