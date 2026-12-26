import json

import pytest

from app.llm.errors import LLMError
from app.llm.models import parse_output


def test_full_output():
    output = parse_output(
        json.dumps(
            {
                "message": " Hi ",
                "trades": [{"ticker": "aapl", "side": "BUY", "quantity": 1.5}],
                "watchlist_changes": [{"ticker": "PYPL", "action": "add"}],
            }
        )
    )
    assert output.message == "Hi"
    trade, change = output.trades[0], output.watchlist_changes[0]
    assert (trade.ticker, trade.verb, trade.quantity, trade.error) == ("AAPL", "buy", 1.5, None)
    assert (change.ticker, change.verb, change.error) == ("PYPL", "add", None)


@pytest.mark.parametrize("extra", [{}, {"trades": None, "watchlist_changes": None}])
def test_action_lists_are_optional(extra):
    output = parse_output(json.dumps({"message": "Hi", **extra}))
    assert output.trades == output.watchlist_changes == []


@pytest.mark.parametrize(
    "content",
    [
        None,
        "",
        "plain text",
        '{"message": "cut off',
        "[]",
        "{}",
        '{"message": "  "}',
        '{"message": 5}',
        '{"message": "Hi", "trades": "none"}',
        "[" * 100_000,
    ],
)
def test_unusable_output_raises(content):
    with pytest.raises(LLMError):
        parse_output(content)


@pytest.mark.parametrize(
    "item",
    [
        "buy AAPL",
        None,
        {"side": "buy", "quantity": 1},
        {"ticker": "AAPL", "quantity": 1},
        {"ticker": "AAPL", "side": "buy"},
        {"ticker": "AAPL", "side": "buy", "quantity": "ten"},
        {"ticker": "AAPL", "side": "buy", "quantity": True},
        {"ticker": "AAPL", "side": "buy", "quantity": float("nan")},
        {"ticker": "AAPL", "side": "buy", "quantity": float("inf")},
        {"ticker": "AAPL", "side": "buy", "quantity": 10**400},
    ],
)
def test_malformed_trade_is_kept_with_an_error(item):
    good = {"ticker": "TSLA", "side": "sell", "quantity": 2}
    output = parse_output(json.dumps({"message": "Hi", "trades": [item, good]}))
    assert output.trades[0].error
    assert output.trades[0].quantity in (0.0, 1.0)  # always a valid JSON number
    assert output.trades[1].error is None


def test_unencodable_characters_are_replaced():
    output = parse_output('{"message": "a\\ud800b"}')
    assert output.message == "a?b"
