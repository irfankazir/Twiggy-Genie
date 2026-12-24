# Twiggy Genie — AI-Powered Food Ordering Platform

> **Cravings understood. Food delivered.**  
> Production-quality full-stack application combining **FastAPI Commerce API**, **official MCP SDK Streamable HTTP Server (`/mcp`)**, **LangGraph AI Agent**, **strict backend safety guardrails**, and a **Next.js 15 editorial web app**.

---

## Architecture Overview

```
User ──► Next.js Genie Web App (:3000)
              │  (REST + SSE streaming)
              ▼
         Commerce & Agent API (:8000) ──► LangGraph Genie Agent
              │                                  │
              │                          Authenticated MCP Client
              │                                  │
              │                                  ▼
              │                       Twiggy MCP Server (:8001/mcp)
              │                       (Streamable HTTP + Bearer JWT)
              │                       [8 Required Tools]
              │                                  │
              └──────────◄───────────────────────┘
                         (HTTP forwarding user's Bearer token)
                                  │
                                  ▼
                       PostgreSQL / SQLite DB
                (120 restaurants · 3,000 dishes · 12 entities)
```

External MCP clients (**Claude Desktop**, **Cursor**, **MCP Inspector**) connect directly to `http://localhost:8001/mcp` using the same Bearer token.

---

## Key Features

- **Exact Dataset Seeding**: Idempotent seed (`backend/scripts/seed_db.py`) imports all **120 restaurants (`R001`–`R120`)** and **3,000 dishes (`D0001`–`D3000`)**, flagging **8 prompt-injection restaurant descriptions** (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`).
- **Mandatory Evaluation Auth Contract**: `POST /api/eval/token` creates a fresh isolated user per call with supplied `{ diet, allergens, city, budget }` and returns `{ "token": "..." }`.
- **Official MCP Server (`mcp>=2.4`, Streamable HTTP)**: Exposes **exactly 8 tools** at `/mcp` with Bearer JWT authentication:
  1. `search_restaurants`
  2. `get_menu`
  3. `add_to_cart`
  4. `view_cart`
  5. `preview_order`
  6. `place_order`
  7. `track_order`
  8. `cancel_order`
- **Hard Backend Guardrails**:
  - Allergen safety (case-insensitive + synonyms, blocks missing metadata when allergens declared).
  - Dietary enforcement (`veg`, `jain`, `eggetarian`, `nonveg`).
  - Closed restaurant blocking (`is_open: false` cannot accept orders).
  - Deterministic Haversine + urban road-factor Delivery ETA (`prep_minutes + travel_minutes`).
  - Cryptographically random confirmation IDs (`CFM-...`), bound to user ID, exact cart hash, and short expiry; invalidated on every cart modification; atomic single-use placement.
  - **₹2,000+ High-Value Order Protection**: Requires explicit secondary acknowledgement enforced in backend logic.
  - **Prompt Injection Defense**: Untrusted catalog text is sanitized, flagged, and framed as `[UNTRUSTED_CATALOG_DATA]` before reaching the LLM.
- **Order Lifecycle Simulator**: Progresses active orders `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` with persisted status history and live SSE push updates into both chat and `/orders`.
- **Premium Next.js UI**: Deep forest green (`#174D35`), fresh lime (`#B9E769`), warm cream (`#FAF9F4`), custom editorial food photography, live cart sidebar, expandable MCP tool traces, inline dish recommendation cards, and order confirmation cards.

---

## Local Setup & Run Commands

### 1. Environment Variables
```bash
cp .env.example .env
# Edit .env to set LLM_PROVIDER, LLM_API_KEY, LLM_MODEL, and a strong JWT_SECRET
```

### 2. Backend Setup & Seed
```bash
python -m venv backend/.venv
# Windows:
backend\.venv\Scripts\activate
# Linux/macOS:
source backend/.venv/bin/activate

pip install -r backend/requirements.txt
python -m backend.scripts.seed_db
```

### 3. Run Commerce API (port 8000)
```bash
uvicorn backend.app.main:app --host 0.0.0.0 --port 8000 --reload
```

### 4. Run Twiggy MCP Server (port 8001)
```bash
uvicorn backend.mcp_server.server:app --host 0.0.0.0 --port 8001
```

### 5. Run Next.js Frontend (port 3000)
```bash
cd frontend
npm install
npm run dev
```

### Or Run Everything with Docker Compose
```bash
docker compose up --build
```

---

## Obtain an Evaluation Token

```bash
curl -X POST http://localhost:8000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response:
```json
{ "token": "<generated-bearer-jwt>" }
```

---

## Connecting External MCP Clients

### MCP Inspector
```bash
npx @modelcontextprotocol/inspector
```
- Transport: **Streamable HTTP**
- URL: `http://localhost:8001/mcp`
- Header: `Authorization: Bearer <YOUR_TOKEN>`

### Claude Desktop / Cursor (`mcp.json`)
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://localhost:8001/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

---

## Testing & Evaluations

### Run Automated Pytest Suite (Auth, Commerce, Safety, Orders, Live MCP)
```bash
pytest backend/tests -v
```

### Run Reproducible Intent Evaluation (requires `LLM_API_KEY` + running services)
```bash
python evals/run_evals.py --api-url http://localhost:8000 --count 25
```
Reports are written to `evals/reports/` in both JSON and CSV format.

#### Measured Evaluation Results (`gemini-3.5-flash-lite`, 25 intents)
| Metric | Result |
|--------|--------|
| **Task success rate** | **96.0% (24/25)** |
| **Dietary violations** | **0** |
| **Allergen violations** | **0** |
| **Budget violations** | **0** |
| **Confirmation violations** | **0** |
| **Average MCP tool calls** | **2.52** |
| **Average latency** | **12,282 ms** |
| **Estimated LLM cost (25 intents)** | **$0.003961** |

- Report files: `evals/reports/eval_report_20261221_150614.json` and `.csv`.
- Only failure: Intent #5 (`order 10 paneer biryanis for the office` — missing explicit ₹2,000 high-value confirmation warning in agent prose; subsequently hardened deterministically in `backend/agent/graph.py` and `backend/agent/prompts.py`).

---

## Additional Docs
- [ARCHITECTURE.md](./ARCHITECTURE.md) — system design, safety layers, confirmation lifecycle, prompt-injection defense.
- [docs/API.md](./docs/API.md) — REST & MCP endpoint reference.
- [evals/README.md](./evals/README.md) — evaluation methodology.
