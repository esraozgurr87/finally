# syntax=docker/dockerfile:1

# --- Stage 1: static frontend export ----------------------------------------
FROM node:20-slim AS frontend
WORKDIR /build
ENV NEXT_TELEMETRY_DISABLED=1
COPY frontend/package.json frontend/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# --- Stage 2: locked Python dependencies ------------------------------------
FROM python:3.12-slim AS python-deps
COPY --from=ghcr.io/astral-sh/uv:0.11 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never
# Same path as in the runtime stage: virtualenv scripts contain absolute paths.
WORKDIR /app/backend
COPY backend/pyproject.toml backend/uv.lock ./
# The app itself is not installed; it is imported from the working directory.
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project

# --- Stage 3: runtime -------------------------------------------------------
FROM python:3.12-slim AS runtime
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PATH="/app/backend/.venv/bin:$PATH"

# /app/db is owned by the app user so that a new named volume, which copies the
# ownership of its mount point, is writable without root.
RUN useradd --uid 10001 --create-home app \
    && install -d -o app -g app /app/db

WORKDIR /app/backend
COPY --from=python-deps /app/backend/.venv ./.venv
COPY backend/app ./app
COPY backend/db ./db
COPY --from=frontend /build/out ./static

USER 10001
VOLUME /app/db
EXPOSE 8000

HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=4)"]

# Exec form, so uvicorn receives SIGTERM directly. The graceful timeout closes
# open SSE streams, which would otherwise hold up shutdown until Docker kills it.
# One worker only: the price cache lives in memory.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--timeout-graceful-shutdown", "3"]
