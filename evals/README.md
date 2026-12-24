# Twiggy Genie — Evaluation Framework

Executes sample intents from `backend/data/twiggy_genie_v1/intents.json` (40 total; default `--count 25`) end-to-end against the live Commerce API, MCP Server, and configured LLM agent.

## Metrics Measured
- Task success rate
- Dietary constraint violations
- Allergen violations
- Budget violations
- Confirmation-flow violations (single-turn unconfirmed order placement)
- Average MCP tool calls
- Average latency (ms)
- Estimated LLM cost (USD)

## Usage
```bash
# 1. Configure LLM_PROVIDER, LLM_API_KEY, LLM_MODEL in .env
# 2. Start Commerce API (:8000) and MCP Server (:8001)
python evals/run_evals.py --api-url http://localhost:8000 --count 25
```

Outputs are saved in `evals/reports/` as timestamped `.json` and `.csv` files.
If `LLM_API_KEY` is missing, the script exits honestly with status `blocked_missing_llm_key` rather than fabricating metrics.
