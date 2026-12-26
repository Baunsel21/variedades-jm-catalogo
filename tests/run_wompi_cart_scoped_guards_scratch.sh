#!/usr/bin/env bash
set -euo pipefail
TESTS_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$TESTS_DIR/scratch_postgres_isolation.sh"
scratch_pg_reject_inherited_database_environment
scratch_pg_install_exit_trap

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
scratch_pg_initialize 17
port="$SCRATCH_PG_PORT"
DB="sirevya_cart_scoped_scratch_${RANDOM}_$(date +%s)"
had_anon="$(psql -X -A -t -p "$port" -d postgres -c "SELECT count(*) FROM pg_roles WHERE rolname='anon';")"
had_authenticated="$(psql -X -A -t -p "$port" -d postgres -c "SELECT count(*) FROM pg_roles WHERE rolname='authenticated';")"
had_service_role="$(psql -X -A -t -p "$port" -d postgres -c "SELECT count(*) FROM pg_roles WHERE rolname='service_role';")"
scratch_pg_create_database "$DB"
psql -X -v ON_ERROR_STOP=1 -p "$port" -d "$DB" -f tests/wompi_request_cancellation_scratch_setup.sql >/tmp/sirevya_cart_scope_setup.log 2>&1 || { tail -100 /tmp/sirevya_cart_scope_setup.log; exit 1; }
psql -X -v ON_ERROR_STOP=1 -p "$port" -d "$DB" -f supabase/migrations/20261116070000_wompi_request_cancellation_manual_recovery.sql >/tmp/sirevya_cart_scope_700.log 2>&1 || { tail -120 /tmp/sirevya_cart_scope_700.log; exit 1; }
psql -X -v ON_ERROR_STOP=1 -p "$port" -d "$DB" -f supabase/migrations/20261116090000_wompi_checkout_safe_request_recovery.sql >/tmp/sirevya_cart_scope_900.log 2>&1 || { tail -160 /tmp/sirevya_cart_scope_900.log; exit 1; }
psql -X -v ON_ERROR_STOP=1 -p "$port" -d "$DB" -f supabase/migrations/20261116092000_wompi_cart_scoped_checkout_guards.sql >/tmp/sirevya_cart_scope_920.log 2>&1 || { tail -160 /tmp/sirevya_cart_scope_920.log; exit 1; }
psql -X -P pager=off -v ON_ERROR_STOP=1 -p "$port" -d "$DB" -f tests/wompi_cart_scoped_guards_scratch_regression.sql
printf 'PASS: focused PostgreSQL 17 scratch only; cart-scoped locks/attempts/reconciliation and verified retry tested; no Wompi calls, no production writes; scratch database dropped on exit.\n'
