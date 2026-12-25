"""Massive (Polygon.io) API client for real market data."""

from __future__ import annotations

import asyncio
import logging

from massive import RESTClient
from massive.rest.models import SnapshotMarketType, TickerSnapshot

from .cache import PriceCache
from .interface import MarketDataSource, normalize_ticker, normalize_tickers

logger = logging.getLogger(__name__)

NANOS_PER_SECOND = 1_000_000_000
MILLIS_PER_SECOND = 1_000


def _extract_price(snap: TickerSnapshot) -> tuple[float, float | None] | None:
    """Return the best available (price, Unix seconds) from a snapshot.

    The API omits lastTrade on plans without trade data, and clears the day's
    bars overnight, so fall back from the most to the least current field.
    Returns None if the snapshot holds no usable price. The timestamp is None
    when the API gives no time for the chosen price.
    """
    updated = snap.updated / NANOS_PER_SECOND if snap.updated else None

    if snap.last_trade and snap.last_trade.price:
        sip_timestamp = snap.last_trade.sip_timestamp
        return snap.last_trade.price, (
            sip_timestamp / NANOS_PER_SECOND if sip_timestamp else updated
        )
    if snap.min and snap.min.close:
        # Unlike trades, minute bars are stamped in milliseconds
        timestamp = snap.min.timestamp
        return snap.min.close, timestamp / MILLIS_PER_SECOND if timestamp else updated
    if snap.day and snap.day.close:
        return snap.day.close, updated
    if snap.prev_day and snap.prev_day.close:
        return snap.prev_day.close, updated
    return None


class MassiveDataSource(MarketDataSource):
    """MarketDataSource backed by the Massive (Polygon.io) REST API.

    Polls GET /v2/snapshot/locale/us/markets/stocks/tickers for all watched
    tickers in a single API call, then writes results to the PriceCache.

    Rate limits:
      - 5 req/min → poll every 15s (default)
      - Higher limits → poll every 2-5s

    The snapshot endpoint is not included in Massive's free Stocks Basic plan.
    On that plan every poll is rejected and logged, and no prices appear.
    """

    def __init__(
        self,
        api_key: str,
        price_cache: PriceCache,
        poll_interval: float = 15.0,
    ) -> None:
        self._api_key = api_key
        self._cache = price_cache
        self._interval = poll_interval
        self._tickers: list[str] = []
        self._task: asyncio.Task | None = None
        self._client: RESTClient | None = None

    async def start(self, tickers: list[str]) -> None:
        self._client = RESTClient(api_key=self._api_key)
        self._tickers = normalize_tickers(tickers)

        # Do an immediate first poll so the cache has data right away
        await self._poll_once()

        self._task = asyncio.create_task(self._poll_loop(), name="massive-poller")
        logger.info(
            "Massive poller started: %d tickers, %.1fs interval",
            len(self._tickers),
            self._interval,
        )

    async def stop(self) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        self._task = None
        self._client = None
        logger.info("Massive poller stopped")

    async def add_ticker(self, ticker: str) -> None:
        ticker = normalize_ticker(ticker)
        if ticker and ticker not in self._tickers:
            self._tickers.append(ticker)
            logger.info("Massive: added ticker %s (will appear on next poll)", ticker)

    async def remove_ticker(self, ticker: str) -> None:
        ticker = normalize_ticker(ticker)
        self._tickers = [t for t in self._tickers if t != ticker]
        self._cache.remove(ticker)
        logger.info("Massive: removed ticker %s", ticker)

    def get_tickers(self) -> list[str]:
        return list(self._tickers)

    # --- Internal ---

    async def _poll_loop(self) -> None:
        """Poll on interval. First poll already happened in start()."""
        while True:
            await asyncio.sleep(self._interval)
            await self._poll_once()

    async def _poll_once(self) -> None:
        """Execute one poll cycle: fetch snapshots, update cache."""
        if not self._tickers or not self._client:
            return

        try:
            # The Massive RESTClient is synchronous — run in a thread to
            # avoid blocking the event loop.
            snapshots = await asyncio.to_thread(self._fetch_snapshots)
            processed = 0
            for snap in snapshots:
                try:
                    # The ticker may have been removed while the request was in flight
                    if snap.ticker not in self._tickers:
                        continue
                    extracted = _extract_price(snap)
                    if extracted is None:
                        logger.warning("No usable price in snapshot for %s", snap.ticker)
                        continue
                    price, timestamp = extracted
                    self._cache.update(
                        ticker=snap.ticker,
                        price=price,
                        timestamp=timestamp,
                        previous_close=(snap.prev_day.close or None) if snap.prev_day else None,
                    )
                    processed += 1
                except (AttributeError, TypeError) as e:
                    logger.warning(
                        "Skipping snapshot for %s: %s",
                        getattr(snap, "ticker", "???"),
                        e,
                    )
            logger.debug("Massive poll: updated %d/%d tickers", processed, len(self._tickers))

        except Exception as e:
            logger.error("Massive poll failed: %s", e)
            # Don't re-raise — the loop will retry on the next interval.
            # Common failures: 401 (bad key), 429 (rate limit), network errors.

    def _fetch_snapshots(self) -> list:
        """Synchronous call to the Massive REST API. Runs in a thread."""
        return self._client.get_snapshot_all(
            # .value matters: the SDK interpolates this into the URL, and a bare
            # enum member renders as "SnapshotMarketType.STOCKS"
            market_type=SnapshotMarketType.STOCKS.value,
            tickers=self._tickers,
        )
