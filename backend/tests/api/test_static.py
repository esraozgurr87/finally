"""Tests for frontend serving and unmatched paths."""

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def static_client(app, tmp_path):
    static = tmp_path / "static"
    (static / "_next").mkdir(parents=True)
    (static / "index.html").write_text("<h1>FinAlly</h1>")
    (static / "404.html").write_text("<h1>Missing</h1>")
    (static / "_next" / "app.js").write_text("js")
    (tmp_path / "secret.txt").write_text("secret")
    (static / "link.txt").symlink_to(tmp_path / "secret.txt")
    with TestClient(app) as client:
        yield client


def test_serves_files(static_client):
    index = static_client.get("/")
    assert (index.status_code, index.text) == (200, "<h1>FinAlly</h1>")
    assert index.headers["cache-control"] == "no-cache"
    assert static_client.get("/_next/app.js").text == "js"
    missing = static_client.get("/nope")
    assert (missing.status_code, missing.text) == (404, "<h1>Missing</h1>")


@pytest.mark.parametrize(
    "path",
    [
        "/../secret.txt",
        "/%2e%2e/secret.txt",
        "/..%2fsecret.txt",
        "/_next/..%2f..%2fsecret.txt",
        "/%2e%2e%5csecret.txt",
        "/link.txt",
        "/%00",
        "/_next",
    ],
)
def test_no_escape_from_the_static_directory(static_client, path):
    response = static_client.get(path)
    assert response.status_code == 404
    assert "secret" not in response.text


@pytest.mark.parametrize("path", ["/api", "/api/", "/api/nope", "/api/portfolio/nope"])
@pytest.mark.parametrize("method", ["GET", "POST"])
def test_unknown_api_paths_are_json(static_client, method, path):
    response = static_client.request(method, path)
    assert (response.status_code, response.json()) == (404, {"detail": "Not Found"})


def test_wrong_method_on_a_known_path(static_client):
    response = static_client.get("/api/portfolio/trade")
    assert (response.status_code, response.json()) == (405, {"detail": "Method Not Allowed"})


def test_api_runs_without_a_frontend(client):
    assert client.get("/api/health").status_code == 200
    assert client.get("/").status_code == 404
