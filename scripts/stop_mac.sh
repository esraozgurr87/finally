#!/usr/bin/env bash
# Stop and remove the FinAlly container (macOS/Linux). The data volume is kept.
set -euo pipefail

CONTAINER="${FINALLY_CONTAINER:-finally}"

die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

command -v docker >/dev/null 2>&1 || die "Docker is not installed."
docker info >/dev/null 2>&1 \
  || die "Docker is not running (or you lack permission to use it)."

if docker container inspect "$CONTAINER" >/dev/null 2>&1; then
  docker stop "$CONTAINER" >/dev/null
  docker rm "$CONTAINER" >/dev/null
  echo "FinAlly stopped. Your data is kept in its Docker volume."
else
  echo "FinAlly is not running."
fi
