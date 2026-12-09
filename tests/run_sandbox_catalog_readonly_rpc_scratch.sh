#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
command -v psql >/dev/null 2>&1 || { echo "FAIL: se requiere psql." >&2; exit 2; }
if [[ -z "${SCRATCH_PGHOST:-}" ]]; then
  echo "FAIL: SCRATCH_PGHOST es obligatorio para PostgreSQL scratch aislado." >&2
  exit 2
fi
DB="sirevya_catalog_readonly_scratch_${RANDOM}_$(date +%s)"
PREFLIGHT_DB="${DB}_preflight"
PREFLIGHT_ERROR="$(mktemp)"
export PGHOST="$SCRATCH_PGHOST" PGPORT="${SCRATCH_PGPORT:-5432}" PGUSER="${SCRATCH_PGUSER:-postgres}" PGPASSWORD="${SCRATCH_PGPASSWORD:-}"
db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }
MIGRATION="supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261209073800_sandbox_catalog_readonly_get_contract.sql"
cleanup() {
  db_psql -d postgres -c "DROP DATABASE IF EXISTS \"$DB\"" >/dev/null 2>&1 || true
  db_psql -d postgres -c "DROP DATABASE IF EXISTS \"$PREFLIGHT_DB\"" >/dev/null 2>&1 || true
  rm -f "$PREFLIGHT_ERROR"
}
trap cleanup EXIT

db_psql -d postgres -c "CREATE DATABASE \"$DB\"" >/dev/null
db_psql -d "$DB" -f tests/fixtures/sandbox_catalog_readonly_rpc_setup.sql >/dev/null
db_psql -1 -d "$DB" -f "$MIGRATION" >/dev/null
db_psql -1 -d "$DB" -f "$MIGRATION" >/dev/null
db_psql -d "$DB" -f tests/sandbox_catalog_readonly_rpc_regression.sql >/dev/null

db_psql -d postgres -c "CREATE DATABASE \"$PREFLIGHT_DB\"" >/dev/null
db_psql -d "$PREFLIGHT_DB" -f tests/fixtures/sandbox_catalog_readonly_rpc_setup.sql >/dev/null
db_psql -d "$PREFLIGHT_DB" -f tests/fixtures/sandbox_catalog_readonly_rpc_unsafe_override.sql >/dev/null
if db_psql -1 -d "$PREFLIGHT_DB" -f "$MIGRATION" >/dev/null 2>"$PREFLIGHT_ERROR"; then
  echo "FAIL: la migración aceptó una RPC que ejecuta cleanup." >&2
  exit 1
fi
grep -Fq "La RPC base del catálogo contiene una operación con efectos; no se instalará el contrato GET." "$PREFLIGHT_ERROR" || {
  echo "FAIL: la migración rechazó el getter inseguro por una razón inesperada." >&2
  cat "$PREFLIGHT_ERROR" >&2
  exit 1
}
PREFLIGHT_STATE="$(db_psql -d "$PREFLIGHT_DB" -At -c "SELECT p.provolatile = 'v' AND pg_catalog.to_regprocedure('public.get_public_catalog_readonly()') IS NULL FROM pg_catalog.pg_proc AS p WHERE p.oid = 'public.get_public_catalog()'::regprocedure")"
[[ "$PREFLIGHT_STATE" == "t" ]] || { echo "FAIL: el preflight dejó DDL parcial o cambió la volatilidad." >&2; exit 1; }

db_psql -d postgres -c "DROP DATABASE \"$DB\"" >/dev/null
db_psql -d postgres -c "DROP DATABASE \"$PREFLIGHT_DB\"" >/dev/null
rm -f "$PREFLIGHT_ERROR"
trap - EXIT
echo "PASS: Sandbox catalog GET RPC preserves rows, is STABLE with least-privilege ACL, reapplies idempotently, and rejects cleanup side effects (PostgreSQL scratch)."
