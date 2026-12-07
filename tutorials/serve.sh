#!/usr/bin/env bash
# Starts an isolated recording server: a fresh database cloned from aba_tour_tpl, then
# `next start` from the .next-tour build. Run tutorials/prepare.sh once first.
# Usage: bash tutorials/serve.sh <port> <db>      e.g.  bash tutorials/serve.sh 3302 aba_tour_intake
# The server's PID is written to tutorials/.run/<port>.pid; stop it with tutorials/stop.sh <port>.
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${1:?port}"
DB="${2:?database name, e.g. aba_tour_clients}"
if ! [[ "$DB" =~ ^aba_tour_[a-z0-9_]+$ ]] || [ "$DB" = aba_tour_tpl ]; then
  echo "Database must be named aba_tour_<name> (and not the template)." >&2
  exit 1
fi
if [ ! -f .next-tour/BUILD_ID ] || [ ! -f .next-tour/tour-as-of ]; then
  echo "No tour build yet: run pnpm videos:prepare first." >&2
  exit 1
fi
. tutorials/env.sh
# The template is the clean seeded state; the clone gets the same roles, grants and RLS policies
# (they live in the copied schema; roles are cluster-wide).
bash tutorials/owner-psql.sh "DROP DATABASE IF EXISTS $DB WITH (FORCE)"
for i in 1 2 3 4 5; do
  if bash tutorials/owner-psql.sh "CREATE DATABASE $DB TEMPLATE aba_tour_tpl OWNER aba_owner" 2>/dev/null; then break; fi
  [ "$i" = 5 ] && { echo "Could not clone aba_tour_tpl (is something connected to it?)" >&2; exit 1; }
  sleep 2
done
bash tutorials/owner-psql.sh "GRANT CONNECT ON DATABASE $DB TO aba_app"
export APP_AS_OF="$(cat .next-tour/tour-as-of)"
mkdir -p tutorials/.run
echo $$ > "tutorials/.run/$PORT.pid"
echo "$DB" > "tutorials/.run/$PORT.db"
exec ./node_modules/.bin/next start -p "$PORT"
