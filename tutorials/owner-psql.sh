#!/usr/bin/env bash
# Runs SQL against the maintenance database as the schema owner (aba_owner has CREATEDB).
# Usage: bash tutorials/owner-psql.sh "SQL"
set -euo pipefail
PGPASSWORD=aba_owner_dev exec psql -q -v ON_ERROR_STOP=1 -h localhost -U aba_owner -d postgres -c "$1"
