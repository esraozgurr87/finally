"""SQLite persistence for FinAlly."""

from .connection import init_db
from .queries import (
    InsufficientCashError,
    InsufficientSharesError,
    TradeError,
    add_chat_message,
    add_snapshot,
    add_watchlist_ticker,
    execute_trade,
    get_cash_balance,
    get_chat_messages,
    get_position,
    get_positions,
    get_snapshots,
    get_trades,
    get_watchlist,
    remove_watchlist_ticker,
)

__all__ = [
    "InsufficientCashError",
    "InsufficientSharesError",
    "TradeError",
    "add_chat_message",
    "add_snapshot",
    "add_watchlist_ticker",
    "execute_trade",
    "get_cash_balance",
    "get_chat_messages",
    "get_position",
    "get_positions",
    "get_snapshots",
    "get_trades",
    "get_watchlist",
    "init_db",
    "remove_watchlist_ticker",
]
