"""Fixtures: the real TradingService and database, with a fake feed and fake model."""

import json

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import db
from app.api.chat import router
from app.api.errors import add_error_handlers
from app.llm import chat
from app.market import PriceCache
from app.services import TradingService


class FakeSource:
    """Market source that tracks tickers without producing prices."""

    def __init__(self, tickers):
        self.tickers = list(tickers)

    def get_tickers(self):
        return list(self.tickers)

    async def add_ticker(self, ticker):
        self.tickers.append(ticker)

    async def remove_ticker(self, ticker):
        self.tickers.remove(ticker)


class FakeModel:
    """Replaces `complete`. Set `reply` to a dict, raw text, or an exception."""

    def __init__(self):
        self.reply = {"message": "Hello"}
        self.calls = []

    async def __call__(self, messages):
        self.calls.append(messages)
        if isinstance(self.reply, Exception):
            raise self.reply
        return json.dumps(self.reply) if isinstance(self.reply, dict) else self.reply


@pytest.fixture(autouse=True)
def environment(tmp_path, monkeypatch):
    monkeypatch.setenv("FINALLY_DB_PATH", str(tmp_path / "test.db"))
    monkeypatch.delenv("LLM_MOCK", raising=False)
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    db.init_db()


@pytest.fixture
def service():
    cache = PriceCache()
    cache.update("AAPL", 100.0)
    cache.update("TSLA", 200.0)
    return TradingService(cache, FakeSource(r["ticker"] for r in db.get_watchlist()))


@pytest.fixture
def model(monkeypatch):
    fake = FakeModel()
    monkeypatch.setattr(chat, "complete", fake)
    return fake


@pytest.fixture
def client(service):
    app = FastAPI()
    app.include_router(router)
    add_error_handlers(app)
    app.state.trading_service = service
    with TestClient(app) as test_client:
        yield test_client
