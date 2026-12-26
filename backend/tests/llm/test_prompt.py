import json

from app.llm.prompt import SYSTEM_PROMPT, build_messages

PORTFOLIO = {
    "cash_balance": 9000.0,
    "positions_value": 1100.0,
    "total_value": 10100.0,
    "unrealized_pnl": 100.0,
    "unrealized_pnl_percent": 10.0,
    "positions": [
        {
            "ticker": "AAPL",
            "quantity": 3.123456789,
            "avg_cost": 100.123456,
            "current_price": 110.0,
            "market_value": 1100.0,
            "unrealized_pnl": 100.0,
            "unrealized_pnl_percent": 10.0,
            "weight": 1.0,
        }
    ],
}
WATCHLIST = [
    {"ticker": "TSLA", "price": 250.5, "day_change": 2.5, "day_change_percent": 1.0},
    {"ticker": "PYPL", "price": None, "day_change": None, "day_change_percent": None},
]


def test_system_message_carries_live_account_data():
    messages = build_messages(PORTFOLIO, WATCHLIST, [], "Hi")
    assert [m["role"] for m in messages] == ["system", "user"]
    assert messages[0]["content"].startswith(SYSTEM_PROMPT)
    data = json.loads(messages[0]["content"].split("Live account data:\n")[1])
    assert data["cash_balance"] == 9000.0
    assert data["total_value"] == 10100.0
    position = data["positions"][0]
    assert position["quantity"] == 3.123456789  # exact, so it can be sold in full
    assert position["avg_cost"] == 100.1235
    assert position["unrealized_pnl"] == 100.0
    assert data["watchlist"][0]["price"] == 250.5
    assert data["watchlist"][1]["price"] is None


def test_action_results_open_the_next_user_turn():
    actions = {
        "watchlist_changes": [
            {"ticker": "PYPL", "action": "add", "status": "applied", "error": None}
        ],
        "trades": [
            {"ticker": "AAPL", "side": "buy", "quantity": 2.0, "price": 110.0,
             "status": "executed", "error": None},
            {"ticker": "TSLA", "side": "buy", "quantity": 999.0, "price": None,
             "status": "failed", "error": "Insufficient cash"},
        ],
    }  # fmt: skip
    history = [
        {"role": "user", "content": "Go", "actions": None},
        {"role": "assistant", "content": "Requesting", "actions": actions},
    ]
    messages = build_messages(PORTFOLIO, WATCHLIST, history, "Next")
    assert [m["role"] for m in messages] == ["system", "user", "assistant", "user"]
    assert messages[1]["content"] == "Go"
    assert messages[2]["content"] == "Requesting"
    assert messages[3]["content"] == (
        "[Trading system: results of the actions you requested: watchlist add PYPL: applied; "
        "buy 2 AAPL: executed at $110.00; buy 999 TSLA: failed (Insufficient cash)]\n\nNext"
    )


def test_no_results_note_without_actions():
    history = [
        {"role": "user", "content": "Hi", "actions": None},
        {
            "role": "assistant",
            "content": "Hello",
            "actions": {"trades": [], "watchlist_changes": []},
        },
    ]
    assert build_messages(PORTFOLIO, [], history, "Next")[-1]["content"] == "Next"
