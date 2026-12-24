"""LangGraph state definition for Twiggy Genie agent."""
from __future__ import annotations

from typing import Annotated, Any, TypedDict

from langgraph.graph.message import add_messages


class GenieState(TypedDict):
    messages: Annotated[list, add_messages]
    user_profile: dict[str, Any]
    bearer_token: str
    tool_traces: list[dict[str, Any]]
    active_confirmation_id: str | None
    requires_high_value_ack: bool
    user_confirmed_order: bool
    high_value_acknowledged: bool
    recommendations: list[dict[str, Any]]
    order_preview: dict[str, Any] | None
    placed_order: dict[str, Any] | None
    cart_updated: bool
