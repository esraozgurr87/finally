"""Initialization, seeding and path handling."""

import sqlite3
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import db
from db.connection import get_db_path
from db.schema import DEFAULT_WATCHLIST


def tickers():
    return [row["ticker"] for row in db.get_watchlist()]


def test_new_database_is_seeded():
    db.init_db()
    assert db.get_cash_balance() == 10000.0
    assert tickers() == list(DEFAULT_WATCHLIST)
    assert db.get_positions() == []
    assert db.get_trades() == []
    assert db.get_snapshots() == []
    assert db.get_chat_messages() == []


def test_first_use_initializes_without_init_db():
    assert db.get_cash_balance() == 10000.0
    assert len(tickers()) == 10


def test_empty_file_is_initialized(db_path):
    db_path.touch()
    db.init_db()
    assert len(tickers()) == 10


def test_init_is_idempotent_and_keeps_data():
    db.init_db()
    db.execute_trade("AAPL", "buy", 10, 100)
    db.remove_watchlist_ticker("NFLX")
    db.init_db()
    assert db.get_cash_balance() == 9000.0
    assert db.get_position("AAPL")["quantity"] == 10
    assert "NFLX" not in tickers()


def test_emptied_watchlist_survives_restart():
    db.init_db()
    for ticker in tickers():
        db.remove_watchlist_ticker(ticker)
    db.init_db()
    assert tickers() == []


def test_missing_table_is_recreated_without_reseeding(db_path):
    db.init_db()
    db.execute_trade("AAPL", "buy", 10, 100)
    conn = sqlite3.connect(db_path)
    conn.execute("DROP TABLE watchlist")
    conn.close()
    db.init_db()
    assert tickers() == []
    assert db.get_cash_balance() == 9000.0


def test_concurrent_first_use_seeds_once():
    with ThreadPoolExecutor(16) as pool:
        balances = list(pool.map(lambda _: db.get_cash_balance(), range(32)))
    assert balances == [10000.0] * 32
    assert len(tickers()) == 10


def test_parent_directories_are_created(tmp_path, monkeypatch):
    path = tmp_path / "a" / "b" / "finally.db"
    monkeypatch.setenv("FINALLY_DB_PATH", str(path))
    db.init_db()
    assert path.is_file()


def test_path_is_read_on_every_call(tmp_path, monkeypatch):
    db.execute_trade("AAPL", "buy", 1, 100)
    monkeypatch.setenv("FINALLY_DB_PATH", str(tmp_path / "other.db"))
    assert db.get_cash_balance() == 10000.0


def test_default_path(monkeypatch):
    root = Path(__file__).resolve().parents[3]
    monkeypatch.delenv("FINALLY_DB_PATH")
    assert get_db_path() == root / "db" / "finally.db"
    monkeypatch.setenv("FINALLY_DB_PATH", "")
    assert get_db_path() == root / "db" / "finally.db"


def test_database_uses_wal(db_path):
    db.init_db()
    conn = sqlite3.connect(db_path)
    assert conn.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
    conn.close()
