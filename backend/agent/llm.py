"""Configurable LLM provider factory for Genie Agent."""
from __future__ import annotations

from langchain_core.language_models import BaseChatModel

from backend.app.core.config import get_settings


class LLMConfigError(RuntimeError):
    """Raised when an LLM provider API key is missing or unsupported."""


def is_llm_configured() -> bool:
    settings = get_settings()
    return bool(settings.LLM_API_KEY and settings.LLM_API_KEY.strip())


def build_llm() -> BaseChatModel:
    settings = get_settings()
    provider = (settings.LLM_PROVIDER or "gemini").strip().lower()
    api_key = (settings.LLM_API_KEY or "").strip()
    model = (settings.LLM_MODEL or "").strip()

    if not api_key:
        raise LLMConfigError(
            "LLM_API_KEY is not configured. Set LLM_PROVIDER (gemini or openai), "
            "LLM_API_KEY, and LLM_MODEL in your .env file to enable live LLM responses."
        )

    if provider in ("gemini", "google", "google-genai"):
        from langchain_google_genai import ChatGoogleGenerativeAI

        return ChatGoogleGenerativeAI(
            model=model or "gemini-3.5-flash-lite",
            google_api_key=api_key,
            temperature=0.2,
            timeout=20.0,
            max_retries=1,
        )

    if provider in ("openai", "openai-compatible", "groq", "openrouter", "deepseek"):
        from langchain_openai import ChatOpenAI

        kwargs = {
            "model": model or "gpt-4o-mini",
            "api_key": api_key,
            "temperature": 0.2,
            "timeout": 20.0,
            "max_retries": 1,
        }
        if settings.LLM_BASE_URL:
            kwargs["base_url"] = settings.LLM_BASE_URL.strip()
        return ChatOpenAI(**kwargs)

    raise LLMConfigError(
        f"Unsupported LLM_PROVIDER '{provider}'. Supported values: gemini, openai, openai-compatible."
    )
