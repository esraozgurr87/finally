"""Serves the exported frontend for every path that no API route claims."""

from __future__ import annotations

import os
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException
from starlette.responses import Response
from starlette.types import Receive, Scope, Send

DEFAULT_STATIC_DIR = Path(__file__).resolve().parents[1] / "static"


class FrontendFiles(StaticFiles):
    """Static export files. HTML is always revalidated, because it names hashed
    assets that disappear when a new frontend is deployed."""

    async def get_response(self, path: str, scope: Scope) -> Response:
        try:
            response = await super().get_response(path, scope)
        except ValueError:  # Not a possible file name, such as one with a null byte
            raise HTTPException(404) from None
        if response.headers.get("content-type", "").startswith("text/html"):
            response.headers["Cache-Control"] = "no-cache"
        return response


def serve_frontend(app: FastAPI) -> bool:
    """Serve FINALLY_STATIC_DIR (default backend/static). Returns False if it is absent.

    This replaces the router's not-found handler rather than mounting at "/": a
    mount matches every path, which would turn 405 responses from the API into 404.
    """
    directory = os.environ.get("FINALLY_STATIC_DIR") or DEFAULT_STATIC_DIR
    if not os.path.isdir(directory):
        return False
    files = FrontendFiles(directory=directory, html=True)
    not_found = app.router.not_found

    async def fallback(scope: Scope, receive: Receive, send: Send) -> None:
        path = scope["path"]
        if scope["type"] != "http" or path == "/api" or path.startswith("/api/"):
            await not_found(scope, receive, send)
        else:
            await files(scope, receive, send)

    app.router.default = fallback
    return True
