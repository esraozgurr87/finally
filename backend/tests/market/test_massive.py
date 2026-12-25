"""Tests for MassiveDataSource (mocked)."""

import asyncio
import json
from unittest.mock import MagicMock, patch

import pytest
from massive import RESTClient
from massive.rest.models import TickerSnapshot

from app.market.cache import PriceCache
from app.market.massive_client import MassiveDataSource, _extract_price


def _make_snapshot(ticker: str, price: float, timestamp_ns: int) -> TickerSnapshot:
    """Build a real SDK snapshot from the API's wire format.

    Real models rather than mocks: a MagicMock accepts any attribute name, so it
    cannot catch the client reading a field the SDK does not have.
    """
    return TickerSnapshot.from_dict(
        {"ticker": ticker, "lastTrade": {"p": price, "t": timestamp_ns}}
    )


@pytest.mark.asyncio
class TestMassiveDataSource:
    """Unit tests for MassiveDataSource with mocked API."""

    async def test_poll_updates_cache(self):
        """Test that polling updates the cache."""
        cache = PriceCache()
        source = MassiveDataSource(
            api_key="test-key",
            price_cache=cache,
            poll_interval=60.0,  # Long interval so the loop doesn't auto-poll
        )
        source._tickers = ["AAPL", "GOOGL"]
        source._client = MagicMock()  # Satisfy the _poll_once guard

        mock_snapshots = [
            _make_snapshot("AAPL", 190.50, 1707580800000000000),
            _make_snapshot("GOOGL", 175.25, 1707580800000000000),
        ]

        with patch.object(source, "_fetch_snapshots", return_value=mock_snapshots):
            await source._poll_once()

        assert cache.get_price("AAPL") == 190.50
        assert cache.get_price("GOOGL") == 175.25

    async def test_malformed_snapshot_skipped(self):
        """Test that malformed snapshots are skipped gracefully."""
        cache = PriceCache()
        source = MassiveDataSource(
            api_key="test-key",
            price_cache=cache,
            poll_interval=60.0,
        )
        source._tickers = ["AAPL", "BAD"]
        source._client = MagicMock()  # Satisfy the _poll_once guard

        good_snap = _make_snapshot("AAPL", 190.50, 1707580800000000000)
        bad_snap = TickerSnapshot.from_dict({"ticker": "BAD", "lastTrade": {"p": "oops"}})

        with patch.object(source, "_fetch_snapshots", return_value=[good_snap, bad_snap]):
            await source._poll_once()

        # Good ticker processed, bad one skipped
        assert cache.get_price("AAPL") == 190.50
        assert cache.get_price("BAD") is None

    async def test_api_error_does_not_crash(self):
        """Test that API errors don't crash the poller."""
        cache = PriceCache()
        source = MassiveDataSource(
            api_key="test-key",
            price_cache=cache,
            poll_interval=60.0,
        )
        source._tickers = ["AAPL"]
        source._client = MagicMock()  # Satisfy the _poll_once guard

        with patch.object(source, "_fetch_snapshots", side_effect=Exception("network error")):
            await source._poll_once()  # Should not raise

        assert cache.get_price("AAPL") is None  # No update happened

    async def test_timestamp_conversion(self):
        """Test that timestamps are converted from nanoseconds to seconds."""
        cache = PriceCache()
        source = MassiveDataSource(
            api_key="test-key",
            price_cache=cache,
            poll_interval=60.0,
        )
        source._tickers = ["AAPL"]
        source._client = MagicMock()  # Satisfy the _poll_once guard

        mock_snapshots = [_make_snapshot("AAPL", 190.50, 1707580800000000000)]

        with patch.object(source, "_fetch_snapshots", return_value=mock_snapshots):
            await source._poll_once()

        update = cache.get("AAPL")
        assert update is not None
        assert update.timestamp == 1707580800.0  # Converted to seconds

    async def test_add_ticker(self):
        """Test adding a ticker."""
        cache = PriceCache()
        source = MassiveDataSource(api_key="test-key", price_cache=cache)

        await source.add_ticker("AAPL")
        assert "AAPL" in source.get_tickers()

    async def test_add_ticker_uppercase_normalization(self):
        """Test that tickers are normalized to uppercase."""
        cache = PriceCache()
        source = MassiveDataSource(api_key="test-key", price_cache=cache)

        await source.add_ticker("aapl")
        assert "AAPL" in source.get_tickers()

    async def test_add_ticker_strips_whitespace(self):
        """Test that ticker whitespace is stripped."""
        cache = PriceCache()
        source = MassiveDataSource(api_key="test-key", price_cache=cache)

        await source.add_ticker("  AAPL  ")
        assert "AAPL" in source.get_tickers()

    async def test_remove_ticker(self):
        """Test removing a ticker."""
        cache = PriceCache()
        source = MassiveDataSource(api_key="test-key", price_cache=cache)
        source._tickers = ["AAPL", "GOOGL"]
        cache.update("AAPL", 190.00)

        await source.remove_ticker("AAPL")
        assert "AAPL" not in source.get_tickers()
        assert cache.get("AAPL") is None

    async def test_get_tickers(self):
        """Test getting the list of active tickers."""
        cache = PriceCache()
        source = MassiveDataSource(api_key="test-key", price_cache=cache)
        source._tickers = ["AAPL", "GOOGL"]

        tickers = source.get_tickers()
        assert tickers == ["AAPL", "GOOGL"]

    async def test_empty_tickers_skips_poll(self):
        """Test that polling is skipped when there are no tickers."""
        cache = PriceCache()
        source = MassiveDataSource(api_key="test-key", price_cache=cache)
        source._tickers = []

        # Should not call _fetch_snapshots
        with patch.object(source, "_fetch_snapshots") as mock_fetch:
            await source._poll_once()
            mock_fetch.assert_not_called()

    async def test_stop_is_idempotent(self):
        """Test that stop() can be called multiple times."""
        cache = PriceCache()
        source = MassiveDataSource(api_key="test-key", price_cache=cache)

        await source.stop()
        await source.stop()  # Should not raise

    async def test_stop_cancels_task(self):
        """Test that stop() cancels the polling task."""
        cache = PriceCache()
        source = MassiveDataSource(api_key="test-key", price_cache=cache, poll_interval=10.0)

        # Mock the client and start
        with patch("app.market.massive_client.RESTClient"):
            with patch.object(source, "_fetch_snapshots", return_value=[]):
                await source.start(["AAPL"])

        # Verify task is running
        assert source._task is not None
        assert not source._task.done()

        # Stop and verify task is cancelled
        await source.stop()
        assert source._task is None

    async def test_start_immediate_poll(self):
        """Test that start() does an immediate poll before starting the loop."""
        cache = PriceCache()
        source = MassiveDataSource(api_key="test-key", price_cache=cache, poll_interval=60.0)

        mock_snapshots = [_make_snapshot("AAPL", 190.50, 1707580800000000000)]

        with patch("app.market.massive_client.RESTClient"):
            with patch.object(source, "_fetch_snapshots", return_value=mock_snapshots):
                await source.start(["AAPL"])

        # Cache should have data immediately from the first poll
        assert cache.get_price("AAPL") == 190.50

        await source.stop()

    async def test_start_normalizes_and_dedupes_tickers(self):
        """Test that start() applies the same normalization as add_ticker()."""
        source = MassiveDataSource(api_key="test-key", price_cache=PriceCache())

        with patch.object(source, "_fetch_snapshots", return_value=[]):
            await source.start([" aapl ", "AAPL", "", "googl"])

        assert source.get_tickers() == ["AAPL", "GOOGL"]
        await source.stop()

    async def test_ticker_removed_during_poll_is_not_resurrected(self):
        """Test that an in-flight response cannot re-add a removed ticker."""
        cache = PriceCache()
        source = MassiveDataSource(api_key="test-key", price_cache=cache)
        source._tickers = ["GOOGL"]  # AAPL was removed after the request went out
        source._client = MagicMock()

        snapshots = [
            _make_snapshot("AAPL", 190.50, 1707580800000000000),
            _make_snapshot("GOOGL", 175.25, 1707580800000000000),
        ]
        with patch.object(source, "_fetch_snapshots", return_value=snapshots):
            await source._poll_once()

        assert set(cache.get_all()) == {"GOOGL"}

    async def test_poll_loop_recovers_after_error(self):
        """Test that the background loop keeps polling after a failed request."""
        cache = PriceCache()
        source = MassiveDataSource(api_key="test-key", price_cache=cache, poll_interval=0.01)
        good = [_make_snapshot("AAPL", 190.50, 1707580800000000000)]
        responses = iter([Exception("429"), Exception("timeout")])

        def fetch():
            error = next(responses, None)
            if error:
                raise error
            return good

        with patch.object(source, "_fetch_snapshots", side_effect=fetch):
            await source.start(["AAPL"])
            assert cache.get("AAPL") is None  # First poll failed
            async with asyncio.timeout(5):
                while "AAPL" not in cache:
                    await asyncio.sleep(0.01)
            await source.stop()

        assert cache.get_price("AAPL") == 190.50

    async def test_end_to_end_through_real_sdk(self):
        """Test the request sent and response parsed by the real RESTClient."""
        cache = PriceCache()
        source = MassiveDataSource(api_key="test-key", price_cache=cache)
        source._tickers = ["AAPL", "GOOGL"]
        source._client = RESTClient(api_key="test-key")

        body = {
            "status": "OK",
            "tickers": [
                {
                    "ticker": "AAPL",
                    "day": {"c": 190.4},
                    "prevDay": {"c": 188.0},
                    "lastTrade": {"p": 190.5, "s": 10, "t": 1707580800000000000, "x": 4},
                    "updated": 1707580800000000000,
                }
            ],
        }
        response = MagicMock(status=200, data=json.dumps(body).encode())
        with patch.object(source._client.client, "request", return_value=response) as request:
            await source._poll_once()

        method, url = request.call_args.args
        assert method == "GET"
        assert url.endswith("/v2/snapshot/locale/us/markets/stocks/tickers")
        assert request.call_args.kwargs["fields"]["tickers"] == "AAPL,GOOGL"

        update = cache.get("AAPL")
        assert update is not None
        assert update.price == 190.5
        assert update.timestamp == 1707580800.0
        assert update.previous_close == 188.0
        assert update.day_change == 2.5

    async def test_http_error_does_not_crash(self):
        """Test that a rejected request (e.g. plan not entitled) is survivable."""
        cache = PriceCache()
        source = MassiveDataSource(api_key="test-key", price_cache=cache)
        source._tickers = ["AAPL"]
        source._client = RESTClient(api_key="test-key")

        response = MagicMock(status=403, data=b'{"status": "NOT_AUTHORIZED"}')
        with patch.object(source._client.client, "request", return_value=response):
            await source._poll_once()

        assert len(cache) == 0


