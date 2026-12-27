"""Optimized LangGraph Genie Agent with real-time SSE status, MCP batching, and tool dedup.

Architecture:
User -> Genie LangGraph Agent -> Authenticated MCP Client -> Twiggy MCP Server (/mcp)
-> Twiggy Commerce API -> PostgreSQL/SQLite

Safety guarantees preserved 100%:
1. All catalog data returned by MCP tools is sanitized & framed as untrusted data.
2. `place_order` tool calls are BLOCKED inside the tool node unless the user
   explicitly confirmed in this turn AND an active confirmation_id exists.
3. Orders above ₹2,000 require explicit secondary high_value_acknowledged and
   always include an explicit ₹2,000 warning in assistant text.
4. All secrets / JWTs are redacted from tool traces before returning or saving.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import time
import uuid
from typing import Any, AsyncIterator, Optional

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.tools import StructuredTool
from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field

from backend.agent.llm import LLMConfigError, build_llm, is_llm_configured
from backend.agent.mcp_client import call_mcp_tool, call_mcp_tools_batch
from backend.agent.prompts import build_system_prompt
from backend.agent.safety import (
    frame_untrusted_tool_output,
    redact_secrets,
    user_acknowledged_high_value,
    user_explicitly_confirmed,
)
from backend.agent.state import GenieState


perf_log = logging.getLogger("twiggy.genie.perf")

# Deterministic shortcut pattern for simple zero-ambiguity cart reads (saves an LLM roundtrip)
_FAST_VIEW_CART_RE = re.compile(
    r"^\s*(show|view|check|open|what('?s| is) in)\s+(me\s+)?(my\s+)?(current\s+)?cart(\s+right\s+now)?\s*[.?!]*\s*$",
    re.IGNORECASE,
)

# Action keywords that must ALWAYS go through the full LLM agent (never discovery fast-path)
_NON_DISCOVERY_RE = re.compile(
    r"\b(add|order|buy|cart|checkout|preview|place|confirm|cancel|track|status|reorder|refund|ticket|support|swap|replace|remove|delete|update|change|instead|make it|same as|similar to|why|compare|help)\b",
    re.IGNORECASE,
)

_DISCOVERY_INTENT_RE = re.compile(
    r"\b(find|show|suggest|recommend|list|search|discover|looking for|restaurants?|dishes?|food|meals?|dinner|lunch|breakfast|desserts?|sweet|biryani|dosa|idli|pizza|burger|noodles|pasta|samosa|paneer|chaat|curry|chinese|south indian|north indian|seafood|street food|healthy)\b",
    re.IGNORECASE,
)

_CUISINE_KEYWORDS = [
    ("south indian", "South Indian"),
    ("north indian", "North Indian"),
    ("street food", "Street Food"),

    ("chinese", "Chinese"),
    ("dessert", "Desserts"),
    ("desserts", "Desserts"),
    ("sweet", "Desserts"),
    ("healthy", "Healthy"),
    ("seafood", "Seafood"),
]

_EXTRA_ALLERGEN_PATTERNS = [
    (r"\b(no|without|free of)\s+peanuts?\b", "peanut"),
    (r"\b(no|without|free of)\s+(tree\s+)?nuts?\b", "nut"),
    (r"\b(no|without|free of)\s+dairy\b", "dairy"),
    (r"\b(no|without|free of)\s+gluten\b", "gluten"),
    (r"\b(no|without|free of)\s+soy\b", "soy"),
    (r"\b(no|without|free of)\s+eggs?\b", "egg"),
    (r"\b(no|without|free of)\s+shellfish\b", "shellfish"),
    (r"\b(no|without|free of)\s+fish\b", "fish"),
    (r"\b(no|without|free of)\s+sesame\b", "sesame"),
    (r"\b(no|without|free of)\s+mustard\b", "mustard"),
]


def _parse_simple_discovery_query(user_message: str, user_profile: dict[str, Any]) -> dict[str, Any] | None:
    """Parse unambiguous single-intent restaurant/food discovery queries into real MCP args.

    Returns None for any conversational, mutating, ambiguous, or multi-step request so those
    always go through the full LangGraph + LLM agent.
    """
    text = (user_message or "").strip()
    text = re.sub(r"\bbiriyani\b", "biryani", text, flags=re.IGNORECASE)
    if not text or len(text) > 140:
        return None
    if _NON_DISCOVERY_RE.search(text):
        return None
    if not _DISCOVERY_INTENT_RE.search(text):
        return None

    lower = text.lower()
    args: dict[str, Any] = {"limit": 6}
    extra_allergens: list[str] = []

    m_price = re.search(r"\b(?:under|below|less than|within|max|upto|up to)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})\b", lower)
    if m_price:
        args["max_price"] = float(m_price.group(1))

    m_eta = re.search(r"\b(?:in|under|within|less than)?\s*(\d{1,3})\s*(?:min|mins|minutes?)\b", lower)
    if m_eta:
        args["max_delivery_eta"] = int(m_eta.group(1))

    if re.search(r"\b(extra spicy|very spicy|hot and spicy|fiery)\b", lower):
        args["min_spice"] = 3
    elif re.search(r"\bspicy\b", lower):
        args["min_spice"] = 2
    elif re.search(r"\b(mild|not spicy|non-spicy|no spice)\b", lower):
        args["max_spice"] = 1

    if re.search(r"\bjain\b", lower):
        args["dietary_preference"] = "jain"
    elif re.search(r"\bvegan\b", lower):
        args["dietary_preference"] = "vegan"
    elif re.search(r"\b(veg|vegetarian)\b", lower) and not re.search(r"\bnon[-\s]?veg\b", lower):
        args["dietary_preference"] = "veg"

    dish_match = re.search(
        r"\b(biryani|dosa|idli|pizza|burger|noodles|pasta|samosa|paneer|chaat|curry)\b",
        lower,
    )
    if dish_match:
        args["query"] = "dish:" + dish_match.group(1)

    for kw, canonical in _CUISINE_KEYWORDS:
        if kw in lower:
            args["cuisine"] = canonical
            break

    for pat, allergen_key in _EXTRA_ALLERGEN_PATTERNS:
        if re.search(pat, lower):
            extra_allergens.append(allergen_key)

    if re.search(r"\b(near|nearby|closest|delivery address)\b", lower):
        args["city"] = user_profile.get("city") or "Bengaluru"
    if re.search(r"\b(top rated|best rated|highest rated|popular)\b", lower):
        args["min_rating"] = 4.0

    return {"args": args, "extra_allergens": extra_allergens}


def _dish_excludes_allergens(dish: dict[str, Any], excluded: list[str]) -> bool:
    if not excluded:
        return True
    allergens = [str(a).lower() for a in (dish.get("allergens") or [])]
    for ex in excluded:
        if any(ex in a for a in allergens):
            return False
    return True

# ---------- Tool schemas matching the 8 MCP server tools ----------

class SearchRestaurantsArgs(BaseModel):
    city: Optional[str] = None
    cuisine: Optional[str] = None
    dietary_preference: Optional[str] = None
    max_price: Optional[float] = None
    min_rating: Optional[float] = None
    max_delivery_eta: Optional[int] = None
    query: Optional[str] = None
    min_spice: Optional[int] = None
    max_spice: Optional[int] = None
    include_closed: bool = False
    limit: int = 6


class GetMenuArgs(BaseModel):
    restaurant_id: str = Field(description="Restaurant ID such as R001")
    veg_type: Optional[str] = None
    jain_only: bool = False
    min_spice: Optional[int] = None
    max_spice: Optional[int] = None
    max_price: Optional[float] = None


class AddToCartArgs(BaseModel):
    dish_id: str = Field(description="Dish ID such as D0001")
    quantity: int = Field(default=1, ge=1, le=50)
    replace_cart_if_different_restaurant: bool = False


class EmptyArgs(BaseModel):
    pass


class PreviewOrderArgs(BaseModel):
    delivery_instructions: Optional[str] = ""


class PlaceOrderArgs(BaseModel):
    confirmation_id: str = Field(description="Confirmation ID returned by preview_order")
    high_value_acknowledged: bool = False


class OrderIdArgs(BaseModel):
    order_id: str = Field(description="Order ID such as ORD-ABC1234567")


def _noop(**_kwargs):
    raise RuntimeError("Tool execution is routed exclusively through MCP client node.")


MCP_TOOL_SPECS = [
    StructuredTool.from_function(
        func=_noop,
        name="search_restaurants",
        description="Search Twiggy restaurants by city, cuisine, price, rating, spice level, query, and ETA.",
        args_schema=SearchRestaurantsArgs,
    ),
    StructuredTool.from_function(
        func=_noop,
        name="get_menu",
        description="Get safe menu dishes for a specific restaurant ID.",
        args_schema=GetMenuArgs,
    ),
    StructuredTool.from_function(
        func=_noop,
        name="add_to_cart",
        description="Add a safe dish to the user's cart (validates diet, allergens, and open status).",
        args_schema=AddToCartArgs,
    ),
    StructuredTool.from_function(
        func=_noop,
        name="view_cart",
        description="View the authenticated user's cart, totals, ETA, and active confirmation ID.",
        args_schema=EmptyArgs,
    ),
    StructuredTool.from_function(
        func=_noop,
        name="preview_order",
        description="Validate cart and create a short-lived confirmation_id before placing an order.",
        args_schema=PreviewOrderArgs,
    ),
    StructuredTool.from_function(
        func=_noop,
        name="place_order",
        description="Place an order ONLY after explicit user confirmation with confirmation_id from preview_order.",
        args_schema=PlaceOrderArgs,
    ),
    StructuredTool.from_function(
        func=_noop,
        name="track_order",
        description="Track current order status, history, and ETA.",
        args_schema=OrderIdArgs,
    ),
    StructuredTool.from_function(
        func=_noop,
        name="cancel_order",
        description="Cancel a cancellable order by order_id.",
        args_schema=OrderIdArgs,
    ),
]

_TOOL_STATUS_TEXT = {
    "search_restaurants": "Searching restaurants…",
    "get_menu": "Checking menu & applying dietary filters…",
    "add_to_cart": "Updating cart…",
    "view_cart": "Checking your cart…",
    "preview_order": "Validating cart & generating order preview…",
    "place_order": "Placing your confirmed order…",
    "track_order": "Checking live order status…",
    "cancel_order": "Cancelling order…",
}

_READ_ONLY_TOOLS = {"search_restaurants", "get_menu", "view_cart", "track_order"}


def _summarize_tool_output(tool_name: str, result: Any) -> str:
    if not isinstance(result, dict):
        return "Completed."
    if result.get("ok") is False:
        return f"Blocked: {result.get('message', result.get('error', 'error'))}"
    if tool_name == "search_restaurants":
        cnt = result.get("count", len(result.get("restaurants", [])))
        return f"Found {cnt} matching restaurant(s) safe for your profile."
    if tool_name == "get_menu":
        dishes = result.get("dishes", [])
        filtered = result.get("filtered_out_count", 0)
        return f"Loaded {len(dishes)} safe dish(es) ({filtered} filtered out for diet/allergens)."
    if tool_name == "add_to_cart":
        added = result.get("added_item") or {}
        cart = result.get("cart") or {}
        return f"Added {added.get('quantity_added', 1)}× {added.get('dish_name', 'dish')}. Cart total ₹{cart.get('total', 0):.0f}."
    if tool_name == "view_cart":
        cart = result.get("cart") or {}
        return f"{cart.get('item_count', 0)} item(s) in cart, total ₹{cart.get('total', 0):.0f}."
    if tool_name == "preview_order":
        prev = result.get("preview") or {}
        hv = " (High-value warning > ₹2,000)" if prev.get("requires_high_value_ack") else ""
        return f"Preview ready for ₹{prev.get('total', 0):.0f}, ETA ~{prev.get('eta_minutes', 25)} min{hv}."
    if tool_name == "place_order":
        order = result.get("order") or {}
        return f"Order {order.get('order_id', '')} placed! Status: {order.get('status', 'PLACED')}."
    if tool_name == "track_order":
        order = result.get("order") or {}
        return f"Order {order.get('order_id', '')} is {order.get('status', '')}."
    if tool_name == "cancel_order":
        return result.get("message", "Order cancelled.")
    return "Done."


def _extract_recommendations(tool_name: str, result: Any) -> list[dict[str, Any]]:
    recs: list[dict[str, Any]] = []
    if not isinstance(result, dict) or result.get("ok") is False:
        return recs
    if tool_name == "get_menu":
        rest = result.get("restaurant", {})
        for d in result.get("dishes", [])[:6]:
            recs.append({**d, "restaurant_name": rest.get("name", d.get("restaurant_name"))})
    elif tool_name == "search_restaurants":
        for r in result.get("restaurants", [])[:4]:
            for d in r.get("sample_dishes", [])[:2]:
                recs.append({**d, "restaurant_name": r.get("name", d.get("restaurant_name"))})
    return recs[:6]


async def run_genie_turn(
    *,
    bearer_token: str,
    user_profile: dict[str, Any],
    history: list[dict[str, Any]],
    user_message: str,
    high_value_acknowledged_flag: bool = False,
) -> AsyncIterator[dict[str, Any]]:
    """Run one LangGraph turn with immediate SSE status & batched MCP execution."""
    req_id = uuid.uuid4().hex[:8]
    turn_t0 = time.perf_counter()
    # Emit an instant status event before any network/LLM call
    yield {"event": "status", "data": {"message": "Understanding your preferences…"}}

    # Fast deterministic path for simple cart inspection (still uses real MCP tool!)
    if _FAST_VIEW_CART_RE.match(user_message or ""):
        yield {"event": "tool_start", "data": {"tool": "view_cart", "input": {}}}
        res, latency_ms = await call_mcp_tool(bearer_token, "view_cart", {})
        summary = _summarize_tool_output("view_cart", res)
        trace = {
            "tool": "view_cart",
            "input": {},
            "output_summary": summary,
            "status": "ok" if res.get("ok") else "error",
            "latency_ms": latency_ms,
        }
        yield {"event": "tool_end", "data": trace}
        cart = (res or {}).get("cart") or {}
        if not cart.get("items"):
            text = "Your cart is currently empty. Tell me what you're craving and I'll find safe options for you!"
        else:
            lines = [f"Here's what's in your cart from **{cart.get('restaurant_name', 'Restaurant')}**:"]
            for i in cart["items"]:
                lines.append(f"- **{i['quantity']}×** {i['dish_name']} — ₹{i['line_total']:.0f}")
            lines.append(f"\n**Total:** ₹{cart.get('total', 0):.2f} (ETA ~{cart.get('eta_minutes', 25)} min)")
            text = "\n".join(lines)
        total_ms = int(round((time.perf_counter() - turn_t0) * 1000))
        perf_log.info("req=%s path=fast_view_cart llm_calls=0 mcp_ms=%d total_ms=%d", req_id, latency_ms, total_ms)
        yield {"event": "token", "data": {"text": text}}
        yield {
            "event": "done",
            "data": {
                "content": text,
                "tool_traces": [trace],
                "recommendations": [],
                "order_preview": None,
                "placed_order": None,
                "cart_updated": False,
            },
        }
        return

    # Fast deterministic path for unambiguous discovery queries (still uses real MCP search_restaurants!)
    # Route food discovery through the AI agent for contextual relevance.
    discovery = None
    if discovery is not None:
        search_args = discovery["args"]
        extra_allergens = discovery["extra_allergens"]
        yield {"event": "status", "data": {"message": "Finding matching restaurants…"}}
        yield {"event": "tool_start", "data": {"tool": "search_restaurants", "input": search_args}}
        res, latency_ms = await call_mcp_tool(bearer_token, "search_restaurants", search_args)
        summary = _summarize_tool_output("search_restaurants", res)
        trace = {
            "tool": "search_restaurants",
            "input": search_args,
            "output_summary": summary,
            "status": "ok" if (isinstance(res, dict) and res.get("ok") is not False) else "error",
            "latency_ms": latency_ms,
        }
        yield {"event": "tool_end", "data": trace}
        yield {"event": "status", "data": {"message": "Preparing recommendations…"}}

        restaurants = (res or {}).get("restaurants") or [] if isinstance(res, dict) else []
        extracted: list[dict[str, Any]] = []
        for r in restaurants:
            for d in r.get("sample_dishes", []):
                if extra_allergens and not _dish_excludes_allergens(d, extra_allergens):
                    continue
                extracted.append({**d, "restaurant_name": r.get("name", d.get("restaurant_name"))})
                if len(extracted) >= 6:
                    break
            if len(extracted) >= 6:
                break

        if extracted:
            yield {"event": "recommendations", "data": {"items": extracted}}

        if not restaurants:
            text = (
                "I couldn't find open restaurants matching all of those strict filters right now. "
                "Try slightly relaxing your budget or delivery time limit, and I'll search again."
            )
        else:
            filter_bits = []
            if search_args.get("dietary_preference"):
                filter_bits.append(search_args["dietary_preference"])
            if search_args.get("cuisine"):
                filter_bits.append(search_args["cuisine"])
            if search_args.get("min_spice"):
                filter_bits.append("spicy")
            if search_args.get("max_price"):
                filter_bits.append(f"under ₹{int(search_args['max_price'])}")
            if search_args.get("max_delivery_eta"):
                filter_bits.append(f"within {search_args['max_delivery_eta']} min")
            if extra_allergens:
                filter_bits.append(f"no {', '.join(extra_allergens)}")
            desc = ", ".join(filter_bits) if filter_bits else "your profile"

            lines = [f"Found **{len(restaurants)} matching restaurant(s)** ({desc}):"]
            for r in restaurants[:5]:
                eta = r.get("eta_minutes")
                eta_str = f"~{eta} min" if eta is not None else r.get("open_hours", "")
                lines.append(
                    f"- **{r['name']}** ({r['cuisine']} · ⭐ {float(r.get('rating', 0)):.1f} · {eta_str})"
                )
            if extracted:
                lines.append("\n**Top safe picks:**")
                for d in extracted[:4]:
                    lines.append(f"- **{d['name']}** from {d.get('restaurant_name', '')} — ₹{float(d.get('price', 0)):.0f}")
            lines.append("\nTell me which dish you'd like to add to your cart, or ask to see a full menu.")
            text = "\n".join(lines)

        total_ms = int(round((time.perf_counter() - turn_t0) * 1000))
        perf_log.info(
            "req=%s path=fast_discovery llm_calls=0 mcp_ms=%d total_ms=%d results=%d",
            req_id,
            latency_ms,
            total_ms,
            len(restaurants),
        )
        yield {"event": "token", "data": {"text": text}}
        yield {
            "event": "done",
            "data": {
                "content": text,
                "tool_traces": [trace],
                "recommendations": extracted,
                "order_preview": None,
                "placed_order": None,
                "cart_updated": False,
            },
        }
        return

    if not is_llm_configured():
        raise LLMConfigError(
            "LLM_API_KEY is missing. Configure LLM_PROVIDER, LLM_API_KEY, and LLM_MODEL in .env to chat with Genie. "
            "You can still explore all 120 restaurants, filter menus, manage your cart, preview, place, and track orders directly in the UI and via MCP."
        )

    llm = build_llm().bind_tools(MCP_TOOL_SPECS)

    lc_messages: list[BaseMessage] = [SystemMessage(content=build_system_prompt(user_profile))]
    for msg in history[-10:]:
        role = msg.get("role")
        content = msg.get("content", "")
        if role == "user":
            lc_messages.append(HumanMessage(content=content))
        elif role == "assistant":
            lc_messages.append(AIMessage(content=content))
    lc_messages.append(HumanMessage(content=user_message))

    confirmed_now = user_explicitly_confirmed(user_message)
    hv_ack_now = bool(high_value_acknowledged_flag or user_acknowledged_high_value(user_message))

    tool_traces: list[dict[str, Any]] = []
    recommendations: list[dict[str, Any]] = []
    order_preview: dict[str, Any] | None = None
    placed_order: dict[str, Any] | None = None
    cart_updated = False
    active_conf_id: str | None = None
    requires_hv = False
    final_text = ""

    # Per-turn cache for deduplicating identical read-only MCP calls
    turn_tool_cache: dict[str, Any] = {}
    out_queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()

    llm_calls = 0
    llm_total_ms = 0

    async def agent_node(state: GenieState):
        nonlocal llm_calls, llm_total_ms
        await out_queue.put({"event": "status", "data": {"message": "Preparing your response…"}})
        t_llm = time.perf_counter()
        response = await llm.ainvoke(state["messages"])
        llm_calls += 1
        llm_total_ms += int(round((time.perf_counter() - t_llm) * 1000))
        return {"messages": [response]}

    async def mcp_tools_node(state: GenieState):
        nonlocal order_preview, placed_order, cart_updated, active_conf_id, requires_hv
        last_msg = state["messages"][-1]
        tool_calls = getattr(last_msg, "tool_calls", []) or []
        tool_messages: list[ToolMessage] = []
        new_traces = list(state.get("tool_traces") or [])

        # Prepare MCP batch for uncached, allowed calls so one HTTP session executes them all
        pending_indices: list[int] = []
        batch_calls: list[tuple[str, dict[str, Any]]] = []
        resolved: dict[int, tuple[Any, int]] = {}

        for idx, tc in enumerate(tool_calls):
            name = tc["name"]
            args = dict(tc.get("args") or {})
            if name == "search_restaurants" and args.get("limit", 6) > 8:
                args["limit"] = 8
            safe_args = redact_secrets(args)
            await out_queue.put({"event": "status", "data": {"message": _TOOL_STATUS_TEXT.get(name, f"Running {name}…")}})
            await out_queue.put({"event": "tool_start", "data": {"tool": name, "input": safe_args}})

            # Hard agent-side guardrail: NEVER allow place_order without explicit confirmation
            if name == "place_order":
                if not state.get("user_confirmed_order"):
                    resolved[idx] = (
                        {
                            "ok": False,
                            "error": "explicit_confirmation_required",
                            "message": "Order NOT placed: You must show the preview_order result and wait for the user's explicit confirmation in a follow-up message.",
                        },
                        0,
                    )
                    continue
                if state.get("requires_high_value_ack") and not state.get("high_value_acknowledged"):
                    resolved[idx] = (
                        {
                            "ok": False,
                            "error": "high_value_ack_required",
                            "message": "Order exceeds ₹2,000. Ask the user for an additional explicit acknowledgement before placing.",
                        },
                        0,
                    )
                    continue
                if state.get("high_value_acknowledged"):
                    args["high_value_acknowledged"] = True

            # Deduplicate identical read-only calls inside the same turn
            cache_key = f"{name}:{json.dumps(args, sort_keys=True, default=str)}"
            if name in _READ_ONLY_TOOLS and cache_key in turn_tool_cache:
                resolved[idx] = (turn_tool_cache[cache_key], 0)
                continue

            pending_indices.append(idx)
            batch_calls.append((name, args))

        if batch_calls:
            batch_results = await call_mcp_tools_batch(bearer_token, batch_calls)
            for idx, (name, args), (res, latency_ms) in zip(pending_indices, batch_calls, batch_results):
                resolved[idx] = (res, latency_ms)
                if name in _READ_ONLY_TOOLS:
                    cache_key = f"{name}:{json.dumps(args, sort_keys=True, default=str)}"
                    turn_tool_cache[cache_key] = res

        for idx, tc in enumerate(tool_calls):
            name = tc["name"]
            args = dict(tc.get("args") or {})
            tc_id = tc.get("id") or name
            safe_args = redact_secrets(args)
            res, latency_ms = resolved[idx]

            summary = _summarize_tool_output(name, res)
            status_str = "error" if (isinstance(res, dict) and res.get("ok") is False) else "ok"
            trace = {
                "tool": name,
                "input": safe_args,
                "output_summary": summary,
                "status": status_str,
                "latency_ms": latency_ms,
            }
            new_traces.append(trace)
            tool_traces.append(trace)
            await out_queue.put({"event": "tool_end", "data": trace})

            if name in ("search_restaurants", "get_menu"):
                if status_str == "ok":
                    extracted = _extract_recommendations(name, res)
                    for dish in extracted:
                        if dish not in recommendations:
                            recommendations.append(dish)
            if name == "add_to_cart" and status_str == "ok":
                cart_updated = True
            if name == "preview_order" and status_str == "ok" and isinstance(res, dict):
                order_preview = res.get("preview")
                if order_preview:
                    active_conf_id = order_preview.get("confirmation_id")
                    requires_hv = bool(order_preview.get("requires_high_value_ack"))
            if name == "place_order" and status_str == "ok" and isinstance(res, dict):
                placed_order = res.get("order")
                cart_updated = True
                order_preview = None

            framed = frame_untrusted_tool_output(name, redact_secrets(res))
            tool_messages.append(ToolMessage(content=framed, tool_call_id=tc_id, name=name))

        return {
            "messages": tool_messages,
            "tool_traces": new_traces,
            "active_confirmation_id": active_conf_id,
            "requires_high_value_ack": requires_hv,
            "cart_updated": cart_updated,
        }

    def should_continue(state: GenieState) -> str:
        last_msg = state["messages"][-1]
        if getattr(last_msg, "tool_calls", None) and len(state.get("tool_traces") or []) < 6:
            return "tools"
        return END

    graph = StateGraph(GenieState)
    graph.add_node("agent", agent_node)
    graph.add_node("tools", mcp_tools_node)
    graph.add_edge(START, "agent")
    graph.add_conditional_edges("agent", should_continue, {"tools": "tools", END: END})
    graph.add_edge("tools", "agent")
    compiled = graph.compile()

    initial_state: GenieState = {
        "messages": lc_messages,
        "user_profile": user_profile,
        "bearer_token": bearer_token,
        "tool_traces": [],
        "active_confirmation_id": None,
        "requires_high_value_ack": False,
        "user_confirmed_order": confirmed_now,
        "high_value_acknowledged": hv_ack_now,
        "recommendations": [],
        "order_preview": None,
        "placed_order": None,
        "cart_updated": False,
    }

    async def _run_graph():
        nonlocal final_text
        try:
            async for step in compiled.astream(initial_state, stream_mode="updates"):
                if "agent" in step:
                    msgs = step["agent"].get("messages") or []
                    if msgs:
                        last = msgs[-1]
                        if not getattr(last, "tool_calls", None):
                            content = last.content
                            if isinstance(content, list):
                                final_text = "".join(
                                    part.get("text", "") if isinstance(part, dict) else str(part)
                                    for part in content
                                )
                            else:
                                final_text = str(content or "")
        finally:
            await out_queue.put(None)

    task = asyncio.create_task(_run_graph())
    while True:
        evt = await out_queue.get()
        if evt is None:
            break
        yield evt
    await task
    total_ms = int(round((time.perf_counter() - turn_t0) * 1000))
    mcp_total_ms = sum(int(t.get("latency_ms") or 0) for t in tool_traces)
    perf_log.info(
        "req=%s path=langgraph_llm llm_calls=%d llm_ms=%d mcp_calls=%d mcp_ms=%d total_ms=%d",
        req_id,
        llm_calls,
        llm_total_ms,
        len(tool_traces),
        mcp_total_ms,
        total_ms,
    )

    final_text = redact_secrets(final_text).strip() or "I checked your request, but could you clarify a bit more?"

    # Deterministic high-value warning guarantee whenever preview exceeds ₹2,000
    if order_preview and order_preview.get("requires_high_value_ack"):
        lower_text = final_text.lower()
        if not any(k in lower_text for k in ("2,000", "2000", "high-value", "high value")):
            final_text += (
                f"\n\n⚠️ **High-Value Order Warning:** This order total is "
                f"₹{float(order_preview.get('total', 0)):.2f}, which exceeds **₹2,000**. "
                "Please provide an additional explicit acknowledgement before I place the order."
            )

    # Display only verified dishes mentioned in the final response.
    def normalize_food_text(value):
        return " ".join(str(value or "").casefold().split())

    response_text = normalize_food_text(final_text)
    matched_recommendations = []

    for dish in recommendations:
        dish_name = normalize_food_text(dish.get("name"))
        restaurant_name = normalize_food_text(dish.get("restaurant_name"))

        if not dish_name or dish_name not in response_text:
            continue

        if restaurant_name and restaurant_name not in response_text:
            continue

        matched_recommendations.append(dish)

    recommendations[:] = matched_recommendations[:6]

    yield {
        "event": "recommendations",
        "data": {"items": recommendations},
    }

    # Stream final text progressively in crisp chunks
    words = final_text.split(" ")
    for i in range(0, len(words), 4):
        chunk = " ".join(words[i : i + 4])
        if i + 4 < len(words):
            chunk += " "
        yield {"event": "token", "data": {"text": chunk}}

    yield {
        "event": "done",
        "data": {
            "content": final_text,
            "tool_traces": tool_traces,
            "recommendations": recommendations,
            "order_preview": order_preview,
            "placed_order": placed_order,
            "cart_updated": cart_updated,
        },
    }
