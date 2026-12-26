"""Calls the model through LiteLLM -> OpenRouter -> Cerebras."""

import asyncio
import logging
import os
from typing import Any

from .errors import LLMError, LLMNotConfiguredError
from .models import AssistantOutput

logger = logging.getLogger(__name__)

MODEL = "openrouter/openai/gpt-oss-120b"
EXTRA_BODY = {"provider": {"order": ["cerebras"]}}
TIMEOUT_SECONDS = 30.0


def _load_litellm() -> Any:
    """Import LiteLLM on first use: it takes over a second, which would slow startup."""
    # Otherwise the import downloads a pricing table that we do not use.
    os.environ.setdefault("LITELLM_LOCAL_MODEL_COST_MAP", "True")
    import litellm

    litellm.suppress_debug_info = True
    return litellm


async def complete(messages: list[dict[str, str]]) -> str | None:
    """Return the raw JSON text of the model's reply.

    Provider errors are logged with the key removed; callers only see a generic LLMError.
    """
    api_key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    if not api_key:
        raise LLMNotConfiguredError(
            "AI chat is not configured. Set OPENROUTER_API_KEY in .env and restart."
        )
    try:
        litellm = await asyncio.to_thread(_load_litellm)
        # LiteLLM's timeout applies per network read, so also bound the call as a whole.
        async with asyncio.timeout(TIMEOUT_SECONDS):
            response = await litellm.acompletion(
                model=MODEL,
                messages=messages,
                response_format=AssistantOutput,
                reasoning_effort="low",
                extra_body=EXTRA_BODY,
                api_key=api_key,
                timeout=TIMEOUT_SECONDS,
                max_retries=0,
            )
        return response.choices[0].message.content
    except Exception as exc:
        logger.error(
            "LLM call failed: %s: %s", type(exc).__name__, str(exc).replace(api_key, "***")
        )
        # `from None`: the original may contain provider details or the key.
        if "timeout" in type(exc).__name__.lower():
            raise LLMError("The AI assistant took too long to respond. Please try again.") from None
        raise LLMError("The AI assistant is unavailable right now. Please try again.") from None
