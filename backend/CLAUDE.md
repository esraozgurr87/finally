# Backend — Developer Guide

## Project Setup

```bash
cd backend
uv sync --extra dev   # Install all dependencies including test/lint tools
```

Run the server with one worker (prices and locks are in memory):

```bash
uv run uvicorn app.main:app --port 8001   # 8000 is for the container
```

`FINALLY_DB_PATH` and `FINALLY_STATIC_DIR` override the database file and frontend directory.

## Structure

- `app/main.py` — `create_app()` and the lifespan: loads `<root>/.env`, initializes the DB, starts market data, records a snapshot at startup and every 30 s
- `app/api/` — thin routers (`health`, `portfolio`, `watchlist`, `chat`) and `errors.py`; every error is `{"detail": "<string>"}`
- `app/services/trading.py` — `TradingService`, used by both the API and the chat; it is `app.state.trading_service`
- `app/static.py` — serves the frontend export for paths no API route claims
- `app/llm/` — chat prompt, LLM call, mock and action execution
- `app/market/` — prices and SSE (below)
- `db/` — SQLite schema and queries

Things to preserve:

- Change trades and the watchlist only through `TradingService`. Its locks keep price feeds equal to watchlist ∪ positions, and keep valuations from seeing half a trade.
- Uvicorn waits for open responses before the lifespan shutdown runs. `main.py` therefore sets `app.state.shutdown` from the signal handler, which ends the SSE streams. Any new long-lived response must watch it too.
- API tests use the `app` / `client` fixtures in `tests/api/conftest.py` (temp DB, simulator, `LLM_MOCK`, no real `.env`).

## Market Data API

The market data subsystem lives in `app/market/`. Use these imports:

```python
from app.market import PriceCache, PriceUpdate, MarketDataSource, create_market_data_source
```

### Core Types

- **`PriceUpdate`** — Immutable dataclass: `ticker`, `price`, `previous_price`, `timestamp`, plus properties `change`, `change_percent`, `direction` ("up"/"down"/"flat"), `previous_close`, `day_change`, `day_change_percent` (all three `None` if unknown), and `to_dict()` for JSON serialization.

- **`PriceCache`** — Thread-safe in-memory store. Key methods:
  - `update(ticker, price, timestamp=None, previous_close=None) -> PriceUpdate`
  - `get(ticker) -> PriceUpdate | None`
  - `get_price(ticker) -> float | None`
  - `get_all() -> dict[str, PriceUpdate]`
  - `remove(ticker)`
  - `version` property — monotonic counter, increments on every update or removal (for SSE change detection)

- **`MarketDataSource`** — Abstract interface implemented by `SimulatorDataSource` and `MassiveDataSource`. Lifecycle: `start(tickers)` -> `add_ticker()` / `remove_ticker()` -> `stop()`. Tickers are normalized (uppercased, trimmed) by both sources; cache lookups are not, so pass canonical symbols to the cache.

- **`create_market_data_source(cache)`** — Factory. Returns `MassiveDataSource` if `MASSIVE_API_KEY` is set, otherwise `SimulatorDataSource`.

### SSE Streaming

```python
from app.market import create_stream_router

router = create_stream_router(price_cache, shutdown)  # Returns FastAPI APIRouter
# Endpoint: GET /api/stream/prices (text/event-stream)
```

Use `day_change_percent` for the watchlist's daily change; `change_percent` is only the move since the previous tick. The simulator treats each ticker's starting price as its previous close.

### Massive API

The snapshot endpoint needs a paid Massive plan (the free Stocks Basic plan excludes it). Plans without trade data omit `lastTrade`, so the client falls back to the minute bar, day bar, then previous close. In tests, build snapshots with `TickerSnapshot.from_dict()` rather than `MagicMock`, which hides wrong field names.

### Seed Data

Default tickers: AAPL, GOOGL, MSFT, AMZN, TSLA, NVDA, META, JPM, V, NFLX. Seed prices and per-ticker volatility/drift params are in `app/market/seed_prices.py`.

## Running Tests

```bash
uv run --extra dev pytest -v              # All tests
uv run --extra dev pytest --cov=app       # With coverage
uv run --extra dev ruff check .          # Lint
```

## Demo

```bash
uv run market_data_demo.py   # Live terminal dashboard with simulated prices
```
