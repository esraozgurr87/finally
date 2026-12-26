"""Fixtures for the service tests."""

import pytest

import db
from app.market import MarketDataSource, PriceCache
from app.services import TradingService


class FakeSource(MarketDataSource):
    """Tracks tickers and gives each a fixed price of 100."""

    def __init__(self, cache: PriceCache) -> None:
        self.cache = cache
        self.tickers: list[str] = []

    async def start(self, tickers: list[str]) -> None:
        for ticker in tickers:
            await self.add_ticker(ticker)

    async def stop(self) -> None:
        pass

    async def add_ticker(self, ticker: str) -> None:
        assert ticker not in self.tickers
        self.tickers.append(ticker)
        self.cache.update(ticker, 100.0)

    async def remove_ticker(self, ticker: str) -> None:
        self.tickers.remove(ticker)
        self.cache.remove(ticker)

    def get_tickers(self) -> list[str]:
        return list(self.tickers)


@pytest.fixture
def cache() -> PriceCache:
    return PriceCache()


@pytest.fixture
def source(cache) -> FakeSource:
    return FakeSource(cache)


@pytest.fixture
async def service(tmp_path, monkeypatch, cache, source) -> TradingService:
    monkeypatch.setenv("FINALLY_DB_PATH", str(tmp_path / "test.db"))
    db.init_db()
    service = TradingService(cache, source)
    await source.start(service.tracked_tickers())
    return service
