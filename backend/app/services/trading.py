"""Portfolio, trade and watchlist operations."""

from __future__ import annotations

import asyncio
import logging
import math
import re
import threading

import db
from app.market import MarketDataSource, PriceCache
from app.market.interface import normalize_ticker

logger = logging.getLogger(__name__)

TICKER_PATTERN = re.compile(r"[A-Z][A-Z0-9.\-]{0,9}")
PRICE_FIELDS = (
    "price",
    "previous_price",
    "change",
    "change_percent",
    "direction",
    "previous_close",
    "day_change",
    "day_change_percent",
)
TRADE_FIELDS = ("id", "ticker", "side", "quantity", "price", "executed_at")


class ServiceError(ValueError):
    """An invalid request, with a message suitable for the user."""


def _parse_ticker(ticker: str) -> str:
    symbol = normalize_ticker(ticker)
    if not TICKER_PATTERN.fullmatch(symbol):
        raise ServiceError(f"Invalid ticker symbol: {symbol[:20]!r}.")
    return symbol


def _percent(part: float, whole: float) -> float:
    return round(part / whole * 100, 4) if whole else 0.0


class TradingService:
    """Combines the database with live prices.

    `_change_lock` serializes trades and watchlist changes, so the decision to
    start or stop a price feed always matches what was just stored.
    `_db_lock` keeps a trade from landing between the separate reads of cash and
    positions, which would give (and record) a wrong total value.
    """

    def __init__(self, price_cache: PriceCache, market_source: MarketDataSource) -> None:
        self._cache = price_cache
        self._source = market_source
        self._change_lock = asyncio.Lock()
        self._db_lock = threading.Lock()

    # --- Portfolio ---

    def get_portfolio(self) -> dict:
        """Cash, positions and totals, valued at the latest prices."""
        with self._db_lock:
            cash = db.get_cash_balance()
            rows = db.get_positions()
        prices = self._cache.get_all()

        positions = []
        positions_value = total_cost = 0.0
        for row in rows:
            ticker, quantity, avg_cost = row["ticker"], row["quantity"], row["avg_cost"]
            price = prices[ticker].price if ticker in prices else avg_cost
            value, cost = quantity * price, quantity * avg_cost
            positions_value += value
            total_cost += cost
            positions.append(
                {
                    "ticker": ticker,
                    "quantity": quantity,
                    "avg_cost": avg_cost,
                    "current_price": price,
                    "market_value": value,
                    "unrealized_pnl": round(value - cost, 2),
                    "unrealized_pnl_percent": _percent(value - cost, cost),
                }
            )
        for position in positions:
            value = position["market_value"]
            position["weight"] = round(value / positions_value, 6) if positions_value else 0.0
            position["market_value"] = round(value, 2)

        pnl = positions_value - total_cost
        return {
            "cash_balance": round(cash, 2),
            "positions_value": round(positions_value, 2),
            "total_value": round(cash + positions_value, 2),
            "unrealized_pnl": round(pnl, 2),
            "unrealized_pnl_percent": _percent(pnl, total_cost),
            "positions": positions,
        }

    def record_snapshot(self) -> dict:
        """Store the current total portfolio value."""
        return db.add_snapshot(self.get_portfolio()["total_value"])

    async def execute_trade(self, ticker: str, side: str, quantity: float) -> dict:
        """Fill a market order at the latest price and return the trade.

        Raises ServiceError or db.TradeError.
        """
        ticker = _parse_ticker(ticker)
        side = side.strip().lower()
        if side not in ("buy", "sell"):
            raise ServiceError("Side must be 'buy' or 'sell'.")
        if not math.isfinite(quantity) or quantity <= 0:
            raise ServiceError("Quantity must be a positive number.")

        async with self._change_lock:
            price = self._cache.get_price(ticker)
            if not price:
                raise ServiceError(self._no_price_message(ticker, side))
            trade = await asyncio.to_thread(self._store_trade, ticker, side, quantity, price)
            # The trade is final from here on, so later failures must not report it as failed
            try:
                await self._sync_feed(ticker)
                await asyncio.to_thread(self.record_snapshot)
            except Exception:
                logger.exception("Follow-up to trade %s failed", trade["id"])
        return {field: trade[field] for field in TRADE_FIELDS}

    def _store_trade(self, ticker: str, side: str, quantity: float, price: float) -> dict:
        with self._db_lock:
            return db.execute_trade(ticker, side, quantity, price)

    def _no_price_message(self, ticker: str, side: str) -> str:
        if ticker in self._source.get_tickers():
            return f"No price is available for {ticker} yet. Try again shortly."
        if side == "sell":
            return f"You do not own any shares of {ticker}."
        return f"{ticker} is not tracked. Add it to the watchlist first."

    # --- Watchlist ---

    def get_watchlist(self) -> list[dict]:
        """Watched tickers with their latest prices (None where unknown)."""
        prices = self._cache.get_all()
        watchlist = []
        for row in db.get_watchlist():
            update = prices.get(row["ticker"])
            price = update.to_dict() if update else {}
            watchlist.append(
                {"ticker": row["ticker"], "added_at": row["added_at"]}
                | {field: price.get(field) for field in PRICE_FIELDS}
            )
        return watchlist

    async def add_ticker(self, ticker: str) -> dict:
        """Watch a ticker and start its price feed."""
        ticker = _parse_ticker(ticker)
        async with self._change_lock:
            added = await asyncio.to_thread(db.add_watchlist_ticker, ticker)
            await self._sync_feed(ticker)
        return {"ticker": ticker, "added": added}

    async def remove_ticker(self, ticker: str) -> dict:
        """Stop watching a ticker. Its feed continues while shares are held."""
        ticker = _parse_ticker(ticker)
        async with self._change_lock:
            removed = await asyncio.to_thread(db.remove_watchlist_ticker, ticker)
            await self._sync_feed(ticker)
        return {"ticker": ticker, "removed": removed}

    # --- Feeds ---

    def tracked_tickers(self) -> list[str]:
        """Tickers that need a price feed: everything watched or held."""
        rows = db.get_watchlist() + db.get_positions()
        return list(dict.fromkeys(row["ticker"] for row in rows))

    async def _sync_feed(self, ticker: str) -> None:
        """Start or stop one feed to match the database. Call with _change_lock held."""
        needed = ticker in await asyncio.to_thread(self.tracked_tickers)
        tracked = ticker in self._source.get_tickers()
        if needed and not tracked:
            await self._source.add_ticker(ticker)
        elif tracked and not needed:
            await self._source.remove_ticker(ticker)
