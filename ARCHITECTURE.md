# Twiggy Genie — System Architecture

## 1. Component Separation

1. **Twiggy Commerce API (`backend/app/`)**: Owns PostgreSQL/SQLite persistence, authentication, `/api/eval/token`, restaurant & menu discovery, ETA calculation, cart state, confirmation-ID security, order placement/cancellation, and the background order lifecycle simulator with SSE broadcast.
2. **Twiggy MCP Server (`backend/mcp_server/`)**: Independent Starlette + official MCP SDK (`mcp>=2.4`) server exposing `/mcp` via **Streamable HTTP** (`stateless_http=True`, `json_response=True`). Validates Bearer JWTs on every `/mcp` request and forwards the exact user token to the Commerce API.
3. **Genie AI Agent (`backend/agent/`)**: LangGraph state graph that binds the 8 MCP tool schemas and executes **every** tool invocation through `streamable_http_client` against `/mcp` — zero bypassed or duplicated tools.
4. **Next.js Frontend (`frontend/`)**: Responsive App Router UI with streaming SSE chat, live cart sidebar, expandable MCP tool traces, interactive menu filtering, and real-time order tracking.

## 2. Database Entities (12 Normalized Tables)

- `users`, `user_profiles`
- `restaurants`, `dishes`
- `carts`, `cart_items`
- `order_confirmations`, `orders`, `order_items`, `order_status_history`
- `conversations`, `conversation_messages`

Every user-owned table derives `user_id` strictly from the verified JWT `sub` claim — never from client payloads.

## 3. Deterministic ETA Formula

```
haversine_km = great-circle distance(user.lat/lng, restaurant.lat/lng)
road_km = haversine_km * 1.28               # urban road multiplier
travel_minutes = max(4, round((road_km / 22.0) * 60 + 4))
eta_minutes = max(dish.prep_minutes) + travel_minutes
```

## 4. Multi-Layer Safety Guardrails

| Layer | Enforcement |
|-------|-------------|
| **Search & Menu** | Filters out incompatible `veg_type`, non-`jain_friendly` (for Jain), and allergen intersections (case-insensitive + synonyms). |
| **Add to Cart** | Rejects closed restaurants (`is_open=false`), dietary violations, allergen conflicts, unknown allergen lists when user has declared allergies, and mixed-restaurant carts without explicit replacement. |
| **Order Preview** | Revalidates entire cart, generates `CFM-<urlsafe-random>`, binds `user_id` + SHA-256 `cart_hash` + `expires_at`, flags `total > ₹2,000`. |
| **Order Placement** | Rejects invalid, expired, reused, other-user, or cart-modified confirmation IDs; re-checks restaurant open status & user restrictions; enforces `high_value_acknowledged=true` above ₹2,000; marks confirmation used atomically inside DB transaction with unique constraint on `orders.confirmation_id`. |
| **Prompt Injection Defense** | Detects and strips malicious instructions from untrusted restaurant descriptions (8 flagged in dataset v1), keeps raw copy in DB for auditability, flags `description_flagged`, and wraps tool output inside `[UNTRUSTED_CATALOG_DATA]` tags. |

## 5. Confirmation ID Lifecycle

```
Cart Modified ──► Invalidates all pending OrderConfirmations for user
preview_order ──► Creates CFM-... (hash of restaurant + items + total, TTL 600s)
place_order   ──► Verifies owner, unused, not invalidated, not expired, exact cart_hash,
                  restaurant open, diet/allergens valid, high-value ack (>₹2,000)
              ──► Atomically marks is_used=true, creates Order + OrderItems + PLACED history, clears Cart
```

## 6. Order Lifecycle Simulator

Strict forward-only sequence:
`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`

- `CANCELLED` is allowed only from `PLACED`, `ACCEPTED`, or `PREPARING`.
- Every transition persists an `OrderStatusHistory` row and publishes an SSE event to the owner's `/api/orders/stream` subscribers.
