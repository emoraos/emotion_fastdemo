#!/usr/bin/env bash
set -euo pipefail
CDPATH= cd -- "$(dirname "$0")/.."

if [[ ! -x .venv/bin/python || ! -f .venv/bin/uvicorn ]]; then
    echo "Run bash scripts/setup.sh first." >&2
    exit 1
fi

exec .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8013
