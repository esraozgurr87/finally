"""Errors raised by the LLM layer. Their text is safe to show to the user."""


class LLMError(Exception):
    """The model call failed or returned unusable output."""


class LLMNotConfiguredError(LLMError):
    """No API key is available."""
