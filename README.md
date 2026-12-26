# FinAlly — AI Trading Workstation

A visually stunning AI-powered trading workstation that streams live market data, simulates portfolio trading, and integrates an LLM chat assistant that can analyze positions and execute trades via natural language.

Built entirely by coding agents as a capstone project for an agentic AI coding course.

## Features

- **Live price streaming** via SSE with green/red flash animations
- **Simulated portfolio** — $10k virtual cash, market orders, instant fills
- **Portfolio visualizations** — heatmap (treemap), P&L chart, positions table
- **AI chat assistant** — analyzes holdings, suggests and auto-executes trades
- **Watchlist management** — track tickers manually or via AI
- **Dark terminal aesthetic** — Bloomberg-inspired, data-dense layout

## Architecture

Single Docker container serving everything on port 8000:

- **Frontend**: Next.js (static export) with TypeScript and Tailwind CSS
- **Backend**: FastAPI (Python/uv) with SSE streaming
- **Database**: SQLite with lazy initialization
- **AI**: LiteLLM → OpenRouter (Cerebras inference) with structured outputs
- **Market data**: Built-in GBM simulator (default) or Massive API (optional)

## Quick Start

You need [Docker](https://docs.docker.com/get-docker/).

```bash
cp .env.example .env    # then set OPENROUTER_API_KEY in .env

./scripts/start_mac.sh  # macOS/Linux
./scripts/stop_mac.sh
```

On Windows:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\start_windows.ps1
powershell -ExecutionPolicy Bypass -File scripts\stop_windows.ps1
```

The start script builds the image the first time, waits until the app is healthy and opens <http://localhost:8000>. Without a `.env` file everything works except AI chat.

- After code changes, rebuild with `--build` (Windows: `-Build`).
- After `.env` changes, run the start script again.
- The app has no login, so it is only reachable from this computer (`127.0.0.1`).
- If port 8000 is taken, set another one: `FINALLY_PORT=8080 ./scripts/start_mac.sh`.

Your portfolio is kept in the `finally-data` Docker volume; the stop scripts never delete it. To start over, stop the app and run `docker volume rm finally-data`.

### Without the scripts

```bash
docker compose up --build

# or
docker build -t finally .
docker run -v finally-data:/app/db -p 127.0.0.1:8000:8000 --env-file .env finally
```

## Environment Variables

Set these in `.env`, without quotes around the values.

| Variable | Required | Description |
|---|---|---|
| `OPENROUTER_API_KEY` | For AI chat | OpenRouter API key |
| `MASSIVE_API_KEY` | No | Massive (Polygon.io) key for real market data; leave empty to use the simulator |
| `LLM_MOCK` | No | `true` for deterministic mock chat responses (testing) |

## Development

You need [uv](https://docs.astral.sh/uv/) and Node.js 20 or later. To run the app without Docker, build the frontend and let the backend serve it:

```bash
(cd frontend && npm ci && npm run build)
cd backend
FINALLY_STATIC_DIR="$PWD/../frontend/out" uv run uvicorn app.main:app --port 8000
```

Unit tests:

```bash
(cd backend && uv run --extra dev pytest)
(cd frontend && npm test)
```

The Playwright end-to-end tests are in `test/`.

## Project Structure

```
finally/
├── frontend/           # Next.js static export
├── backend/            # FastAPI uv project
├── planning/           # Project documentation and agent contracts
├── test/               # Playwright E2E tests
├── db/                 # SQLite database when running without Docker
├── scripts/            # Start/stop scripts
├── Dockerfile
└── docker-compose.yml
```

## License

See [LICENSE](LICENSE).
