# Team Contract

Shared interfaces for the agents building FinAlly. `PLAN.md` is the spec; this file settles what it leaves open.
If you need to change an interface here, update this file and message the affected owners.

## Ownership (edit only your own files; message the owner about others)

| Role | Owns |
|---|---|
| Frontend | `frontend/` |
| Backend API | `backend/app/main.py`, `backend/app/api/` (except `chat.py`), `backend/app/services/`, `backend/app/market/`, `backend/tests/api/`, `backend/tests/services/`, `backend/CLAUDE.md` |
| Database | `backend/db/`, `backend/tests/db/` |
| LLM | `backend/app/llm/`, `backend/app/api/chat.py`, `backend/tests/llm/` |
| DevOps | `Dockerfile`, `.dockerignore`, `docker-compose.yml`, `scripts/`, `.env.example`, `.gitignore`, `db/.gitkeep`, `README.md` |
| Integration Tester | `test/` |

`backend/pyproject.toml` and `uv.lock` are already set up. Avoid changing them; if you must, tell the lead.
All agents share one working tree. Do not commit, stash, reset, checkout or switch branches.
Do not run a dev server on port 8000 (reserved for the container); kill only processes you started.

## Runtime layout

- Backend code lives at `/app/backend` in the container, because `/app/db` is the SQLite volume. The repo layout is the same, so `<root>/db/finally.db` works in both.
- Server: from `backend/`, `uv run uvicorn app.main:app --host 0.0.0.0 --port 8000`. One worker only (in-memory price cache).
- `FINALLY_DB_PATH`: optional DB path override; default `<root>/db/finally.db`. Read at call time, not import time.
- `FINALLY_STATIC_DIR`: optional static dir override; default `backend/static`. If absent, the API still runs.
- `app.main` loads `<root>/.env` with python-dotenv, without overriding variables already set.
- Frontend builds to `frontend/out`; the Dockerfile copies it to `/app/backend/static`.

## Database API (`from db import ...`, package `backend/db/`)

Synchronous `sqlite3`, one short-lived connection per call, WAL, busy timeout. Every function takes `user_id="default"` as a trailing keyword. Rows are returned as plain dicts with the PLAN.md column names. Timestamps are UTC ISO strings.

```python
init_db() -> None                          # idempotent: create tables, seed only a brand-new DB
get_cash_balance() -> float
get_watchlist() -> list[dict]              # ordered by added_at, then insertion
add_watchlist_ticker(ticker) -> bool       # False if already there
remove_watchlist_ticker(ticker) -> bool    # False if not there
get_positions() -> list[dict]              # ordered by ticker
get_position(ticker) -> dict | None
execute_trade(ticker, side, quantity, price) -> dict   # the trades row
get_trades(limit=100) -> list[dict]        # newest first
add_snapshot(total_value) -> dict
get_snapshots(limit=2000) -> list[dict]    # the most recent `limit`, oldest first
add_chat_message(role, content, actions=None) -> dict  # actions: dict, stored as JSON
get_chat_messages(limit=20) -> list[dict]  # the most recent `limit`, oldest first, actions decoded
class TradeError(ValueError)               # base; user-readable message
class InsufficientCashError(TradeError)
class InsufficientSharesError(TradeError)
```

`execute_trade` checks and applies the trade in one `BEGIN IMMEDIATE` transaction (cash, position, trades row), so concurrent trades cannot overspend. Buys use weighted average cost; sells leave `avg_cost` unchanged; a position sold to zero (tolerance 1e-9) is deleted. An emptied watchlist must stay empty after a restart.

## Services (`from app.services import ...`)

```python
class TradingService:
    def __init__(self, price_cache: PriceCache, market_source: MarketDataSource)
    def get_portfolio(self) -> dict
    async def execute_trade(self, ticker: str, side: str, quantity: float) -> dict
    def get_watchlist(self) -> list[dict]
    async def add_ticker(self, ticker: str) -> dict     # {"ticker", "added": bool}
    async def remove_ticker(self, ticker: str) -> dict  # {"ticker", "removed": bool}
    def record_snapshot(self) -> dict
class ServiceError(ValueError)   # invalid ticker, side, quantity, or no price; user-readable
```

