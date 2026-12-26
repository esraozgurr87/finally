import json

import pytest

from app.llm.mock import is_mock_enabled, mock_complete
from app.llm.models import parse_output


def run(message):
    data = json.loads(mock_complete(message, {"total_value": 10000.0}))
    parse_output(json.dumps(data))
    return data


@pytest.mark.parametrize(
    ("message", "side", "quantity", "ticker"),
    [
        ("buy 5 AAPL", "buy", 5, "AAPL"),
        ("Please SELL 2.5 shares of tsla.", "sell", 2.5, "TSLA"),
        ("buy 1 share of V", "buy", 1, "V"),
        ("buy 3 shares NVDA now", "buy", 3, "NVDA"),
        ("buy -1 AAPL", "buy", -1, "AAPL"),
    ],
)
def test_trade(message, side, quantity, ticker):
    data = run(message)
    assert data["trades"] == [{"ticker": ticker, "side": side, "quantity": quantity}]
    assert data["watchlist_changes"] == []


@pytest.mark.parametrize(
    ("message", "action", "ticker"),
    [
        ("add PYPL to my watchlist", "add", "PYPL"),
        ("Watch pypl", "add", "PYPL"),
        ("remove NFLX from my watchlist", "remove", "NFLX"),
        ("unwatch NFLX.", "remove", "NFLX"),
    ],
)
def test_watchlist(message, action, ticker):
    data = run(message)
    assert data["watchlist_changes"] == [{"ticker": ticker, "action": action}]
    assert data["trades"] == []


def test_several_actions():
    data = run("add PYPL, buy 1 AAPL and sell 2 TSLA")
    assert len(data["trades"]) == 2
    assert len(data["watchlist_changes"]) == 1


@pytest.mark.parametrize("message", ["How is my portfolio?", "buy 10 shares", "my watchlist"])
def test_default_response(message):
    data = run(message)
    assert data["message"].startswith("Mock response:")
    assert "10,000.00" in data["message"]
    assert data["trades"] == data["watchlist_changes"] == []


@pytest.mark.parametrize(("value", "expected"), [("true", True), ("TRUE", True), ("false", False)])
def test_flag(monkeypatch, value, expected):
    monkeypatch.setenv("LLM_MOCK", value)
    assert is_mock_enabled() is expected
