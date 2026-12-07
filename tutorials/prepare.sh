#!/usr/bin/env bash
# One-time set-up for recording how-to videos:
#   0. the narrator (tutorials/tts/setup.sh: Python packages and the Kokoro voice in .cache/tts),
#   1. the template database aba_tour_tpl: migrated and seeded with synthetic data (today's date),
#   2. a production build of the app in .next-tour (same env as the e2e server, mock LLM).
# Each recording server (tutorials/serve.sh) then clones its own database from the template in a
# second, so section tours can run side by side without rebuilding or colliding.
# Usage: bash tutorials/prepare.sh [--no-build]
set -euo pipefail
cd "$(dirname "$0")/.."
bash tutorials/tts/setup.sh
TPL=aba_tour_tpl
DB=$TPL . tutorials/env.sh
bash scripts/db-up.sh
bash tutorials/owner-psql.sh "DROP DATABASE IF EXISTS $TPL WITH (FORCE)"
bash tutorials/owner-psql.sh "CREATE DATABASE $TPL OWNER aba_owner"
bash tutorials/owner-psql.sh "GRANT CONNECT ON DATABASE $TPL TO aba_app"
pnpm exec tsx scripts/db-reset-schema.ts
AS_OF="$(date +%F)"
# The seed prints the shared synthetic password: keep its output out of logs.
SEED_AS_OF="$AS_OF" pnpm exec tsx seed/synthetic/index.ts > /dev/null
if [ "${1:-}" != "--no-build" ]; then
  pnpm exec next build
fi
mkdir -p .next-tour
echo "$AS_OF" > .next-tour/tour-as-of
echo "Template $TPL seeded as of $AS_OF; build in .next-tour. Start a server with: bash tutorials/serve.sh <port> aba_tour_<name>"
