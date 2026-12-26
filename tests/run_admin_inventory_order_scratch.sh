#!/usr/bin/env bash
set -Eeuo pipefail
TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$TESTS_DIR/.." && pwd)"
cd "$ROOT"
DB="sirevya_admin_inventory_scratch_${GITHUB_RUN_ID:-local}_${GITHUB_RUN_ATTEMPT:-0}_$$"
if [[ "${GITHUB_ACTIONS:-}" == true && "${CI:-}" == true ]]; then
  source "$TESTS_DIR/postgres17_ci_scratch_database.sh"
  scratch_pg_install_exit_trap
  scratch_pg_initialize 17
  BASE="$SCRATCH_PG_BASE"
  scratch_pg_create_database "$DB"
else
  source "$TESTS_DIR/scratch_postgres_isolation.sh"
  scratch_pg_install_exit_trap
  scratch_pg_initialize 17
  BASE="$SCRATCH_PG_BASE"
  scratch_pg_create_database "$DB"
fi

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
printf 'PASS: PostgreSQL 17 scratch temporal; 13 migraciones Sandbox; pruebas funcionales, ACL, RLS, replay, reservas, variantes, archivo, COD y carrera concurrente; limpieza de base y archivos en trap EXIT.\n'
