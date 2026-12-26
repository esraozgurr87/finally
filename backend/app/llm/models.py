"""Structured output schema, tolerant parsing of it, and the chat API models."""

import json
import math
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, field_validator
from pydantic_core import PydanticCustomError

from .errors import LLMError

MAX_MESSAGE_LENGTH = 4000


# --- Schema sent to the model -------------------------------------------------


class TradeRequest(BaseModel):
    ticker: str
    side: Literal["buy", "sell"]
    quantity: float


class WatchlistRequest(BaseModel):
    ticker: str
    action: Literal["add", "remove"]


# Passed as `response_format`. Strict structured output needs every field required. This is a
# comment because a docstring would be sent to the model as the schema description.
class AssistantOutput(BaseModel):
    message: str
    trades: list[TradeRequest]
    watchlist_changes: list[WatchlistRequest]


# --- Parsed output ------------------------------------------------------------


@dataclass(frozen=True)
class RequestedAction:
    """One action from the model. `error` is set if it is too malformed to attempt."""

    ticker: str
    verb: str  # trade side or watchlist action
    quantity: float = 0.0
    error: str | None = None


@dataclass(frozen=True)
class ParsedOutput:
    message: str
    trades: list[RequestedAction]
    watchlist_changes: list[RequestedAction]


def parse_output(content: str | None) -> ParsedOutput:
    """Parse the model's reply.

    Raises LLMError if the reply as a whole is unusable. A malformed individual action is
    kept with an `error` instead, so it does not discard the message or the other actions.
    """
    try:
        data = json.loads(content or "")
        # Lone surrogates are legal in JSON escapes but cannot be stored or sent as UTF-8.
        data = json.loads(clean_text(json.dumps(data, ensure_ascii=False)))
    except (ValueError, RecursionError) as exc:
        raise LLMError("The AI assistant returned an invalid response. Please try again.") from exc

    message = data.get("message") if isinstance(data, dict) else None
    if not isinstance(message, str) or not message.strip():
        raise LLMError("The AI assistant returned an invalid response. Please try again.")
    return ParsedOutput(
        message=message.strip(),
        trades=[_parse_action(item, "side") for item in _list_field(data, "trades")],
        watchlist_changes=[
            _parse_action(item, "action") for item in _list_field(data, "watchlist_changes")
        ],
    )


def clean_text(text: str) -> str:
    """Replace characters that cannot be encoded as UTF-8."""
    return text.encode("utf-8", "replace").decode("utf-8")


def _list_field(data: dict, name: str) -> list:
    value = data.get(name)
    if value is None:
        return []
    if not isinstance(value, list):
        raise LLMError("The AI assistant returned an invalid response. Please try again.")
    return value


def _parse_action(item: Any, verb_field: str) -> RequestedAction:
    """Check types only; TradingService decides whether the values are acceptable."""
    if not isinstance(item, dict):
        return RequestedAction("", "", error="The assistant sent a malformed action.")
    ticker, verb = item.get("ticker"), item.get(verb_field)
    errors = []
    if not isinstance(ticker, str) or not ticker.strip():
        ticker = ""
        errors.append("ticker is missing or invalid")
    if not isinstance(verb, str) or not verb.strip():
        verb = ""
        errors.append(f"{verb_field} is missing or invalid")
    quantity = 0.0
    if verb_field == "side":
        parsed = _finite_number(item.get("quantity"))
        if parsed is None:
            errors.append("quantity is missing or not a valid number")
        else:
            quantity = parsed
    return RequestedAction(
        ticker=ticker.strip().upper(),
        verb=verb.strip().lower(),
        quantity=quantity,
        error=f"Malformed request: {', '.join(errors)}." if errors else None,
    )


def _finite_number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    try:
        number = float(value)
    except OverflowError:
        return None
    return number if math.isfinite(number) else None


# --- HTTP API -----------------------------------------------------------------


class ChatRequest(BaseModel):
    message: str

    @field_validator("message")
    @classmethod
    def _check_message(cls, value: str) -> str:
        value = clean_text(value).strip()
        if not value:
            raise PydanticCustomError("blank", "must not be blank")
        if len(value) > MAX_MESSAGE_LENGTH:
            raise PydanticCustomError(
                "too_long", f"must be at most {MAX_MESSAGE_LENGTH} characters"
            )
        return value


class TradeResult(BaseModel):
    ticker: str
    side: str  # not an enum: a failed trade echoes whatever the model asked for
    quantity: float
    price: float | None = None
    status: Literal["executed", "failed"]
    error: str | None = None


class WatchlistResult(BaseModel):
    ticker: str
    action: str
    status: Literal["applied", "failed"]
    error: str | None = None


class ChatResponse(BaseModel):
    message: str
    trades: list[TradeResult]
    watchlist_changes: list[WatchlistResult]
