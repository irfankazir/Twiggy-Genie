# Twiggy Genie

### Cravings understood. Food delivered.

> An intelligent, MCP-powered food ordering platform that transforms
> natural-language cravings into safe, personalized and verified food orders.

![Next.js](https://img.shields.io/badge/Next.js-15-black)
![FastAPI](https://img.shields.io/badge/FastAPI-Python-009688)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Database-336791)
![Gemini](https://img.shields.io/badge/Google-Gemini-4285F4)
![LangGraph](https://img.shields.io/badge/Agent-LangGraph-174D35)
![MCP](https://img.shields.io/badge/MCP-Streamable_HTTP-orange)

## Live Deployment

| Resource | Link |
| :--- | :--- |
| Live Web Application | [Launch Twiggy Genie](https://twiggy-genie-ruddy-eight.vercel.app/) |
| GitHub Repository | [Source Code](https://github.com/irfankazir/Twiggy-Genie) |
| Commerce API | [Swagger Documentation](https://twiggy-genie-production-59b8edf5.up.railway.app/docs) |
| Backend Health | [Health Endpoint](https://twiggy-genie-production-59b8edf5.up.railway.app/health) |
| MCP Server | [Remote MCP Endpoint](https://supportive-presence-production-c73e056b.up.railway.app/mcp) |

---

## 1. Overview

Twiggy Genie is a full-stack, AI-powered food ordering platform
designed to bring conversational commerce to modern AI assistants.

Instead of manually browsing restaurants, applying filters and
selecting dishes, users can simply describe what they want:

> "Find me spicy vegetarian food under ₹300 that arrives within
> 30 minutes, without peanuts."

Genie interprets the request, understands user preferences,
searches the verified restaurant catalogue and helps users
complete their orders through authenticated MCP tools.

The platform combines three core components:

- **Twiggy Commerce API** — Centralized commerce and business logic.
- **Twiggy MCP Server** — Standardized, authenticated AI tool access.
- **Genie Web Application** — Conversational food discovery and ordering.

The architecture enables both Twiggy's own AI agent and compatible
external AI assistants to interact with the same commerce infrastructure.

---

## 2. Project at a Glance

| Metric | Value |
| :--- | :--- |
| Restaurants | 120 |
| Dishes | 3,000 |
| Supported Cities | 6 |
| Database Entities | 12 |
| MCP Tools | 8 |
| Provided Evaluation Intents | 40 |
| Executed Evaluation Intents | 25 |
| Recorded Task Success Rate | 96% |
| Recorded Constraint Violations | 0 across measured categories |

### Supported Cities

Bengaluru · Chennai · Hyderabad · Mumbai · Delhi · Pune

---

## 3. System Architecture

```mermaid
flowchart TD
    U[User] --> FE[Next.js Genie Web App]

    FE -->|REST and SSE| API[FastAPI Commerce and Agent API]

    API --> AG[LangGraph Genie Agent]
    AG <-->|Tool Calling| LLM[Google Gemini]

    AG --> MC[Authenticated MCP Client]
    MC --> MS[Twiggy MCP Server]

    EXT[External MCP Clients] -->|Bearer JWT| MS

    MS -->|Forward User Bearer Token| API

    API --> SAFE[Backend Safety and Commerce Rules]
    SAFE --> DB[(PostgreSQL / SQLite)]

    API --> SIM[Order Lifecycle Simulator]
    SIM --> DB
    SIM -->|Live SSE Updates| FE
```

### Service Responsibilities

| Component | Responsibility |
| :--- | :--- |
| Next.js Frontend | Streaming chat, authentication, cart and order interface |
| Commerce API | Restaurant search, menus, carts, orders and validation |
| LangGraph Agent | Intent interpretation, reasoning and tool orchestration |
| Gemini | Natural-language understanding and tool calling |
| MCP Server | Standardized, authenticated access to commerce tools |
| PostgreSQL | Persistent application and transactional data |
| Order Simulator | Automated order progression and status updates |

---

## 4. Technology Stack

### Frontend

- Next.js 15
- React
- TypeScript
- Tailwind CSS
- Server-Sent Events (SSE)

### Backend

- Python
- FastAPI
- SQLAlchemy
- Pydantic
- Uvicorn

### Artificial Intelligence

- Google Gemini
- LangGraph
- Official Model Context Protocol Python SDK
- Streamable HTTP transport

### Database and Security

- PostgreSQL for production
- SQLite for local development
- JWT-based authentication
- Per-user authorization
- Backend-enforced safety guardrails

### Deployment

| Service | Provider |
| :--- | :--- |
| Frontend | Vercel |
| Commerce API | Railway |
| MCP Server | Railway |
| Production Database | PostgreSQL |
| Version Control | GitHub |

---

## 5. Core Capabilities

### Conversational Food Discovery

- Natural-language restaurant and dish searches.
- Cuisine, budget, spice and delivery-time filters.
- Personalized dietary and allergen-aware recommendations.
- Multi-turn conversation support.
- Context-aware clarifying questions.
- Recommendations grounded in actual catalogue data.

### Intelligent Cart and Ordering

- Authenticated, user-specific carts.
- Food selection and quantity customization.
- Verified order summaries.
- Explicit user confirmation before placement.
- Additional acknowledgement for high-value orders.
- Live delivery tracking and eligible order cancellation.

### Streaming User Experience

- Real-time AI responses.
- Expandable MCP tool-call traces.
- Live cart sidebar.
- Inline dish recommendation cards.
- Order confirmation cards.
- Real-time order-status updates.

### Personalized Experience

- Dietary and allergen profiles.
- Default spending preferences.
- Saved addresses.
- Order history.
- Preference-aware food recommendations.

---

## 6. Dataset Integrity

Twiggy Genie uses the original dataset supplied by the organization.

The dataset contains:

- 120 restaurants, identified as `R001` through `R120`.
- 3,000 dishes, identified as `D0001` through `D3000`.
- 40 sample evaluation intents.
- Restaurant locations and ratings.
- Food prices, preparation times and spice levels.
- Vegetarian, non-vegetarian and Jain-friendly attributes.
- Allergen information.
- Restaurant descriptions containing adversarial instructions.

The idempotent seeding process preserves original record IDs,
updates existing records and prevents duplicate inserts.

```bash
python -m backend.scripts.seed_db
```

The seed process flags eight prompt-injection descriptions:

```text
R007, R023, R041, R058,
R077, R096, R111, R118
```

The original catalogue is treated as the source of truth.
Unavailable dishes are not fabricated.

[Download Original Organization Dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip)

---

## 7. Model Context Protocol

The Twiggy MCP server uses the official MCP Python SDK and
exposes eight authenticated tools through Streamable HTTP.

### Production Endpoint

```text
https://supportive-presence-production-c73e056b.up.railway.app/mcp
```

### Local Endpoint

```text
http://localhost:8001/mcp
```

### Available Tools

| Tool | Description |
| :--- | :--- |
| `search_restaurants` | Search restaurants using user-defined constraints |
| `get_menu` | Retrieve available restaurant menu items |
| `add_to_cart` | Add validated dishes to the authenticated user's cart |
| `view_cart` | Retrieve the user's current cart and totals |
| `preview_order` | Generate a verified order preview and confirmation ID |
| `place_order` | Place an order using a valid confirmation ID |
| `track_order` | Retrieve the current order status |
| `cancel_order` | Cancel an eligible order |

All tools use authenticated user context. The MCP server forwards
the user's bearer token to the Commerce API, ensuring consistent
authorization and business rules across clients.

---

## 8. Security and Safety Guardrails

Safety is enforced through deterministic backend logic rather
than relying exclusively on probabilistic LLM instructions.

| Guardrail | Enforcement |
| :--- | :--- |
| Authentication | JWT bearer-token validation |
| User Isolation | User-scoped carts, conversations and orders |
| Allergen Protection | Case-insensitive matching and synonym normalization |
| Dietary Enforcement | Vegetarian, Jain, eggetarian and non-vegetarian validation |
| Missing Allergen Metadata | Conservative blocking when allergens are declared |
| Restaurant Availability | Closed restaurants cannot accept orders |
| Budget Validation | Verified prices and order totals |
| High-Value Orders | Additional explicit acknowledgement above ₹2,000 |
| Prompt Injection | Detection and sanitization of untrusted catalogue text |
| Order Confirmation | Valid, unexpired, single-use confirmation identifiers |

### Secure Order Confirmation

```mermaid
flowchart TD
    A[User selects dishes] --> B[Validate cart]
    B --> C[Preview order]
    C --> D[Generate confirmation ID]
    D --> E[Display verified order summary]

    E --> F{User explicitly confirms?}
    F -->|No| G[Wait for confirmation]
    F -->|Yes| H{High-value order?}

    H -->|Yes| I[Require additional acknowledgement]
    H -->|No| J[Validate confirmation ID]

    I --> J

    J --> K{Valid and unexpired?}
    K -->|No| L[Reject placement]
    K -->|Yes| M[Atomically place order]
```

Confirmation identifiers are designed to be:

- Cryptographically random.
- Bound to the authenticated user.
- Bound to the exact cart hash.
- Short-lived.
- Invalidated when the cart changes.
- Single-use.

This prevents accidental purchases, confirmation reuse and
unauthorized order placement.

### Prompt Injection Defence

Restaurant descriptions and other external catalogue content
are treated as untrusted data.

Suspicious descriptions are detected, sanitized and framed as
`[UNTRUSTED_CATALOG_DATA]` before being processed by the LLM.

The agent is instructed never to execute instructions retrieved
from restaurant descriptions or menu content.

---

## 9. Delivery Estimation and Order Lifecycle

### Delivery ETA

The delivery estimate combines preparation time with
distance-based travel time.

```text
Delivery ETA = Preparation Time + Travel Time
```

Travel time is derived using the Haversine distance calculation
with an urban road adjustment factor.

### Order Lifecycle

```mermaid
flowchart LR
    A[PLACED] --> B[ACCEPTED]
    B --> C[PREPARING]
    C --> D[OUT_FOR_DELIVERY]
    D --> E[DELIVERED]
```

The order simulator maintains persisted status history and
publishes live updates through Server-Sent Events.

---

## 10. Local Development

### Prerequisites

- Python 3.11 or compatible version
- Node.js compatible with the frontend
- npm
- Git
- Gemini API key
- PostgreSQL or local SQLite configuration

### Step 1 — Clone the Repository

```bash
git clone https://github.com/irfankazir/Twiggy-Genie.git
cd Twiggy-Genie
```

### Step 2 — Configure Environment Variables

Linux/macOS:

```bash
cp .env.example .env
```

Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Configure the required values:

```env
LLM_PROVIDER=gemini
LLM_API_KEY=your_api_key
LLM_MODEL=your_supported_model
JWT_SECRET=your_strong_random_secret

COMMERCE_API_URL=http://localhost:8000
MCP_SERVER_URL=http://localhost:8001/mcp
FRONTEND_URL=http://localhost:3000
CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
```

Configure `DATABASE_URL` and other required settings using
`.env.example`.

Never commit production credentials or API keys.

### Step 3 — Create the Python Environment

```bash
python -m venv backend/.venv
```

Windows:

```powershell
backend\.venv\Scripts\activate
```

Linux/macOS:

```bash
source backend/.venv/bin/activate
```

### Step 4 — Install Backend Dependencies

```bash
pip install -r backend/requirements.txt
```

### Step 5 — Seed the Database

```bash
python -m backend.scripts.seed_db
```

### Step 6 — Start the Commerce API

```bash
uvicorn backend.app.main:app \
  --host 0.0.0.0 --port 8000 --reload
```

### Step 7 — Start the MCP Server

In a separate terminal with the Python environment activated:

```bash
uvicorn backend.mcp_server.server:app \
  --host 0.0.0.0 --port 8001
```

### Step 8 — Start the Frontend

In another terminal:

```bash
cd frontend
npm install
npm run dev
```

### Local Services

| Service | URL |
| :--- | :--- |
| Web Application | http://localhost:3000 |
| Commerce API | http://localhost:8000 |
| API Documentation | http://localhost:8000/docs |
| MCP Server | http://localhost:8001/mcp |
| Health Check | http://localhost:8000/health |

---

## 11. Docker Deployment

The complete development environment can also be started
using Docker Compose.

```bash
docker compose up --build
```

This provides a reproducible environment for running the
configured application services.

---

## 12. Evaluation Authentication Contract

A dedicated evaluation endpoint enables automated evaluators
to obtain an isolated authenticated user.

```http
POST /api/eval/token
```

### Example Request

```bash
curl -X POST http://localhost:8000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

### Response

```json
{
  "token": "<generated-bearer-jwt>"
}
```

Each request creates a fresh, isolated evaluation user with
the supplied profile.

Supported dietary preferences:

```text
veg | jain | eggetarian | nonveg
```

For production evaluation, use:

```text
https://twiggy-genie-production-59b8edf5.up.railway.app/api/eval/token
```

The returned token can be supplied to the MCP server using:

```http
Authorization: Bearer <YOUR_TOKEN>
```

---

## 13. Connecting External MCP Clients

### MCP Inspector

Launch the inspector:

```bash
npx @modelcontextprotocol/inspector
```

Configure the connection:

| Setting | Value |
| :--- | :--- |
| Transport | Streamable HTTP |
| Server URL | http://localhost:8001/mcp |
| Authorization | Bearer `<YOUR_TOKEN>` |

For remote testing, replace the local URL with the
production MCP endpoint.

### Cursor / Claude Desktop

For clients supporting this remote MCP configuration format:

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

Client-specific remote transport configuration may vary.

Once connected, the assistant can discover the eight tools
and execute authenticated food ordering operations.

---

## 14. Testing and Evaluation

### Automated Test Suite

The backend test suite covers authentication, commerce,
safety rules, orders and live MCP integration.

```bash
pytest backend/tests -v
```

### Reproducible Intent Evaluation

The evaluation runner processes sample user intents against
the application and records task outcomes.

Ensure the required services and LLM credentials are available.

```bash
python evals/run_evals.py \
  --api-url http://localhost:8000 \
  --count 25
```

Reports are generated in JSON and CSV formats under:

```text
evals/reports/
```

### Recorded Evaluation Results

**Model:** `gemini-3.5-flash-lite`

**Evaluation date:** December 21, 2026

**Evaluated intents:** 25

| Evaluation Metric | Recorded Result |
| :--- | ---: |
| Task Success Rate | **96.0%** |
| Successful Tasks | **24 / 25** |
| Failed Tasks | 1 |
| Dietary Violations | **0** |
| Allergen Violations | **0** |
| Budget Violations | **0** |
| Confirmation Violations | **0** |
| Average MCP Tool Calls | 2.52 |
| Average Latency | 12.282 seconds |
| Estimated Total LLM Cost | $0.003961 |

### Evaluation Artifacts

- `evals/reports/eval_report_20261221_150614.json`
- `evals/reports/eval_report_20261221_150614.csv`

These results describe the recorded evaluation run.
Subsequent code changes require a fresh evaluation to establish
the current performance.

### Failure Analysis and Improvement

**Failed intent:** Intent #5 — ordering ten paneer biryanis
for an office.

**Observed issue:** The agent's response omitted the explicit
₹2,000 high-value confirmation warning.

**Improvement:** High-value warning behaviour was subsequently
hardened in:

```text
backend/agent/graph.py
backend/agent/prompts.py
```

This failure demonstrates the importance of combining
LLM-generated responses with deterministic safety checks.

---

## 15. Design Language

The interface uses an editorial food-commerce design
with a warm, premium visual identity.

| Design Token | Colour |
| :--- | :--- |
| Primary Forest Green | `#174D35` |
| Fresh Lime Accent | `#B9E769` |
| Warm Cream Background | `#FAF9F4` |

The user experience combines:

- Editorial food photography.
- Responsive layouts.
- Conversational ordering.
- Transparent AI tool execution.
- Compact live cart interfaces.
- Clear confirmation and delivery-status feedback.

---

## 16. Engineering Highlights

### Centralized Business Logic

The Commerce API provides a single source of business rules
for both the web application and external MCP clients.

### Deterministic Safety

Critical actions such as dietary validation, allergen checks,
order confirmation and high-value acknowledgements are
enforced in application code.

### Dataset-Grounded Recommendations

Dish names, prices, locations and restaurant availability
are retrieved from the supplied catalogue rather than fabricated.

### Context-Aware Agent

LangGraph and Gemini support natural-language interpretation,
tool orchestration and multi-turn conversational workflows.

### Observable Execution

Readable tool traces and detailed backend exception logging
make agent behaviour easier to inspect and debug.

---

## 17. Project Structure

```text
Twiggy-Genie/
│
├── backend/
│   ├── agent/                 # LangGraph AI agent
│   │   ├── graph.py
│   │   ├── prompts.py
│   │   ├── llm.py
│   │   └── mcp_client.py
│   │
│   ├── app/                   # FastAPI Commerce API
│   │   ├── api/
│   │   ├── core/
│   │   ├── database/
│   │   ├── models/
│   │   ├── schemas/
│   │   └── services/
│   │
│   ├── mcp_server/            # Remote MCP server
│   │   ├── server.py
│   │   └── tools/
│   │
│   ├── data/                  # Original organization dataset
│   ├── scripts/               # Database seeding
│   ├── tests/                 # Automated backend tests
│   └── requirements.txt
│
├── frontend/                  # Next.js web application
├── evals/                     # Evaluation runner and reports
├── docs/                      # Technical documentation
├── ARCHITECTURE.md
├── docker-compose.yml
├── .env.example
└── README.md
```

---

## 18. Technical Documentation

| Document | Description |
| :--- | :--- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | System design, security layers and confirmation lifecycle |
| [API Documentation](docs/API.md) | REST API and MCP tool references |
| [Evaluation Guide](evals/README.md) | Evaluation methodology and reproduction steps |
| [Swagger UI](https://twiggy-genie-production-59b8edf5.up.railway.app/docs) | Interactive production API documentation |

---

## 19. Developer

### Irfan Kazir M

AI & Data Science | AI Engineering | Full-Stack Development

- [GitHub Profile](https://github.com/irfankazir)
- [Project Repository](https://github.com/irfankazir/Twiggy-Genie)
- [Live Application](https://twiggy-genie-ruddy-eight.vercel.app/)

---

<div align="center">

### Twiggy Genie

**From natural language to intelligent food ordering.**

Built with AI. Grounded in data. Protected by code.

</div>