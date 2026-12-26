"""Deterministic stand-in for the model, used when LLM_MOCK=true."""

import json
import os
import re

_TICKER = r"(?!shares?\b)([a-z][a-z0-9.\-]*)"
_TRADE = re.compile(
    rf"\b(buy|sell)\s+(-?(?:\d+(?:\.\d+)?|\.\d+))\s+(?:shares?\s+)?(?:of\s+)?{_TICKER}",
    re.IGNORECASE,
)
_WATCHLIST = re.compile(rf"\b(add|watch|remove|unwatch)\s+{_TICKER}", re.IGNORECASE)
_ACTIONS = {"add": "add", "watch": "add", "remove": "remove", "unwatch": "remove"}


def is_mock_enabled() -> bool:
    return os.environ.get("LLM_MOCK", "").strip().lower() == "true"


def mock_complete(user_message: str, portfolio: dict) -> str:
    """Return the same kind of JSON text the real model would."""
    trades = [
        {"ticker": _ticker(ticker), "side": side.lower(), "quantity": float(quantity)}
        for side, quantity, ticker in _TRADE.findall(user_message)
    ]
    changes = [
        {"ticker": _ticker(ticker), "action": _ACTIONS[verb.lower()]}
        for verb, ticker in _WATCHLIST.findall(user_message)
    ]
    requests = [f"{c['action']} {c['ticker']} (watchlist)" for c in changes]
    requests += [f"{t['side']} {t['quantity']:.10g} {t['ticker']}" for t in trades]
    if requests:
        message = f"Mock response: requesting {', '.join(requests)}."
    else:
        message = f"Mock response: your portfolio is worth ${portfolio['total_value']:,.2f}."
    return json.dumps({"message": message, "trades": trades, "watchlist_changes": changes})


def _ticker(text: str) -> str:
    return text.rstrip(".-").upper()  # drop sentence punctuation
