#!/usr/bin/env bash
# Stops a recording server started by tutorials/serve.sh and drops its database.
# Usage: bash tutorials/stop.sh <port> [--keep-db]
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${1:?port}"
PIDF="tutorials/.run/$PORT.pid"
if [ -f "$PIDF" ]; then
  PID="$(cat "$PIDF")"
  kill "$PID" 2>/dev/null || true
  for _ in $(seq 1 20); do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done
  kill -9 "$PID" 2>/dev/null || true
  rm -f "$PIDF"
fi
if [ -f "tutorials/.run/$PORT.db" ] && [ "${2:-}" != "--keep-db" ]; then
  DB="$(cat "tutorials/.run/$PORT.db")"
  if [[ "$DB" =~ ^aba_tour_[a-z0-9_]+$ ]] && [ "$DB" != aba_tour_tpl ]; then
    bash tutorials/owner-psql.sh "DROP DATABASE IF EXISTS $DB WITH (FORCE)"
  fi
  rm -f "tutorials/.run/$PORT.db"
fi
echo "Stopped server on port $PORT."
