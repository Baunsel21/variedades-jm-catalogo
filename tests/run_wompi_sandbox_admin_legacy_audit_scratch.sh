#!/usr/bin/env bash
# Valida la migración Sandbox de atestación de recuperación admin Wompi en un
# PostgreSQL 17 aislado: replay dos veces, preservación de auditorías históricas
# EXPIRED_BEFORE_SUBMISSION y rechazo seguro sobre esquema vacío.
# Local: clúster privado temporal (tests/scratch_postgres_isolation.sh).
# CI: servicio PostgreSQL 17 desechable verificado (tests/postgres17_ci_scratch_database.sh).
# Nunca se ejecuta contra Sandbox ni Producción.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PRIVATE_CLUSTER=false
if [[ "${GITHUB_ACTIONS:-}" == 'true' && "${CI:-}" == 'true' ]]; then
  source "$ROOT/tests/postgres17_ci_scratch_database.sh"
else
  source "$ROOT/tests/scratch_postgres_isolation.sh"
  scratch_pg_reject_inherited_database_environment
  PRIVATE_CLUSTER=true
fi
scratch_pg_install_exit_trap
scratch_pg_initialize 17

EMPTY_DB="sirevya_sbx_legacy_audit_empty"
DB="sirevya_sbx_legacy_audit"
MIGRATION="supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261202061458_20261202120000_sandbox_wompi_admin_recovery_attestation.sql"

printf 'PASS: PostgreSQL scratch aislado verificado (%s).\n' "$SCRATCH_PG_VERSION"

db_psql(){ psql --no-psqlrc -X -v ON_ERROR_STOP=1 "$@"; }

# Los fixtures de Wompi Sandbox conceden a "postgres" (el rol del servicio CI). El clúster
# privado local no tiene ese rol; se crea solo en él, antes de cualquier base scratch.
if [[ "$PRIVATE_CLUSTER" == true ]]; then
  db_psql -d postgres -c "DO \$\$BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres SUPERUSER LOGIN; END IF; END\$\$;"
fi

# 1) Preflight: base scratch vacía. La migración Sandbox debe rechazarse antes de crear objetos.
scratch_pg_create_database "$EMPTY_DB"
preflight_log="$SCRATCH_PG_BASE/empty_schema_preflight.log"
if db_psql -d "$EMPTY_DB" -f "$MIGRATION" >"$preflight_log" 2>&1; then
  echo "FAIL: Sandbox migration unexpectedly succeeded against an empty schema." >&2; cat "$preflight_log" >&2; exit 1
fi
if ! grep -Fq 'Sandbox-only migration refused: expected existing Wompi recovery objects are missing' "$preflight_log"; then
  echo "FAIL: empty-schema migration failed for an unexpected reason." >&2; cat "$preflight_log" >&2; exit 1
fi
untouched="$(db_psql -d "$EMPTY_DB" -A -t -c "SELECT to_regclass('public.storefront_wompi_recovery_audit') IS NULL;")"
if [[ "$untouched" != "t" ]]; then echo "FAIL: empty-schema preflight left migration objects behind." >&2; exit 1; fi
echo "PASS: empty-schema preflight refused safely before creating migration objects."

# 2) Replay: base scratch con el esquema Wompi Sandbox sintético; la migración se aplica dos veces.
scratch_pg_create_database "$DB"
run_sql(){
  local file="$1" log="$SCRATCH_PG_BASE/$(basename "$file").log"
  if ! db_psql -d "$DB" -f "$file" >"$log" 2>&1; then cat "$log" >&2; exit 1; fi
  grep -E 'NOTICE:  PASS:' "$log" || true
}
run_sql tests/fixtures/wompi_sandbox_pr136_scratch_schema.sql
run_sql tests/fixtures/wompi_sandbox_pr136_request_fencing_baseline.sql
run_sql tests/fixtures/wompi_sandbox_admin_recovery_legacy_audit.sql
run_sql "$MIGRATION"
run_sql "$MIGRATION"
run_sql tests/wompi_sandbox_admin_recovery_legacy_audit_regression.sql
printf 'PASS: PostgreSQL 17 isolated migration applied twice; historical Sandbox expiry audit preserved; empty-schema preflight passed; scratch databases dropped.\n'
