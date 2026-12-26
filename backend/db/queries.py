"""Reads and writes for every table. Tickers are expected to be normalized by the caller."""

import json
import math
import sqlite3
from typing import Any

from .connection import connect, new_id, utc_now
from .schema import DEFAULT_USER_ID

# Absorb float rounding, e.g. selling 0.3 after buying 0.1 + 0.2, or spending all cash.
QUANTITY_TOLERANCE = 1e-9
CASH_TOLERANCE = 1e-6


class TradeError(ValueError):
    """A trade was rejected; the message can be shown to the user."""


class InsufficientCashError(TradeError):
    """The buy costs more than the available cash."""


class InsufficientSharesError(TradeError):
    """The sell is for more shares than are held."""


def get_cash_balance(user_id: str = DEFAULT_USER_ID) -> float:
    with connect() as conn:
        return _cash_balance(conn, user_id)


def get_watchlist(user_id: str = DEFAULT_USER_ID) -> list[dict[str, Any]]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT * FROM watchlist WHERE user_id = ? ORDER BY added_at, rowid", (user_id,)
        ).fetchall()
    return [dict(row) for row in rows]


def add_watchlist_ticker(ticker: str, user_id: str = DEFAULT_USER_ID) -> bool:
    """Return False if the ticker was already watched."""
    with connect(write=True) as conn:
        cursor = conn.execute(
            """
            INSERT INTO watchlist (id, user_id, ticker, added_at) VALUES (?, ?, ?, ?)
            ON CONFLICT (user_id, ticker) DO NOTHING
            """,
            (new_id(), user_id, ticker, utc_now()),
        )
        return cursor.rowcount > 0


def remove_watchlist_ticker(ticker: str, user_id: str = DEFAULT_USER_ID) -> bool:
    """Return False if the ticker was not watched."""
    with connect(write=True) as conn:
        cursor = conn.execute(
            "DELETE FROM watchlist WHERE user_id = ? AND ticker = ?", (user_id, ticker)
        )
        return cursor.rowcount > 0


def get_positions(user_id: str = DEFAULT_USER_ID) -> list[dict[str, Any]]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT * FROM positions WHERE user_id = ? ORDER BY ticker", (user_id,)
        ).fetchall()
    return [dict(row) for row in rows]


def get_position(ticker: str, user_id: str = DEFAULT_USER_ID) -> dict[str, Any] | None:
    with connect() as conn:
        return _position(conn, ticker, user_id)


def execute_trade(
    ticker: str, side: str, quantity: float, price: float, user_id: str = DEFAULT_USER_ID
) -> dict[str, Any]:
    """Check and apply a trade atomically, returning its `trades` row.

    Raises TradeError (or a subclass) and writes nothing if the trade is not allowed.
    """
    if side not in ("buy", "sell"):
        raise TradeError("Side must be 'buy' or 'sell'.")
    if not (math.isfinite(quantity) and quantity > 0):
        raise TradeError("Quantity must be a positive number.")
    if not (math.isfinite(price) and price > 0):
        raise TradeError("Price must be a positive number.")

    trade = {
        "id": new_id(),
        "user_id": user_id,
        "ticker": ticker,
        "side": side,
        "quantity": float(quantity),
        "price": float(price),
    }
    apply = _apply_buy if side == "buy" else _apply_sell
    with connect(write=True) as conn:
        # Stamped once the write lock is held, so timestamps follow execution order.
        trade["executed_at"] = utc_now()
        apply(conn, trade)
        _insert(conn, "trades", trade)
    return trade


def get_trades(limit: int = 100, user_id: str = DEFAULT_USER_ID) -> list[dict[str, Any]]:
    """The most recent trades, newest first."""
    return _latest("trades", "executed_at", limit, user_id)


def add_snapshot(total_value: float, user_id: str = DEFAULT_USER_ID) -> dict[str, Any]:
    with connect(write=True) as conn:
        snapshot = {
            "id": new_id(),
            "user_id": user_id,
            "total_value": float(total_value),
            "recorded_at": utc_now(),
        }
        _insert(conn, "portfolio_snapshots", snapshot)
    return snapshot


def get_snapshots(limit: int = 2000, user_id: str = DEFAULT_USER_ID) -> list[dict[str, Any]]:
    """The most recent snapshots, oldest first."""
    return _latest("portfolio_snapshots", "recorded_at", limit, user_id)[::-1]


