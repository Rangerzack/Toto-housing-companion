#!/usr/bin/env bash
# Applies every migration to a throwaway local Postgres database (with
# stand-ins for Supabase's auth and storage schemas) and runs the SQL tests.
# Needs a local Postgres you can reach with psql as a superuser:
#   PGUSER=postgres scripts/test_migrations.sh
set -euo pipefail
cd "$(dirname "$0")/.."
DB=toto_migration_test
export PGOPTIONS="-c client_min_messages=warning"
dropdb --if-exists "$DB"; createdb "$DB"
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/tests/local_stubs.sql
for f in supabase/migrations/*.sql; do
  psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$f" >/dev/null
done
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/tests/local_stubs.sql
for t in supabase/tests/*.test.sql; do
  psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$t"
done
