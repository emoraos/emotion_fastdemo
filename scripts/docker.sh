#!/usr/bin/env bash
set -euo pipefail
CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")/.."

case "${1:-up}" in
  init|up)
    if [[ ! -f .env ]]; then
      (umask 077 && cp .env.example .env)
      echo "Created .env. Add your API credentials before running an analysis."
    fi
    [[ "${1:-up}" == init ]] && exit 0
    exec docker compose up --build --detach --wait
    ;;
  down) exec docker compose down ;;
  logs) exec docker compose logs --follow ;;
  *) echo "Usage: bash scripts/docker.sh [init|up|down|logs]" >&2; exit 2 ;;
esac
