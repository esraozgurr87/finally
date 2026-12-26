"""Tests for the SSE price stream."""

import asyncio
import json
import threading
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import FastAPI

from app.market.cache import PriceCache
from app.market.stream import _generate_events, create_stream_router


def _make_request(disconnected: bool = False) -> MagicMock:
    request = MagicMock()
    request.client.host = "test"
    request.is_disconnected = AsyncMock(return_value=disconnected)
    return request


def _parse(event: str) -> dict:
    assert event.startswith("data: ")
    assert event.endswith("\n\n")
    return json.loads(event.removeprefix("data: "))


@pytest.mark.asyncio
class TestGenerateEvents:
    """Tests for the SSE event generator."""

    async def test_retry_directive_then_prices(self):
        """Test the reconnect directive and the shape of the first event."""
        cache = PriceCache()
        cache.update("AAPL", 190.00, timestamp=1.0, previous_close=188.00)
        events = _generate_events(cache, _make_request(), interval=0.001)

        assert await anext(events) == "retry: 1000\n\n"
        assert _parse(await anext(events)) == {"AAPL": cache.get("AAPL").to_dict()}
        await events.aclose()

    async def test_silent_until_cache_changes(self):
        """Test that unchanged prices are not re-sent."""
        cache = PriceCache()
        cache.update("AAPL", 190.00)
        events = _generate_events(cache, _make_request(), interval=0.001)
        await anext(events)
        await anext(events)

        pending = asyncio.ensure_future(anext(events))
        await asyncio.sleep(0.05)
        assert not pending.done()

        cache.update("AAPL", 191.00)
        data = _parse(await asyncio.wait_for(pending, 5))
        assert data["AAPL"]["direction"] == "up"
        await events.aclose()

    async def test_removal_is_sent(self):
        """Test that removing the last ticker reaches the client."""
        cache = PriceCache()
        cache.update("AAPL", 190.00)
        events = _generate_events(cache, _make_request(), interval=0.001)
        await anext(events)
        await anext(events)

        cache.remove("AAPL")
        assert _parse(await asyncio.wait_for(anext(events), 5)) == {}
        await events.aclose()

    async def test_stops_on_disconnect(self):
        """Test that the generator ends once the client has gone."""
        events = _generate_events(PriceCache(), _make_request(disconnected=True))
        assert [e async for e in events] == ["retry: 1000\n\n"]

    async def test_stops_on_shutdown(self):
        """Test that an open stream ends when the server shuts down."""
        shutdown = threading.Event()
        cache = PriceCache()
        events = _generate_events(cache, _make_request(), interval=0.001, shutdown=shutdown)
        await anext(events)
        await anext(events)
        shutdown.set()
        async with asyncio.timeout(5):
            assert [e async for e in events] == []


@pytest.mark.asyncio
class TestStreamRouter:
    """Tests for the HTTP endpoint."""

    async def test_endpoint_over_asgi(self):
        """Test headers and first events of GET /api/stream/prices."""
        cache = PriceCache()
        cache.update("AAPL", 190.00)
        app = FastAPI()
        app.include_router(create_stream_router(cache))

        messages: asyncio.Queue = asyncio.Queue()
        disconnect = asyncio.Event()

        async def receive():
            await disconnect.wait()
            return {"type": "http.disconnect"}

        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "GET",
            "path": "/api/stream/prices",
            "query_string": b"",
            "headers": [],
            "client": ("test", 1),
        }
        async with asyncio.timeout(5):
            server = asyncio.create_task(app(scope, receive, messages.put))
            start = await messages.get()
            retry = await messages.get()
            prices = await messages.get()
            disconnect.set()
            await server

        headers = dict(start["headers"])
        assert start["status"] == 200
        assert headers[b"content-type"].startswith(b"text/event-stream")
        assert headers[b"cache-control"] == b"no-cache"
        assert retry["body"] == b"retry: 1000\n\n"
        assert _parse(prices["body"].decode())["AAPL"]["price"] == 190.00

    async def test_routers_are_independent(self):
        """Test that each call returns a fresh router with a single route."""
        first = create_stream_router(PriceCache())
        second = create_stream_router(PriceCache())
        assert first is not second
        assert len(first.routes) == len(second.routes) == 1
