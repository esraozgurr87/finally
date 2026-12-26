#!/usr/bin/env bash
# Start FinAlly in Docker (macOS/Linux). Safe to run repeatedly: an existing
# container is replaced, so .env changes apply; data stays in the volume.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: start_mac.sh [--build] [--no-open]

  --build     Rebuild the image (needed after code changes)
  --no-open   Do not open the browser
  -h, --help  Show this help

Environment overrides:
  FINALLY_PORT (8000), FINALLY_CONTAINER (finally),
  FINALLY_IMAGE (finally), FINALLY_VOLUME (finally-data)
EOF
}

die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

BUILD=false
OPEN=true
for arg in "$@"; do
  case "$arg" in
    --build) BUILD=true ;;
    --no-open) OPEN=false ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; die "unknown option: $arg" ;;
  esac
done

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${FINALLY_PORT:-8000}"
CONTAINER="${FINALLY_CONTAINER:-finally}"
IMAGE="${FINALLY_IMAGE:-finally}"
VOLUME="${FINALLY_VOLUME:-finally-data}"
URL="http://localhost:$PORT"
ENV_FILE="$ROOT/.env"

port_in_use() { (exec 3<>"/dev/tcp/localhost/$PORT") 2>/dev/null; }

healthy() {
  if command -v curl >/dev/null 2>&1; then
    curl --noproxy '*' -fsS -o /dev/null --max-time 2 "$URL/api/health" 2>/dev/null
  else
    [ "$(docker inspect -f '{{.State.Health.Status}}' "$CONTAINER" 2>/dev/null)" = healthy ]
  fi
}

command -v docker >/dev/null 2>&1 \
  || die "Docker is not installed. Get it from https://docs.docker.com/get-docker/"
docker info >/dev/null 2>&1 \
  || die "Docker is not running (or you lack permission to use it). Start Docker and try again."

# Build before touching a running container, so a failed build leaves it up.
if $BUILD || ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  echo "Building image '$IMAGE' (the first build takes a few minutes)..."
  docker build -t "$IMAGE" "$ROOT" || die "the image build failed; see the output above."
fi

if docker container inspect "$CONTAINER" >/dev/null 2>&1; then
  echo "Replacing the existing '$CONTAINER' container (data is kept)..."
  docker stop "$CONTAINER" >/dev/null
  docker rm "$CONTAINER" >/dev/null
  # Docker can take a moment to release the port.
  for _ in 1 2 3 4 5 6; do port_in_use || break; sleep 0.5; done
fi

if port_in_use; then
  holder="$(docker ps --filter "publish=$PORT" --format '{{.Names}}' | head -n 1)"
  die "port $PORT is already in use${holder:+ by Docker container $holder}.
Free it, or choose another port: FINALLY_PORT=8080 \"$0\""
fi

run_args=(-d --name "$CONTAINER" -p "127.0.0.1:$PORT:8000" -v "$VOLUME:/app/db")
if [ -f "$ENV_FILE" ]; then
  run_args+=(--env-file "$ENV_FILE")
fi

if ! docker run "${run_args[@]}" "$IMAGE" >/dev/null; then
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  die "the container could not be started; see the message above."
fi

printf 'Waiting for FinAlly to be ready'
deadline=$((SECONDS + 90))
until healthy; do
  if [ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null)" != true ]; then
    echo
    docker logs --tail 40 "$CONTAINER" >&2 || true
    die "the container exited during startup; its last log lines are above."
  fi
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo
    docker logs --tail 40 "$CONTAINER" >&2 || true
    die "no healthy response within 90 seconds. Full logs: docker logs $CONTAINER"
  fi
  printf '.'
  sleep 0.5
done
echo

if [ ! -f "$ENV_FILE" ]; then
  echo "Note: there is no .env file, so AI chat is off. Everything else works."
  echo "      To enable chat: cp .env.example .env, set OPENROUTER_API_KEY, run this script again."
elif grep -Eq '^LLM_MOCK=[Tt][Rr][Uu][Ee][[:space:]]*$' "$ENV_FILE"; then
  echo "Note: LLM_MOCK=true, so chat gives mock responses."
elif ! grep -Eq '^OPENROUTER_API_KEY=[^[:space:]]' "$ENV_FILE"; then
  echo "Note: OPENROUTER_API_KEY is not set in .env, so AI chat is off. Everything else works."
elif grep -Eq "^OPENROUTER_API_KEY=[\"']" "$ENV_FILE"; then
  echo "Note: OPENROUTER_API_KEY is quoted in .env. Remove the quotes: Docker passes them on as part of the key."
fi

echo "FinAlly is running at $URL"
echo "Stop it with: $ROOT/scripts/stop_mac.sh"

# Only open a browser for a person at a terminal.
if $OPEN && [ -t 1 ]; then
  if command -v open >/dev/null 2>&1; then
    open "$URL" || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL" >/dev/null 2>&1 || true
  fi
fi
