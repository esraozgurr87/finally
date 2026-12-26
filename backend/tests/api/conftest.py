"""Fixtures for the API tests: the real app on a temporary database, simulated prices."""

import pytest
from fastapi.testclient import TestClient

from app import main


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "ENV_FILE", tmp_path / "no.env")
    monkeypatch.setenv("FINALLY_DB_PATH", str(tmp_path / "test.db"))
    monkeypatch.setenv("FINALLY_STATIC_DIR", str(tmp_path / "static"))
    monkeypatch.setenv("MASSIVE_API_KEY", "")
    monkeypatch.setenv("LLM_MOCK", "true")
    return main.create_app()


@pytest.fixture
def client(app):
    with TestClient(app) as client:
        yield client
