#!/usr/bin/env bash
# Runs the database tests against a THROWAWAY local PostgreSQL (never against Supabase).
# Usage: PSQL=/path/to/psql PGPORT=55432 bash supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")"
P="${PSQL:-psql}"; PORT="${PGPORT:-55432}"
"$P" -p "$PORT" -U postgres -qc "drop database if exists cq_test" -qc "create database cq_test"
q() { "$P" -p "$PORT" -U postgres -d cq_test -v ON_ERROR_STOP=1 -q "$@"; }
q -f 00_supabase_stub.sql 2>/dev/null
for f in ../migrations/*.sql; do q -f "$f" > /dev/null 2>&1 || { echo "migration failed: $f"; q -f "$f"; exit 1; }; done
q -f 10_race_rooms_test.sql | grep -E "PASSED|ERROR"
q -c "delete from game_events where game_id <> 'race-online'"
q -f 20_progress_rls_test.sql | grep -E "PASSED|ERROR"
bash 30_concurrency_test.sh
