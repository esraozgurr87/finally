"""Tests for the portfolio, watchlist and health endpoints."""

import pytest
from fastapi.testclient import TestClient


def _trade(client, **body):
    return client.post("/api/portfolio/trade", json=body)


def test_health(client):
    response = client.get("/api/health")
    assert (response.status_code, response.json()) == (200, {"status": "ok"})


class TestPortfolio:
    def test_buy_then_sell(self, client):
        response = _trade(client, ticker="aapl", quantity=5, side="buy")
        assert response.status_code == 200
        body = response.json()
        trade, portfolio = body["trade"], body["portfolio"]
        assert set(trade) == {"id", "ticker", "side", "quantity", "price", "executed_at"}
        assert portfolio["cash_balance"] == pytest.approx(10000 - 5 * trade["price"])
        assert portfolio["positions"][0]["ticker"] == "AAPL"
        assert set(client.get("/api/portfolio").json()) == set(portfolio)

        response = _trade(client, ticker="AAPL", quantity=5, side="sell")
        assert response.json()["portfolio"]["positions"] == []

    @pytest.mark.parametrize(
        ("body", "detail"),
        [
            ({"ticker": "AAPL", "quantity": 1e6, "side": "buy"}, "Insufficient cash"),
            ({"ticker": "AAPL", "quantity": 1, "side": "sell"}, "Insufficient shares"),
            ({"ticker": "AAPL", "quantity": 0, "side": "buy"}, "Quantity"),
            ({"ticker": "AAPL", "quantity": 1, "side": "short"}, "Side"),
            ({"ticker": "PYPL", "quantity": 1, "side": "buy"}, "watchlist"),
            ({"ticker": "$$$", "quantity": 1, "side": "buy"}, "Invalid ticker"),
        ],
    )
    def test_business_errors(self, client, body, detail):
        response = _trade(client, **body)
        assert response.status_code == 400
        assert detail in response.json()["detail"]

    @pytest.mark.parametrize("quantity", ["10", True, None, [1]])
    def test_malformed_quantity(self, client, quantity):
        response = _trade(client, ticker="AAPL", quantity=quantity, side="buy")
        assert response.status_code == 422
        assert response.json()["detail"].startswith("quantity: ")

    def test_nan_quantity(self, client):
        content = '{"ticker": "AAPL", "quantity": NaN, "side": "buy"}'
        response = client.post(
            "/api/portfolio/trade", content=content, headers={"Content-Type": "application/json"}
        )
        assert response.status_code == 400

    def test_missing_fields_and_broken_json(self, client):
        assert _trade(client, ticker="AAPL").json() == {
            "detail": "quantity: Field required; side: Field required"
        }
        response = client.post(
            "/api/portfolio/trade", content="{", headers={"Content-Type": "application/json"}
        )
        assert response.status_code == 422
        assert response.json()["detail"].startswith("JSON decode error")

    def test_history(self, client):
        _trade(client, ticker="AAPL", quantity=1, side="buy")
        history = client.get("/api/portfolio/history").json()
        assert history
        assert set(history[0]) == {"total_value", "recorded_at"}
        times = [row["recorded_at"] for row in history]
        assert times == sorted(times)


class TestWatchlist:
    def test_defaults_have_prices(self, client):
        rows = client.get("/api/watchlist").json()
        assert len(rows) == 10
        assert set(rows[0]) == {
            "ticker",
            "added_at",
            "price",
            "previous_price",
            "change",
            "change_percent",
            "direction",
            "previous_close",
            "day_change",
            "day_change_percent",
        }
        assert all(row["price"] > 0 for row in rows)

    def test_add_and_remove(self, client):
        response = client.post("/api/watchlist", json={"ticker": " pypl "})
        assert (response.status_code, response.json()) == (201, {"ticker": "PYPL", "added": True})
        response = client.post("/api/watchlist", json={"ticker": "PYPL"})
        assert (response.status_code, response.json()) == (200, {"ticker": "PYPL", "added": False})
        response = client.delete("/api/watchlist/pypl")
        assert (response.status_code, response.json()) == (200, {"ticker": "PYPL", "removed": True})
        response = client.delete("/api/watchlist/PYPL")
        assert response.status_code == 404
        assert response.json() == {"detail": "PYPL is not on the watchlist."}

    def test_invalid(self, client):
        assert client.post("/api/watchlist", json={"ticker": "a b"}).status_code == 400
        assert client.post("/api/watchlist", json={}).status_code == 422


def test_chat_is_wired_in(client):
    response = client.post("/api/chat", json={"message": "buy 2 AAPL"})
    assert response.status_code == 200
    assert response.json()["trades"][0]["status"] == "executed"
    assert client.get("/api/portfolio").json()["positions"][0]["quantity"] == 2


def test_unexpected_error_is_json(app, monkeypatch):
    with TestClient(app, raise_server_exceptions=False) as client:
        monkeypatch.delattr(app.state.trading_service.__class__, "get_portfolio")
        response = client.get("/api/portfolio")
    assert response.status_code == 500
    assert response.json() == {"detail": "Internal server error"}
