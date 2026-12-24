"""End-to-end MCP Server tests verifying Streamable HTTP, Bearer auth, and all 8 tools."""
from __future__ import annotations

import asyncio
import json
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx
import httpx2
import pytest
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

EXPECTED_TOOLS = {
    "search_restaurants",
    "get_menu",
    "add_to_cart",
    "view_cart",
    "preview_order",
    "place_order",
    "track_order",
    "cancel_order",
}


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _wait_ready(url: str, timeout: float = 45.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            r = httpx.get(url, timeout=1.5)
            if r.status_code == 200:
                return
        except Exception:
            pass
        time.sleep(0.25)
    raise RuntimeError(f"Service at {url} did not start in {timeout}s")


@pytest.fixture(scope="module")
def live_services(seeded_db):
    """Spin up real Commerce API + real MCP Streamable HTTP Server on ephemeral ports."""
    import os
    from backend.tests.conftest import _TMP_DB

    api_port = _free_port()
    mcp_port = _free_port()
    api_url = f"http://127.0.0.1:{api_port}"
    mcp_url = f"http://127.0.0.1:{mcp_port}/mcp"

    env = os.environ.copy()
    env["DATABASE_URL"] = f"sqlite:///{Path(_TMP_DB.name).as_posix()}"
    env["COMMERCE_API_URL"] = api_url
    env["MCP_SERVER_URL"] = mcp_url
    env["ORDER_SIMULATOR_ENABLED"] = "false"
    env["JWT_SECRET"] = "test-secret-key-at-least-32-chars-long-12345"

    root = str(Path(__file__).resolve().parents[2])
    py = sys.executable

    api_proc = subprocess.Popen(
        [py, "-m", "uvicorn", "backend.app.main:app", "--host", "127.0.0.1", "--port", str(api_port)],
        cwd=root,
        env=env,
    )
    mcp_proc = subprocess.Popen(
        [py, "-m", "uvicorn", "backend.mcp_server.server:app", "--host", "127.0.0.1", "--port", str(mcp_port)],
        cwd=root,
        env=env,
    )
    try:
        _wait_ready(f"{api_url}/health")
        _wait_ready(f"http://127.0.0.1:{mcp_port}/health")
        yield {"api_url": api_url, "mcp_url": mcp_url}
    finally:
        mcp_proc.terminate()
        api_proc.terminate()
        try:
            mcp_proc.wait(timeout=5)
            api_proc.wait(timeout=5)
        except Exception:
            mcp_proc.kill()
            api_proc.kill()


def _parse_tool_json(call_result):
    if getattr(call_result, "structuredContent", None) is not None:
        return call_result.structuredContent
    return json.loads(call_result.content[0].text)


def test_mcp_auth_required_without_token(live_services):
    resp = httpx.post(
        live_services["mcp_url"],
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
        headers={"Accept": "application/json, text/event-stream"},
    )
    assert resp.status_code == 401

    bad = httpx.post(
        live_services["mcp_url"],
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
        headers={
            "Authorization": "Bearer invalid.jwt.token",
            "Accept": "application/json, text/event-stream",
        },
    )
    assert bad.status_code == 401


def test_mcp_all_8_tools_end_to_end(live_services):
    api_url = live_services["api_url"]
    mcp_url = live_services["mcp_url"]

    tok = httpx.post(
        f"{api_url}/api/eval/token",
        json={"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500},
    ).json()["token"]

    async def scenario():
        headers = {"Authorization": f"Bearer {tok}"}
        async with httpx2.AsyncClient(headers=headers, timeout=20.0) as http_client:
            async with streamable_http_client(mcp_url, http_client=http_client) as streams:
                async with ClientSession(streams[0], streams[1]) as session:
                    await session.initialize()

                    # 1. Verify exactly the 8 required tools are registered
                    tools_res = await session.list_tools()
                    names = {t.name for t in tools_res.tools}
                    assert names == EXPECTED_TOOLS, f"Expected {EXPECTED_TOOLS}, got {names}"

                    # 2. search_restaurants
                    sr = _parse_tool_json(
                        await session.call_tool("search_restaurants", {"city": "Bengaluru", "max_price": 400})
                    )
                    assert sr["ok"] is True
                    assert sr["count"] > 0

                    # 3. get_menu on R001
                    menu = _parse_tool_json(await session.call_tool("get_menu", {"restaurant_id": "R001"}))
                    assert menu["ok"] is True
                    assert menu["restaurant"]["id"] == "R001"
                    assert len(menu["dishes"]) > 0
                    # Every returned dish must be veg and peanut-free
                    for d in menu["dishes"]:
                        assert d["veg_type"] == "veg"
                        assert "peanut" not in [a.lower() for a in d["allergens"]]

                    safe_dish_id = menu["dishes"][0]["id"]

                    # 4. add_to_cart
                    added = _parse_tool_json(
                        await session.call_tool("add_to_cart", {"dish_id": safe_dish_id, "quantity": 1})
                    )
                    assert added["ok"] is True
                    assert added["cart"]["item_count"] == 1

                    # 5. view_cart
                    viewed = _parse_tool_json(await session.call_tool("view_cart", {}))
                    assert viewed["ok"] is True
                    assert viewed["cart"]["items"][0]["dish_id"] == safe_dish_id

                    # 6. preview_order
                    preview = _parse_tool_json(
                        await session.call_tool("preview_order", {"delivery_instructions": "Ring bell"})
                    )
                    assert preview["ok"] is True
                    conf_id = preview["preview"]["confirmation_id"]
                    assert conf_id.startswith("CFM-")

                    # 7. place_order with valid confirmation_id
                    placed = _parse_tool_json(
                        await session.call_tool("place_order", {"confirmation_id": conf_id})
                    )
                    assert placed["ok"] is True
                    order_id = placed["order"]["order_id"]
                    assert placed["order"]["status"] == "PLACED"

                    # 8. track_order
                    tracked = _parse_tool_json(await session.call_tool("track_order", {"order_id": order_id}))
                    assert tracked["ok"] is True
                    assert tracked["order"]["order_id"] == order_id

                    # 9. cancel_order
                    cancelled = _parse_tool_json(await session.call_tool("cancel_order", {"order_id": order_id}))
                    assert cancelled["ok"] is True
                    assert cancelled["order"]["status"] == "CANCELLED"

    asyncio.run(scenario())
