"""Authenticated Streamable HTTP MCP client with connection reuse for Twiggy Genie."""
from __future__ import annotations

import json
import time
from typing import Any

import httpx2
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

from backend.app.core.config import get_settings


def _extract_result(call_result: Any) -> Any:
    """Extract JSON payload cleanly from MCP CallToolResult."""
    if getattr(call_result, "structuredContent", None) is not None:
        return call_result.structuredContent
    content = getattr(call_result, "content", None) or []
    texts = []
    for block in content:
        text = getattr(block, "text", None)
        if text is not None:
            texts.append(text)
    if not texts:
        return {"ok": not getattr(call_result, "isError", False)}
    joined = "\n".join(texts)
    try:
        return json.loads(joined)
    except Exception:
        return {"ok": not getattr(call_result, "isError", False), "text": joined}


async def list_mcp_tools(bearer_token: str, server_url: str | None = None) -> list[dict[str, Any]]:
    url = server_url or get_settings().MCP_SERVER_URL
    headers = {"Authorization": f"Bearer {bearer_token}"}
    async with httpx2.AsyncClient(headers=headers, timeout=20.0) as http_client:
        async with streamable_http_client(url, http_client=http_client) as streams:
            read_stream, write_stream = streams[0], streams[1]
            async with ClientSession(read_stream, write_stream) as session:
                await session.initialize()
                res = await session.list_tools()
                return [
                    {
                        "name": t.name,
                        "description": t.description or "",
                        "input_schema": getattr(t, "inputSchema", None) or getattr(t, "input_schema", {}),
                    }
                    for t in res.tools
                ]


async def call_mcp_tool(
    bearer_token: str,
    tool_name: str,
    arguments: dict[str, Any] | None = None,
    server_url: str | None = None,
) -> tuple[Any, int]:
    """Call a tool on the real Twiggy MCP Server and return (parsed_result, latency_ms)."""
    url = server_url or get_settings().MCP_SERVER_URL
    headers = {"Authorization": f"Bearer {bearer_token}"}
    t0 = time.perf_counter()
    async with httpx2.AsyncClient(headers=headers, timeout=20.0) as http_client:
        async with streamable_http_client(url, http_client=http_client) as streams:
            read_stream, write_stream = streams[0], streams[1]
            async with ClientSession(read_stream, write_stream) as session:
                await session.initialize()
                result = await session.call_tool(tool_name, arguments=arguments or {})
                latency_ms = int(round((time.perf_counter() - t0) * 1000))
                return _extract_result(result), latency_ms


async def call_mcp_tools_batch(
    bearer_token: str,
    calls: list[tuple[str, dict[str, Any]]],
    server_url: str | None = None,
) -> list[tuple[Any, int]]:
    """Execute multiple MCP tool calls inside ONE initialized Streamable HTTP session.

    Eliminates repeated handshake/initialize roundtrips when the agent invokes
    several tools in a single turn.
    """
    if not calls:
        return []
    url = server_url or get_settings().MCP_SERVER_URL
    headers = {"Authorization": f"Bearer {bearer_token}"}
    results: list[tuple[Any, int]] = []
    async with httpx2.AsyncClient(headers=headers, timeout=25.0) as http_client:
        async with streamable_http_client(url, http_client=http_client) as streams:
            read_stream, write_stream = streams[0], streams[1]
            async with ClientSession(read_stream, write_stream) as session:
                await session.initialize()
                for tool_name, arguments in calls:
                    t0 = time.perf_counter()
                    res = await session.call_tool(tool_name, arguments=arguments or {})
                    latency_ms = int(round((time.perf_counter() - t0) * 1000))
                    results.append((_extract_result(res), latency_ms))
    return results
