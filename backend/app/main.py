"""FinAlly application: wires the database, market data, services and API together."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import signal
import threading
from collections.abc import AsyncIterator, Iterator
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI

import db
from app.api import chat, health, portfolio, watchlist
from app.api.errors import add_error_handlers
from app.market import PriceCache, create_market_data_source, create_stream_router
from app.services import TradingService
from app.static import serve_frontend

logger = logging.getLogger(__name__)

ENV_FILE = Path(__file__).resolve().parents[2] / ".env"
SNAPSHOT_INTERVAL = 30.0


async def _snapshot_loop(service: TradingService, stop: asyncio.Event) -> None:
    """Record the portfolio value now and then every SNAPSHOT_INTERVAL seconds."""
    while not stop.is_set():
        try:
            await asyncio.to_thread(service.record_snapshot)
        except Exception:
            logger.exception("Portfolio snapshot failed")
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(stop.wait(), SNAPSHOT_INTERVAL)


@contextlib.contextmanager
def _set_on_signal(event: threading.Event) -> Iterator[None]:
    """Set `event` when the process is told to stop, then run the server's own handler.

    Uvicorn waits for open connections before it runs the lifespan shutdown, so SSE
    streams have to learn about the shutdown from the signal itself.
    """
    if threading.current_thread() is not threading.main_thread():
        yield  # Signals can only be handled in the main thread
        return

    previous = {sig: signal.getsignal(sig) for sig in (signal.SIGINT, signal.SIGTERM)}

    def install(sig: signal.Signals, handler) -> None:
        def handle(signum, frame):
            event.set()
            handler(signum, frame)

        signal.signal(sig, handle)

    for sig, handler in previous.items():
        if callable(handler):
            install(sig, handler)
    try:
        yield
    finally:
        for sig, handler in previous.items():
            if callable(handler):
                signal.signal(sig, handler)


@contextlib.asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    load_dotenv(ENV_FILE)  # Keeps variables that are already set
    if not serve_frontend(app):
        logger.warning("No frontend build found; serving the API only")

    await asyncio.to_thread(db.init_db)
    source = create_market_data_source(app.state.price_cache)
    service = TradingService(app.state.price_cache, source)
    app.state.trading_service = service

    app.state.shutdown.clear()
    stop = asyncio.Event()
    with _set_on_signal(app.state.shutdown):
        try:
            await source.start(await asyncio.to_thread(service.tracked_tickers))
            snapshots = asyncio.create_task(_snapshot_loop(service, stop), name="snapshot-loop")
            yield
            stop.set()
            await snapshots
        finally:
            app.state.shutdown.set()
            stop.set()
            await source.stop()


def create_app() -> FastAPI:
    app = FastAPI(title="FinAlly", lifespan=lifespan)
    app.state.price_cache = PriceCache()
    app.state.shutdown = threading.Event()

    add_error_handlers(app)
    app.include_router(health.router)
    app.include_router(portfolio.router)
    app.include_router(watchlist.router)
    app.include_router(chat.router)
    app.include_router(create_stream_router(app.state.price_cache, app.state.shutdown))
    return app


app = create_app()
