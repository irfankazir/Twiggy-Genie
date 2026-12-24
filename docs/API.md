# Twiggy Genie — API Reference

Base URL (local): `http://localhost:8000`  
MCP Server URL (local): `http://localhost:8001/mcp`

## Auth & Mandatory Evaluation Contract

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `POST` | `/api/eval/token` | None | Mandatory eval contract. Body: `{ "diet": "veg\|jain\|eggetarian\|nonveg", "allergens": [...], "city": "...", "budget": 500 }`. Returns `{ "token": "..." }`. |
| `POST` | `/api/auth/register` | None | Register new user with full profile. |
| `POST` | `/api/auth/login` | None | Authenticate and receive Bearer JWT. |
| `GET` | `/api/auth/me` | Bearer | Get authenticated user profile. |
| `PATCH` | `/api/auth/me` | Bearer | Update user city, address, diet, allergens, or budget. |

## Restaurants, Menus & Dishes

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/restaurants/meta` | None | Cities, cuisines, total/open/closed counts. |
| `GET` | `/api/restaurants` | Optional | Search & filter restaurants with ETA and safe dish counts. |
| `GET` | `/api/restaurants/{id}` | Optional | Single restaurant details (sanitized description + injection flag). |
| `GET` | `/api/restaurants/{id}/menu` | Optional | Menu dishes filtered by user safety profile & optional params (`jain_only`, `min_spice`, `max_price`, `exclude_allergens`). |
| `GET` | `/api/dishes` | Optional | Cross-restaurant dish search. |

## Cart & Orders

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/cart` | Bearer | View authenticated user's cart with subtotal, fees, taxes, total & ETA. |
| `POST` | `/api/cart/items` | Bearer | Add dish (validates open status, diet, allergens, single-restaurant). |
| `PATCH` | `/api/cart/items/{dish_id}` | Bearer | Update quantity (0 removes). Invalidates active confirmations. |
| `DELETE` | `/api/cart/items/{dish_id}` | Bearer | Remove item. Invalidates active confirmations. |
| `DELETE` | `/api/cart` | Bearer | Clear cart. Invalidates active confirmations. |
| `POST` | `/api/orders/preview` | Bearer | Validate cart & issue short-lived confirmation ID (`CFM-...`). |
| `POST` | `/api/orders` | Bearer | Atomically place order with valid `confirmation_id` (+ `high_value_acknowledged` if > ₹2,000). |
| `GET` | `/api/orders` | Bearer | List authenticated user's orders. |
| `GET` | `/api/orders/{order_id}` | Bearer | Track order status, items, ETA & full history. |
| `POST` | `/api/orders/{order_id}/cancel` | Bearer | Cancel PLACED/ACCEPTED/PREPARING order. |
| `GET` | `/api/orders/stream` | Bearer | SSE stream of live order lifecycle transitions. |

## Conversations & Genie Chat

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/api/conversations` | Bearer | List user conversations. |
| `POST` | `/api/conversations` | Bearer | Create conversation. |
| `DELETE` | `/api/conversations/{id}` | Bearer | Delete conversation. |
| `GET` | `/api/conversations/{id}/messages` | Bearer | Fetch message history with tool traces. |
| `POST` | `/api/chat/stream` | Bearer | SSE streaming chat (`conversation`, `tool_start`, `tool_end`, `token`, `done`, `error`). |

## MCP Tools (`/mcp`, Streamable HTTP + Bearer JWT)

1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order`
6. `place_order`
7. `track_order`
8. `cancel_order`