class TestExtractPrice:
    """Tests for choosing a price from a snapshot."""

    FULL = {
        "ticker": "AAPL",
        "lastTrade": {"p": 4.0, "t": 1700000004000000000},
        "min": {"c": 3.0, "t": 1700000003000},
        "day": {"c": 2.0},
        "prevDay": {"c": 1.0},
        "updated": 1700000009000000000,
    }

    @pytest.mark.parametrize(
        ("missing", "expected"),
        [
            ([], (4.0, 1700000004.0)),
            (["lastTrade"], (3.0, 1700000003.0)),
            (["lastTrade", "min"], (2.0, 1700000009.0)),
            (["lastTrade", "min", "day"], (1.0, 1700000009.0)),
            (["lastTrade", "min", "day", "updated"], (1.0, None)),
            (["lastTrade", "min", "day", "prevDay"], None),
        ],
    )
    def test_falls_back_in_order(self, missing, expected):
        """Test that the most current field present is used."""
        raw = {k: v for k, v in self.FULL.items() if k not in missing}
        assert _extract_price(TickerSnapshot.from_dict(raw)) == expected

    def test_zeroed_bars_are_skipped(self):
        """Test that bars cleared overnight are not reported as a $0 price."""
        raw = {
            "ticker": "AAPL",
            "min": {"c": 0, "t": 0},
            "day": {"c": 0},
            "prevDay": {"c": 188.0},
            "updated": 0,
        }
        assert _extract_price(TickerSnapshot.from_dict(raw)) == (188.0, None)
