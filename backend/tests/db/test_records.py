"""Watchlist, snapshots, chat history and user separation."""

import sqlite3

import pytest

import db


def test_watchlist_add_and_remove():
    assert db.add_watchlist_ticker("PYPL") is True
    assert db.add_watchlist_ticker("PYPL") is False
    rows = db.get_watchlist()
    assert set(rows[-1]) == {"id", "user_id", "ticker", "added_at"}
    assert rows[-1]["ticker"] == "PYPL"
    assert len(rows) == 11
    assert db.remove_watchlist_ticker("PYPL") is True
    assert db.remove_watchlist_ticker("PYPL") is False
    assert len(db.get_watchlist()) == 10


def test_snapshots_return_the_latest_oldest_first():
    added = [db.add_snapshot(value) for value in (1, 2, 3)]
    assert set(added[0]) == {"id", "user_id", "total_value", "recorded_at"}
    assert db.get_snapshots() == added
    assert db.get_snapshots(limit=2) == added[1:]


def test_equal_timestamps_keep_insertion_order(monkeypatch):
    monkeypatch.setattr("db.queries.utc_now", lambda: "2026-01-01T00:00:00.000000+00:00")
    for value in range(5):
        db.add_snapshot(value)
        db.add_chat_message("user", str(value))
    assert [s["total_value"] for s in db.get_snapshots(limit=3)] == [2, 3, 4]
    assert [m["content"] for m in db.get_chat_messages(limit=3)] == ["2", "3", "4"]


def test_chat_messages_round_trip():
    actions = {"trades": [{"ticker": "AAPL", "error": None}], "watchlist_changes": []}
    added = [
        db.add_chat_message("user", "Buy é 'quoted'; DROP TABLE trades"),
        db.add_chat_message("assistant", "Done", actions),
        db.add_chat_message("assistant", "Nothing to do", {}),
    ]
    assert set(added[0]) == {"id", "user_id", "role", "content", "actions", "created_at"}
    assert [m["actions"] for m in added] == [None, actions, {}]
    assert db.get_chat_messages() == added
    assert db.get_chat_messages(limit=1) == added[2:]


def test_invalid_chat_role_is_rejected():
    with pytest.raises(sqlite3.IntegrityError):
        db.add_chat_message("system", "hello")


def test_users_are_separate():
    db.init_db()
    db.init_db(user_id="other")
    db.execute_trade("AAPL", "buy", 1, 100, user_id="other")
    db.remove_watchlist_ticker("AAPL", user_id="other")
    assert db.get_cash_balance(user_id="other") == 9900
    assert db.get_cash_balance() == 10000
    assert db.get_position("AAPL") is None
    assert db.get_trades() == []
    assert len(db.get_watchlist()) == 10
    assert len(db.get_watchlist(user_id="other")) == 9


def test_unknown_user_is_an_error():
    with pytest.raises(LookupError, match="nobody"):
        db.get_cash_balance(user_id="nobody")