- `app.state.trading_service` holds the instance. `execute_trade` raises `ServiceError` or `db.TradeError`; it records a snapshot after success.
- Tickers are normalized with `normalize_ticker` and must match `^[A-Z][A-Z0-9.\-]{0,9}$`. Quantity must be finite and > 0.
- Market data tracks watchlist ∪ positions. Removing a watched ticker that is still held keeps its feed; stop the feed once it is neither watched nor held. Buying an untracked ticker is an error telling the user to add it to the watchlist first.
- If a held ticker has no price yet, value it at `avg_cost`.

## HTTP API

Errors are `{"detail": "<readable string>"}`, including request-validation errors (flatten FastAPI's list). Business errors are 400; malformed bodies 422.

```
GET /api/health -> {"status": "ok"}

GET /api/portfolio -> {
  "cash_balance": 8100.0, "positions_value": 1900.0, "total_value": 10000.0,
  "unrealized_pnl": 0.0, "unrealized_pnl_percent": 0.0,
  "positions": [{"ticker","quantity","avg_cost","current_price","market_value",
                 "unrealized_pnl","unrealized_pnl_percent","weight"}]}      # weight: 0-1 of positions_value

POST /api/portfolio/trade {"ticker","quantity","side"} -> {
  "trade": {"id","ticker","side","quantity","price","executed_at"}, "portfolio": <as GET /api/portfolio>}

GET /api/portfolio/history -> [{"total_value", "recorded_at"}]               # oldest first

GET /api/watchlist -> [{"ticker","added_at","price","previous_price","change","change_percent",
                        "direction","previous_close","day_change","day_change_percent"}]   # price fields null if unknown
POST /api/watchlist {"ticker"} -> 201 if added, 200 if already there: {"ticker","added"}
DELETE /api/watchlist/{ticker} -> {"ticker","removed": true}; 404 if not watched

POST /api/chat {"message"} -> {
  "message": "...",
  "trades": [{"ticker","side","quantity","price": number|null,"status": "executed"|"failed","error": string|null}],
  "watchlist_changes": [{"ticker","action": "add"|"remove","status": "applied"|"failed","error": string|null}]}
```

- `GET /api/stream/prices` exists already: each event is an object keyed by ticker (see `PriceUpdate.to_dict`), and may include held tickers that are not watched. The watchlist panel therefore takes its rows from `/api/watchlist`.
- Unknown `/api/*` paths return JSON 404, never the frontend.

## Chat

- `backend/app/api/chat.py` exports `router` (path `/api/chat`), which `app.main` includes; it uses `request.app.state.trading_service`.
- Apply watchlist changes first, then trades in order. One failure does not stop the rest. Failures are reported in the response, and in the stored `actions`, so the model sees them next turn.
- Missing API key → 503; LLM call failed or gave unusable output → 502. No trades run in either case. Calls must not block the event loop.
- `LLM_MOCK=true` (read per call) makes no network call and matches case-insensitively:
  - `buy|sell <number> [shares of] <TICKER>` → that trade
  - `add|watch <TICKER>` / `remove|unwatch <TICKER>` → that watchlist change
  - otherwise a message starting `Mock response:` that includes the total value, with no actions
  - Mock output passes through the same parsing and execution path as real output.

## Test IDs (`data-testid`, used by the E2E tests)

`connection-status` (with `data-status="connected|reconnecting|disconnected"`), `cash-balance`, `total-value`,
`watchlist`, `watchlist-row-{T}`, `watchlist-price-{T}`, `watchlist-remove-{T}`, `watchlist-add-input`, `watchlist-add-button`,
`main-chart` (with `data-ticker`), `portfolio-heatmap`, `heatmap-tile-{T}` (with `data-pnl="gain|loss|flat"`),
`pnl-chart` (with `data-points="<count>"`), `positions-table`, `position-row-{T}`, `position-quantity-{T}`,
`trade-ticker`, `trade-quantity`, `trade-buy`, `trade-sell`, `trade-message`,
`chat-panel`, `chat-toggle`, `chat-input`, `chat-send`, `chat-loading`, `chat-message-user`, `chat-message-assistant`,
`chat-action-trade`, `chat-action-watchlist` (both with `data-status`)
