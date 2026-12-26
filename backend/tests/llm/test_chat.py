"""POST /api/chat through the real TradingService and database."""

import pytest

import db
from app.llm.chat import UNEXPECTED_ERROR
from app.llm.errors import LLMError


def post(client, message="Hi"):
    return client.post("/api/chat", json={"message": message})


def trade(ticker="AAPL", side="buy", quantity=1):
    return {"ticker": ticker, "side": side, "quantity": quantity}


def test_plain_reply(client, model):
    response = post(client)
    assert response.status_code == 200
    assert response.json() == {"message": "Hello", "trades": [], "watchlist_changes": []}


def test_trade_executes_and_is_stored(client, model):
    model.reply = {"message": "Placing it", "trades": [trade(quantity=10)]}
    body = post(client, "buy 10 AAPL").json()
    assert body["message"] == "Placing it"
    assert body["trades"] == [
        {"ticker": "AAPL", "side": "buy", "quantity": 10.0, "price": 100.0,
         "status": "executed", "error": None}
    ]  # fmt: skip
    assert db.get_cash_balance() == 9000.0
    user, assistant = db.get_chat_messages()
    assert (user["role"], user["content"], user["actions"]) == ("user", "buy 10 AAPL", None)
    assert (assistant["role"], assistant["content"]) == ("assistant", "Placing it")
    assert assistant["actions"] == {"trades": body["trades"], "watchlist_changes": []}


def test_bad_actions_fail_without_stopping_the_rest(client, model):
    model.reply = {
        "message": "On it",
        "trades": [
            trade(side="short"),
            trade(quantity=-5),
            trade(quantity="ten"),
            trade(quantity=1000),
            trade("TSLA", "sell"),
            trade("ZZZZ"),
            trade(quantity=2),
        ],
        "watchlist_changes": [
            {"ticker": "PYPL", "action": "follow"},
            {"ticker": "bad ticker", "action": "add"},
            {"ticker": "IBM", "action": "remove"},
            {"ticker": "PYPL", "action": "add"},
        ],
    }
    response = post(client)
    assert response.status_code == 200
    body = response.json()
    assert [t["status"] for t in body["trades"]] == ["failed"] * 6 + ["executed"]
    assert [c["status"] for c in body["watchlist_changes"]] == ["failed"] * 3 + ["applied"]
    failed = [a for a in body["trades"] + body["watchlist_changes"] if a["status"] == "failed"]
    assert all(a["error"] for a in failed)
    # Every failure is also spelled out in the text the user reads.
    text, note = body["message"].split("\n\nNot completed:\n")
    assert text == "On it"
    assert len(note.splitlines()) == len(failed)
    assert all(a["error"] in note for a in failed)
    assert db.get_position("AAPL")["quantity"] == 2
    assert "PYPL" in [row["ticker"] for row in db.get_watchlist()]


def test_watchlist_changes_apply_before_trades(client, model, service):
    async def add_with_price(ticker):
        service._source.tickers.append(ticker)
        service._cache.update(ticker, 50.0)

    service._source.add_ticker = add_with_price
    model.reply = {
        "message": "On it",
        "trades": [trade("PYPL")],
        "watchlist_changes": [{"ticker": "PYPL", "action": "add"}],
    }
    assert post(client).json()["trades"][0]["status"] == "executed"


def test_adding_a_watched_ticker_counts_as_applied(client, model):
    model.reply = {"message": "Ok", "watchlist_changes": [{"ticker": "AAPL", "action": "add"}]}
    assert post(client).json()["watchlist_changes"][0]["status"] == "applied"


def test_unexpected_error_is_not_exposed(client, model, service, monkeypatch):
    async def broken(*args):
        raise RuntimeError("secret internals")

    monkeypatch.setattr(service, "execute_trade", broken)
    model.reply = {"message": "On it", "trades": [trade()]}
    response = post(client)
    assert response.json()["trades"][0]["error"] == UNEXPECTED_ERROR
    assert "secret" not in response.text


def test_next_turn_sees_history_and_results(client, model):
    model.reply = {"message": "Trying", "trades": [trade(quantity=1000)]}
    post(client, "buy 1000 AAPL")
    model.reply = {"message": "It failed"}
    post(client, "did it work?")
    messages = model.calls[1]
    assert [m["role"] for m in messages] == ["system", "user", "assistant", "user"]
    assert messages[1]["content"] == "buy 1000 AAPL"
    assert "buy 1000 AAPL: failed (Insufficient cash" in messages[3]["content"]
    assert messages[3]["content"].endswith("did it work?")


@pytest.mark.parametrize(
    "reply",
    [
        '{"message": "x", "trades": [{"ticker": "AAPL", "side": "buy", "quantity": 1}]',
        {"trades": [trade()]},
        LLMError("Unavailable"),
    ],
)
def test_failed_call_runs_and_stores_nothing(client, model, reply):
    model.reply = reply
    response = post(client, "buy 1 AAPL")
    assert response.status_code == 502
    assert isinstance(response.json()["detail"], str)
    assert db.get_trades() == []
    assert db.get_chat_messages() == []


def test_missing_key_is_503_and_stores_nothing(client):
    response = post(client)
    assert response.status_code == 503
    assert "OPENROUTER_API_KEY" in response.json()["detail"]
    assert db.get_chat_messages() == []


def test_storage_failure_does_not_hide_executed_trades(client, model, monkeypatch):
    def broken(*args, **kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(db, "add_chat_message", broken)
    model.reply = {"message": "On it", "trades": [trade()]}
    response = post(client)
    assert response.status_code == 200
    assert response.json()["trades"][0]["status"] == "executed"


@pytest.mark.parametrize("message", ["", "  \n ", "x" * 4001])
def test_blank_and_overlong_messages_are_rejected(client, model, message):
    response = post(client, message)
    assert response.status_code == 422
    assert response.json()["detail"].startswith("message: must ")
    assert model.calls == []


def test_longest_message_is_accepted(client, model):
    assert post(client, "x" * 4000).status_code == 200


def test_mock_mode_uses_the_same_execution_path(client, model, monkeypatch):
    monkeypatch.setenv("LLM_MOCK", "true")
    body = post(client, "buy 5 AAPL and sell 1 TSLA").json()
    assert [t["status"] for t in body["trades"]] == ["executed", "failed"]
    assert "Not completed:" in body["message"]
    assert post(client).json()["message"] == "Mock response: your portfolio is worth $10,000.00."
    assert model.calls == []
    assert len(db.get_chat_messages()) == 4
