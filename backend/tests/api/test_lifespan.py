"""Tests for startup, the snapshot loop and shutdown."""

import asyncio
import os
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path
from unittest.mock import MagicMock

import httpx
from fastapi.testclient import TestClient

import db
from app import main

BACKEND_DIR = Path(main.__file__).parents[1]


def test_restart_tracks_held_but_unwatched_tickers(app):
    db.init_db()
    db.remove_watchlist_ticker("AAPL")
    db.execute_trade("AAPL", "buy", 1, 100.0)
    with TestClient(app) as client:
        assert app.state.price_cache.get_price("AAPL") is not None
        assert "AAPL" not in [row["ticker"] for row in client.get("/api/watchlist").json()]


def test_env_file_does_not_override_the_environment(app, tmp_path, monkeypatch):
    env_file = tmp_path / "test.env"
    env_file.write_text("LLM_MOCK=false\nFINALLY_TEST_ONLY=loaded\n")
    monkeypatch.setattr(main, "ENV_FILE", env_file)
    monkeypatch.setenv("FINALLY_TEST_ONLY", "")  # Registers the cleanup
    monkeypatch.delenv("FINALLY_TEST_ONLY")
    with TestClient(app):
        assert os.environ["LLM_MOCK"] == "true"
        assert os.environ["FINALLY_TEST_ONLY"] == "loaded"


async def test_snapshot_loop_survives_failures(monkeypatch):
    monkeypatch.setattr(main, "SNAPSHOT_INTERVAL", 0.001)
    stop = asyncio.Event()
    service = MagicMock()
    service.record_snapshot.side_effect = RuntimeError("database is locked")
    loop = asyncio.create_task(main._snapshot_loop(service, stop))
    async with asyncio.timeout(5):
        while service.record_snapshot.call_count < 3:
            await asyncio.sleep(0.001)
        stop.set()
        await loop


def test_open_stream_does_not_block_shutdown(tmp_path):
    """Uvicorn waits for open responses, so SIGTERM must end the SSE streams."""
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = os.environ | {
        "FINALLY_DB_PATH": str(tmp_path / "test.db"),
        "MASSIVE_API_KEY": "",
        "LLM_MOCK": "true",
    }
    command = [sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(port)]
    server = subprocess.Popen(command, cwd=BACKEND_DIR, env=env)
    try:
        url = f"http://127.0.0.1:{port}"
        deadline = time.monotonic() + 30
        while True:
            try:
                httpx.get(f"{url}/api/health")
                break
            except httpx.TransportError:
                assert server.poll() is None and time.monotonic() < deadline
                time.sleep(0.1)
        with httpx.stream("GET", f"{url}/api/stream/prices", timeout=10) as response:
            lines = response.iter_lines()
            while not next(lines).startswith("data: "):
                pass
            server.send_signal(signal.SIGTERM)
            assert server.wait(timeout=5) in (0, -signal.SIGTERM)
    finally:
        server.kill()
        server.wait()
