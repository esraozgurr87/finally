"""Trade execution: portfolio math, validation and atomicity."""

import math
import sqlite3
from concurrent.futures import ThreadPoolExecutor

import pytest

import db


def state():
    return db.get_cash_balance(), db.get_positions(), db.get_trades()


def test_buy_creates_position_and_trade():
    trade = db.execute_trade("AAPL", "buy", 10, 190.5)
    assert set(trade) == {"id", "user_id", "ticker", "side", "quantity", "price", "executed_at"}
    assert (trade["ticker"], trade["side"], trade["quantity"], trade["price"]) == (
        "AAPL", "buy", 10, 190.5,
    )
    assert trade["executed_at"].endswith("+00:00")
    assert db.get_trades() == [trade]
    assert db.get_cash_balance() == pytest.approx(8095)
    position = db.get_position("AAPL")
    assert set(position) == {"id", "user_id", "ticker", "quantity", "avg_cost", "updated_at"}
    assert (position["quantity"], position["avg_cost"]) == (10, 190.5)


def test_buys_use_weighted_average_cost():
    db.execute_trade("AAPL", "buy", 10, 100)
    db.execute_trade("AAPL", "buy", 30, 120)
    position = db.get_position("AAPL")
    assert position["quantity"] == 40
    assert position["avg_cost"] == pytest.approx(115)
    assert len(db.get_positions()) == 1


def test_partial_sell_at_a_loss_keeps_average_cost():
    db.execute_trade("AAPL", "buy", 10, 100)
    db.execute_trade("AAPL", "sell", 4, 80)
    position = db.get_position("AAPL")
    assert (position["quantity"], position["avg_cost"]) == (6, 100)
    assert db.get_cash_balance() == pytest.approx(9320)


def test_full_sell_deletes_position_and_rebuy_starts_fresh():
    db.execute_trade("AAPL", "buy", 10, 100)
    db.execute_trade("AAPL", "sell", 10, 150)
    assert db.get_position("AAPL") is None
    assert db.get_cash_balance() == pytest.approx(10500)
    db.execute_trade("AAPL", "buy", 1, 200)
    assert db.get_position("AAPL")["avg_cost"] == 200


def test_fractional_quantities():
    db.execute_trade("AAPL", "buy", 0.25, 200)
    db.execute_trade("AAPL", "sell", 0.1, 200)
    assert db.get_position("AAPL")["quantity"] == pytest.approx(0.15)
    assert db.get_cash_balance() == pytest.approx(9970)


@pytest.mark.parametrize(
    ("buys", "sells"),
    [([0.1, 0.2], [0.3]), ([0.3], [0.1, 0.2]), ([0.1] * 10, [1.0]), ([1.0], [0.1] * 10)],
)
def test_float_residue_does_not_leave_or_block_a_full_sell(buys, sells):
    for quantity in buys:
        db.execute_trade("AAPL", "buy", quantity, 100)
    for quantity in sells:
        db.execute_trade("AAPL", "sell", quantity, 100)
    assert db.get_position("AAPL") is None
    assert db.get_cash_balance() == pytest.approx(10000)


def test_can_spend_exactly_all_cash():
    price = 190.37
    db.execute_trade("AAPL", "buy", 10000 / price, price)
    assert 0 <= db.get_cash_balance() < 1e-6


def test_insufficient_cash_writes_nothing():
    db.execute_trade("AAPL", "buy", 10, 100)
    before = state()
    with pytest.raises(db.InsufficientCashError, match="Insufficient cash"):
        db.execute_trade("AAPL", "buy", 90.01, 100)
    assert state() == before


def test_insufficient_shares_writes_nothing():
    db.execute_trade("AAPL", "buy", 10, 100)
    before = state()
    with pytest.raises(db.InsufficientSharesError, match="Insufficient shares"):
        db.execute_trade("AAPL", "sell", 10.01, 100)
    with pytest.raises(db.InsufficientSharesError):
        db.execute_trade("MSFT", "sell", 1, 100)
    assert state() == before


def test_failure_after_updates_rolls_everything_back(db_path):
    db.init_db()
    conn = sqlite3.connect(db_path)
    conn.execute(
        "CREATE TRIGGER reject BEFORE INSERT ON trades BEGIN SELECT RAISE(ABORT, 'boom'); END"
    )
    conn.close()
    with pytest.raises(sqlite3.IntegrityError, match="boom"):
        db.execute_trade("AAPL", "buy", 1, 100)
    assert state() == (10000.0, [], [])


@pytest.mark.parametrize(
    ("side", "quantity", "price"),
    [
        ("hold", 1, 100),
        ("buy", 0, 100),
        ("sell", -1, 100),
        ("buy", math.nan, 100),
        ("buy", math.inf, 100),
        ("buy", 1, 0),
        ("buy", 1, math.nan),
    ],
)
def test_invalid_input_is_rejected(side, quantity, price):
    with pytest.raises(db.TradeError):
        db.execute_trade("AAPL", side, quantity, price)
    assert state() == (10000.0, [], [])


def attempt(trade):
    try:
        db.execute_trade(*trade)
        return True
    except db.TradeError:
        return False


def test_concurrent_buys_cannot_overspend():
    with ThreadPoolExecutor(16) as pool:
        results = list(pool.map(attempt, [("AAPL", "buy", 10, 100)] * 30))
    assert results.count(True) == 10
    assert db.get_cash_balance() == 0
    assert db.get_position("AAPL")["quantity"] == 100
    assert len(db.get_trades()) == 10


def test_concurrent_sells_cannot_oversell():
    db.execute_trade("AAPL", "buy", 5, 100)
    with ThreadPoolExecutor(16) as pool:
        results = list(pool.map(attempt, [("AAPL", "sell", 1, 100)] * 20))
    assert results.count(True) == 5
    assert db.get_position("AAPL") is None
    assert db.get_cash_balance() == 10000


def test_trades_are_newest_first_and_limited():
    for quantity in (1, 2, 3):
        db.execute_trade("AAPL", "buy", quantity, 1)
    assert [t["quantity"] for t in db.get_trades()] == [3, 2, 1]
    assert [t["quantity"] for t in db.get_trades(limit=2)] == [3, 2]


def test_positions_are_ordered_by_ticker():
    for ticker in ("MSFT", "AAPL", "V"):
        db.execute_trade(ticker, "buy", 1, 100)
    assert [p["ticker"] for p in db.get_positions()] == ["AAPL", "MSFT", "V"]
