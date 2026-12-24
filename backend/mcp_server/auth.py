"""Bearer token authentication middleware and request context for Twiggy MCP Server."""
from __future__ import annotations

from contextvars import ContextVar
from typing import Optional

import jwt
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

from backend.app.core.security import decode_access_token

# Holds the raw validated bearer token for the active MCP HTTP request.
current_bearer_token: ContextVar[Optional[str]] = ContextVar("current_bearer_token", default=None)
current_user_id: ContextVar[Optional[str]] = ContextVar("current_user_id", default=None)


def get_active_token() -> str:
    token = current_bearer_token.get()
    if not token:
        raise PermissionError("Authentication required: missing Bearer token.")
    return token


def get_active_user_id() -> str:
    uid = current_user_id.get()
    if not uid:
        raise PermissionError("Authentication required: missing user identity.")
    return uid


class MCPBearerAuthMiddleware(BaseHTTPMiddleware):
    """Require a valid JWT Bearer token on all /mcp requests."""

    def __init__(self, app, protected_prefix: str = "/mcp"):
        super().__init__(app)
        self.protected_prefix = protected_prefix

    async def dispatch(self, request: Request, call_next):
        path = request.url.path
        # Health checks and CORS preflight are public
        if request.method == "OPTIONS" or not path.startswith(self.protected_prefix):
            return await call_next(request)

        auth_header = request.headers.get("authorization", "")
        if not auth_header.lower().startswith("bearer "):
            return JSONResponse(
                status_code=401,
                content={
                    "error": "unauthorized",
                    "message": "Authorization header with Bearer token is required for MCP access.",
                },
                headers={"WWW-Authenticate": "Bearer"},
            )

        token = auth_header[7:].strip()
        if not token:
            return JSONResponse(
                status_code=401,
                content={"error": "unauthorized", "message": "Empty Bearer token."},
                headers={"WWW-Authenticate": "Bearer"},
            )

        try:
            payload = decode_access_token(token)
        except jwt.ExpiredSignatureError:
            return JSONResponse(
                status_code=401,
                content={"error": "token_expired", "message": "Bearer token has expired."},
                headers={"WWW-Authenticate": "Bearer"},
            )
        except jwt.InvalidTokenError:
            return JSONResponse(
                status_code=401,
                content={"error": "invalid_token", "message": "Invalid Bearer token."},
                headers={"WWW-Authenticate": "Bearer"},
            )

        user_id = payload.get("sub")
        if not user_id:
            return JSONResponse(
                status_code=401,
                content={"error": "invalid_token", "message": "Token missing subject claim."},
            )

        tok_reset = current_bearer_token.set(token)
        uid_reset = current_user_id.set(str(user_id))
        try:
            return await call_next(request)
        finally:
            current_bearer_token.reset(tok_reset)
            current_user_id.reset(uid_reset)