def add_chat_message(
    role: str,
    content: str,
    actions: dict[str, Any] | None = None,
    user_id: str = DEFAULT_USER_ID,
) -> dict[str, Any]:
    encoded = None if actions is None else json.dumps(actions)
    with connect(write=True) as conn:
        message = {
            "id": new_id(),
            "user_id": user_id,
            "role": role,
            "content": content,
            "actions": encoded,
            "created_at": utc_now(),
        }
        _insert(conn, "chat_messages", message)
    return _decode_actions(message)


def get_chat_messages(limit: int = 20, user_id: str = DEFAULT_USER_ID) -> list[dict[str, Any]]:
    """The most recent messages, oldest first, with `actions` decoded."""
    rows = _latest("chat_messages", "created_at", limit, user_id)
    return [_decode_actions(row) for row in reversed(rows)]


def _cash_balance(conn: sqlite3.Connection, user_id: str) -> float:
    row = conn.execute(
        "SELECT cash_balance FROM users_profile WHERE id = ?", (user_id,)
    ).fetchone()
    if row is None:
        raise LookupError(f"Unknown user: {user_id}")
    return row["cash_balance"]


def _position(conn: sqlite3.Connection, ticker: str, user_id: str) -> dict[str, Any] | None:
    row = conn.execute(
        "SELECT * FROM positions WHERE user_id = ? AND ticker = ?", (user_id, ticker)
    ).fetchone()
    return dict(row) if row else None


def _apply_buy(conn: sqlite3.Connection, trade: dict[str, Any]) -> None:
    user_id, ticker, quantity = trade["user_id"], trade["ticker"], trade["quantity"]
    cost = quantity * trade["price"]
    cash = _cash_balance(conn, user_id)
    if cost > cash + CASH_TOLERANCE:
        raise InsufficientCashError(
            f"Insufficient cash: buying {quantity:g} {ticker} costs ${cost:,.2f}, "
            f"but only ${cash:,.2f} is available."
        )
    _set_cash(conn, user_id, max(cash - cost, 0.0))

    position = _position(conn, ticker, user_id)
    held, held_cost = 0.0, 0.0
    if position:
        held = position["quantity"]
        held_cost = held * position["avg_cost"]
    total = held + quantity
    conn.execute(
        """
        INSERT INTO positions (id, user_id, ticker, quantity, avg_cost, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, ticker) DO UPDATE SET
            quantity = excluded.quantity,
            avg_cost = excluded.avg_cost,
            updated_at = excluded.updated_at
        """,
        (new_id(), user_id, ticker, total, (held_cost + cost) / total, trade["executed_at"]),
    )


def _apply_sell(conn: sqlite3.Connection, trade: dict[str, Any]) -> None:
    user_id, ticker, quantity = trade["user_id"], trade["ticker"], trade["quantity"]
    position = _position(conn, ticker, user_id)
    held = position["quantity"] if position else 0.0
    if position is None or quantity > held + QUANTITY_TOLERANCE:
        raise InsufficientSharesError(
            f"Insufficient shares: cannot sell {quantity:g} {ticker}, only {held:g} held."
        )
    _set_cash(conn, user_id, _cash_balance(conn, user_id) + quantity * trade["price"])

    remaining = held - quantity
    if remaining <= QUANTITY_TOLERANCE:
        conn.execute("DELETE FROM positions WHERE id = ?", (position["id"],))
    else:
        conn.execute(
            "UPDATE positions SET quantity = ?, updated_at = ? WHERE id = ?",
            (remaining, trade["executed_at"], position["id"]),
        )


def _set_cash(conn: sqlite3.Connection, user_id: str, cash: float) -> None:
    conn.execute("UPDATE users_profile SET cash_balance = ? WHERE id = ?", (cash, user_id))


# `table`, `time_column` and the row keys below are always literals from this module.


def _insert(conn: sqlite3.Connection, table: str, row: dict[str, Any]) -> None:
    columns = ", ".join(row)
    placeholders = ", ".join(f":{column}" for column in row)
    conn.execute(f"INSERT INTO {table} ({columns}) VALUES ({placeholders})", row)


def _latest(table: str, time_column: str, limit: int, user_id: str) -> list[dict[str, Any]]:
    with connect() as conn:
        rows = conn.execute(
            f"SELECT * FROM {table} WHERE user_id = ? "
            f"ORDER BY {time_column} DESC, rowid DESC LIMIT ?",
            (user_id, limit),
        ).fetchall()
    return [dict(row) for row in rows]


def _decode_actions(message: dict[str, Any]) -> dict[str, Any]:
    actions = message["actions"]
    return {**message, "actions": None if actions is None else json.loads(actions)}
