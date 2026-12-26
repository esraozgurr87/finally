"""Tests for TradingService."""

import asyncio
import math

import pytest

import db
from app.services import ServiceError


class TestTrades:
    async def test_buy(self, service):
        trade = await service.execute_trade(" aapl ", "BUY", 2.5)
        assert set(trade) == {"id", "ticker", "side", "quantity", "price", "executed_at"}
        assert (trade["ticker"], trade["side"], trade["quantity"], trade["price"]) == (
            "AAPL",
            "buy",
            2.5,
            100.0,
        )
        assert db.get_cash_balance() == 9750.0
        assert db.get_position("AAPL")["quantity"] == 2.5

    async def test_sell_at_a_loss(self, service, cache):
        await service.execute_trade("AAPL", "buy", 10)
        cache.update("AAPL", 90.0)
        await service.execute_trade("AAPL", "sell", 10)
        assert service.get_portfolio()["total_value"] == 9900.0
        assert db.get_positions() == []

    async def test_snapshot_follows_each_trade(self, service, cache):
        await service.execute_trade("AAPL", "buy", 10)
        cache.update("AAPL", 110.0)
        await service.execute_trade("AAPL", "sell", 5)
        assert [s["total_value"] for s in db.get_snapshots()] == [10000.0, 10100.0]

    async def test_snapshot_failure_does_not_fail_the_trade(self, service, monkeypatch):
        def fail(total_value):
            raise RuntimeError("disk full")

        monkeypatch.setattr(db, "add_snapshot", fail)
        await service.execute_trade("AAPL", "buy", 1)
        assert db.get_position("AAPL")["quantity"] == 1

    @pytest.mark.parametrize("quantity", [0, -1, math.nan, math.inf, -math.inf])
    async def test_invalid_quantity(self, service, quantity):
        with pytest.raises(ServiceError, match="Quantity"):
            await service.execute_trade("AAPL", "buy", quantity)

    async def test_invalid_side(self, service):
        with pytest.raises(ServiceError, match="Side"):
            await service.execute_trade("AAPL", "hold", 1)

    @pytest.mark.parametrize("ticker", ["", "1ABC", "TOOLONGNAME", "A B", "AAPL\nX", "../X"])
    async def test_invalid_ticker(self, service, ticker):
        with pytest.raises(ServiceError, match="Invalid ticker"):
            await service.execute_trade(ticker, "buy", 1)

    async def test_untracked_ticker(self, service):
        with pytest.raises(ServiceError, match="Add it to the watchlist first"):
            await service.execute_trade("PYPL", "buy", 1)
        with pytest.raises(ServiceError, match="do not own"):
            await service.execute_trade("PYPL", "sell", 1)

    async def test_tracked_without_price(self, service, cache):
        cache.remove("AAPL")
        with pytest.raises(ServiceError, match="No price is available"):
            await service.execute_trade("AAPL", "buy", 1)

    async def test_rejected_trades_change_nothing(self, service):
        with pytest.raises(db.InsufficientCashError):
            await service.execute_trade("AAPL", "buy", 101)
        with pytest.raises(db.InsufficientSharesError):
            await service.execute_trade("AAPL", "sell", 1)
        assert db.get_cash_balance() == 10000.0
        assert db.get_snapshots() == []


class TestPortfolio:
    async def test_empty(self, service):
        assert service.get_portfolio() == {
            "cash_balance": 10000.0,
            "positions_value": 0.0,
            "total_value": 10000.0,
            "unrealized_pnl": 0.0,
            "unrealized_pnl_percent": 0.0,
            "positions": [],
        }

    async def test_valuation(self, service, cache):
        await service.execute_trade("AAPL", "buy", 10)
        await service.execute_trade("MSFT", "buy", 10)
        cache.update("AAPL", 150.0)
        cache.update("MSFT", 50.0)
        portfolio = service.get_portfolio()
        aapl, msft = portfolio["positions"]
        assert aapl == {
            "ticker": "AAPL",
            "quantity": 10.0,
            "avg_cost": 100.0,
            "current_price": 150.0,
            "market_value": 1500.0,
            "unrealized_pnl": 500.0,
            "unrealized_pnl_percent": 50.0,
            "weight": 0.75,
        }
        assert (msft["unrealized_pnl"], msft["weight"]) == (-500.0, 0.25)
        assert portfolio["unrealized_pnl"] == 0.0
        assert portfolio["total_value"] == 10000.0

    async def test_missing_price_uses_avg_cost(self, service, cache):
        await service.execute_trade("AAPL", "buy", 10)
        cache.remove("AAPL")
        portfolio = service.get_portfolio()
        assert portfolio["positions"][0]["current_price"] == 100.0
        assert portfolio["total_value"] == 10000.0

    async def test_total_is_consistent_during_trades(self, service):
        """Prices are constant, so any other total would be a half-applied trade."""
        done = asyncio.Event()
        totals = set()

        async def read():
            while not done.is_set():
                totals.add((await asyncio.to_thread(service.get_portfolio))["total_value"])

        readers = [asyncio.create_task(read()) for _ in range(3)]
        for side in ["buy", "sell"] * 15:
            await service.execute_trade("AAPL", side, 50)
        done.set()
        await asyncio.gather(*readers)
        assert totals == {10000.0}


class TestWatchlist:
    async def test_add_and_remove(self, service, source, cache):
        assert await service.add_ticker("pypl") == {"ticker": "PYPL", "added": True}
        assert await service.add_ticker("PYPL") == {"ticker": "PYPL", "added": False}
        assert service.get_watchlist()[-1]["price"] == 100.0
        assert await service.remove_ticker("pypl") == {"ticker": "PYPL", "removed": True}
        assert await service.remove_ticker("PYPL") == {"ticker": "PYPL", "removed": False}
        assert "PYPL" not in source.get_tickers()
        assert "PYPL" not in cache

    async def test_unknown_price_is_null(self, service, cache):
        cache.remove("AAPL")
        row = service.get_watchlist()[0]
        assert row["ticker"] == "AAPL"
        assert {v for k, v in row.items() if k not in ("ticker", "added_at")} == {None}

    async def test_invalid_ticker(self, service):
        with pytest.raises(ServiceError):
            await service.add_ticker("not a ticker")

    async def test_held_ticker_keeps_its_feed_until_sold(self, service, source):
        await service.execute_trade("AAPL", "buy", 2)
        await service.remove_ticker("AAPL")
        assert "AAPL" in source.get_tickers()
        assert "AAPL" in service.tracked_tickers()
        await service.execute_trade("AAPL", "sell", 1)
        assert "AAPL" in source.get_tickers()
        await service.execute_trade("AAPL", "sell", 1)
        assert "AAPL" not in source.get_tickers()


class TestConcurrency:
    async def test_feeds_match_the_database(self, service, source):
        """Racing adds, removes and trades on one ticker never strand or drop its feed."""
        for _ in range(10):
            await asyncio.gather(
                service.remove_ticker("AAPL"),
                service.execute_trade("AAPL", "buy", 1),
                service.add_ticker("AAPL"),
                service.remove_ticker("AAPL"),
                service.execute_trade("AAPL", "sell", 1),
                return_exceptions=True,
            )
            assert sorted(source.get_tickers()) == sorted(service.tracked_tickers())
            await service.add_ticker("AAPL")

    async def test_cannot_overspend(self, service):
        results = await asyncio.gather(
            *(service.execute_trade("AAPL", "buy", 30) for _ in range(5)), return_exceptions=True
        )
        assert sum(isinstance(r, db.InsufficientCashError) for r in results) == 2
        assert db.get_cash_balance() == 1000.0
