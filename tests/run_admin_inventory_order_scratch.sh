#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
DB="sirevya_admin_inventory_scratch_${RANDOM}_$(date +%s)"
BASE=""
PGDATA=""
SOCKET=""
PGPORT_LOCAL=""
USE_EXTERNAL=false
if [[ -n "${SCRATCH_PGHOST:-}" && -n "${SCRATCH_PGUSER:-}" && -n "${SCRATCH_PGPASSWORD:-}" ]]; then
  USE_EXTERNAL=true
  export PGHOST="$SCRATCH_PGHOST" PGPORT="${SCRATCH_PGPORT:-5432}" PGUSER="$SCRATCH_PGUSER" PGPASSWORD="$SCRATCH_PGPASSWORD"
else
  PG_BINDIR="$(pg_config --bindir 2>/dev/null || true)"
  for bin in initdb pg_ctl; do
    [[ -x "$PG_BINDIR/$bin" ]] || { echo "FAIL: PostgreSQL 17 $bin no está disponible." >&2; exit 2; }
  done
  BASE="$(mktemp -d /tmp/sirevya-admin-inventory-scratch.XXXXXX)"
  PGDATA="$BASE/data"
  SOCKET="$BASE/socket"
  mkdir -p "$SOCKET"
  PGUSER_LOCAL="$(id -un)"
  PGPORT_LOCAL="$(python3 - <<'PY'
import socket
with socket.socket() as sock:
    sock.bind(('127.0.0.1',0))
    print(sock.getsockname()[1])
PY
)"
  "$PG_BINDIR/initdb" -D "$PGDATA" --no-locale --auth-local=trust --auth-host=reject --username="$PGUSER_LOCAL" >/dev/null
  "$PG_BINDIR/pg_ctl" -D "$PGDATA" -o "-F -h '' -k $SOCKET -p $PGPORT_LOCAL" -l "$BASE/postgres.log" -w start >/dev/null
  export PGHOST="$SOCKET" PGPORT="$PGPORT_LOCAL" PGUSER="$PGUSER_LOCAL"
fi
DB_CREATED=false
cleanup(){
  if [[ "$USE_EXTERNAL" == true ]]; then
    if [[ "$DB_CREATED" == true ]]; then dropdb --if-exists "$DB" >/dev/null 2>&1 || true; fi
  else
    [[ -n "$PGDATA" ]] && "$(pg_config --bindir)/pg_ctl" -D "$PGDATA" -m fast -w stop >/dev/null 2>&1 || true
    [[ -n "$BASE" ]] && rm -rf "$BASE"
  fi
}
trap cleanup EXIT
createdb "$DB"
DB_CREATED=true

psql -X -v ON_ERROR_STOP=1 -d "$DB" -f tests/fixtures/admin_inventory_order_scratch_setup.sql
for migration in \
  20261203210705_sandbox_revoke_internal_table_grants_20261203.sql \
  20261203210934_sandbox_admin_core_relations.sql \
  20261203210943_sandbox_admin_suppliers_expenses.sql \
  20261203211050_sandbox_financial_cost_profiles.sql \
  20261203211100_sandbox_admin_sales_archive.sql \
  20261203211114_sandbox_admin_history_archive.sql \
  20261203211206_sandbox_admin_inventory_rpcs.sql \
  20261203211316_sandbox_admin_cod_order_status_rpc.sql \
  20261203211533_sandbox_admin_financial_rpc_acl_fix_20261203.sql \
  20261203211641_sandbox_expenses_supplier_policy_and_trigger_acl.sql \
  20261203211650_sandbox_admin_trigger_helper_acl_fix_20261203.sql \
  20261203211806_sandbox_optimize_rls_initplans.sql \
  20261203223316_sandbox_inventory_variant_replay_motive_fix.sql; do
  echo "-- applying $migration to disposable PostgreSQL 17 database $DB --"
  psql -X -v ON_ERROR_STOP=1 -d "$DB" -f "supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/$migration"
done
echo "-- applying production web_orders direct-write ACL migration to disposable PostgreSQL 17 database $DB --"
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f supabase/migrations/20261218111500_revoke_direct_web_orders_mutation.sql
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f tests/admin_inventory_order_rpcs_scratch_regression.sql

# Race two authenticated RPC requests against one synthetic order. Both target
# the same status; row-locking must convert its reference and ledger only once.
PIDS=()
for n in 1 2; do
  psql -X -A -t -v ON_ERROR_STOP=1 -d "$DB" >"${BASE:-/tmp}/race_${DB}_$n.out" <<SQL &
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SELECT pg_sleep(0.15);
SELECT public.admin_update_web_order_status_secure('30000000-0000-4000-8000-000000000003','confirmado');
COMMIT;
SQL
  PIDS+=("$!")
done
for pid in "${PIDS[@]}"; do wait "$pid"; done
psql -X -v ON_ERROR_STOP=1 -d "$DB" <<'SQL'
DO $race$
DECLARE v_count integer;
BEGIN
  IF (SELECT status FROM public.web_orders WHERE id='30000000-0000-4000-8000-000000000003')<>'confirmado'
     OR (SELECT inventory_state FROM public.web_orders WHERE id='30000000-0000-4000-8000-000000000003')<>'converted' THEN
    RAISE EXCEPTION 'TEST FAILED: carrera COD no dejó el estado final confirmado/converted';
  END IF;
  IF (SELECT quantity FROM public.products WHERE id='10000000-0000-4000-8000-000000000007')<>3 THEN
    RAISE EXCEPTION 'TEST FAILED: carrera COD descontó cero o más de una vez';
  END IF;
  IF (SELECT status FROM public.inventory_reservations WHERE id='20000000-0000-4000-8000-000000000006')<>'CONVERTED' THEN
    RAISE EXCEPTION 'TEST FAILED: carrera COD no convirtió la reserva';
  END IF;
  SELECT count(*) INTO v_count FROM public.inventory_movements
   WHERE motive='Pedido contraentrega confirmado TEST-COD-RACE';
  IF v_count<>1 THEN RAISE EXCEPTION 'TEST FAILED: carrera produjo % movimientos COD',v_count; END IF;
END;
$race$;
SQL
rm -f "${BASE:-/tmp}/race_${DB}_1.out" "${BASE:-/tmp}/race_${DB}_2.out"
printf 'PASS: PostgreSQL 17 scratch temporal; 13 migraciones Sandbox; pruebas funcionales, ACL, RLS, replay, reservas, variantes, archivo, COD y carrera concurrente; base descartable eliminada.\n'
