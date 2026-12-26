#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source "$ROOT/tests/postgres17_ci_scratch_database.sh"
scratch_pg_install_exit_trap
scratch_pg_initialize 17
DB="sirevya_sandbox_pr136_${GITHUB_RUN_ID}_${GITHUB_RUN_ATTEMPT}_$$"
scratch_pg_create_database "$DB"
db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }

major="$(db_psql -d postgres -A -t -c "SELECT current_setting('server_version_num')::integer / 10000;")"
if [[ "$major" != 17 ]]; then echo "FAIL: PostgreSQL 17 requerido; detectado $major." >&2; exit 2; fi
run_sql(){ local file="$1" log="$2"; if ! db_psql -d "$DB" -f "$file" >"$log" 2>&1; then cat "$log" >&2; exit 1; fi; }
run_sql tests/fixtures/wompi_sandbox_pr136_scratch_schema.sql /tmp/wompi_sandbox_pr136_schema.log
run_sql tests/fixtures/wompi_sandbox_pr136_request_fencing_baseline.sql /tmp/wompi_sandbox_pr136_fencing_baseline.log
run_sql supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129015108_20261129100000_sandbox_wompi_return_state_read_rpc.sql /tmp/wompi_sandbox_pr136_return_migration.log
run_sql supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129015111_20261129100100_sandbox_wompi_checkout_approved_guard.sql /tmp/wompi_sandbox_pr136_guard_migration.log
run_sql supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129015113_20261129100200_sandbox_wompi_terminal_retry_original_reservation.sql /tmp/wompi_sandbox_pr136_retry_migration.log
run_sql tests/fixtures/wompi_sandbox_pr136_scratch_data.sql /tmp/wompi_sandbox_pr136_data.log
run_sql supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261201011707_20261201010100_sandbox_wompi_resume_same_10m_reservation.sql /tmp/wompi_sandbox_pr136_resume_same_10m.log
run_sql tests/wompi_sandbox_pr136_return_state_assertions.sql /tmp/wompi_sandbox_pr136_return_assertions.log
run_sql tests/wompi_sandbox_pr136_extra_assertions.sql /tmp/wompi_sandbox_pr136_extra_assertions.log

# Explicit runtime privilege denials for both read-only RPCs.
for spec in "read_storefront_wompi_return_state|SELECT public.read_storefront_wompi_return_state('90000000-0000-4000-8000-000000000001'::uuid,'JMRES-SCRATCH-RETURN-STATE-0001','SW-90000000000040008000000000000001',repeat('0',64));" \
            "list_wompi_checkout_guard_orders_for_phone|SELECT public.list_wompi_checkout_guard_orders_for_phone('0000000005');"; do
  function_name="${spec%%|*}"; sql="${spec#*|}"
  for role in anon authenticated; do
    log="$(mktemp)"
    if db_psql -d "$DB" >"$log" 2>&1 <<SQL
SET ROLE $role;
$sql
SQL
    then cat "$log" >&2; rm -f "$log"; echo "FAIL: $role executed $function_name." >&2; exit 1; fi
    if ! grep -Fq "permission denied for function $function_name" "$log"; then cat "$log" >&2; rm -f "$log"; echo "FAIL: $role denial was not EXECUTE ACL for $function_name." >&2; exit 1; fi
    rm -f "$log"
  done
done

# Seed only the synthetic product/cart needed by the retry RPC regression.
run_sql tests/fixtures/wompi_sandbox_pr136_retry_seed.sql /tmp/wompi_sandbox_pr136_retry_seed.log
run_sql tests/wompi_sandbox_pr136_terminal_retry_assertions.sql /tmp/wompi_sandbox_pr136_retry_assertions.log

# Apply the already-installed Sandbox-only recovery layers in their exact remote version order.
run_sql supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261201024901_sandbox_wompi_approved_guard_projection.sql /tmp/wompi_sandbox_pr136_manual_migration_1.log
run_sql supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261201055911_20261201055000_sandbox_wompi_enforce_original_600s_reservation.sql /tmp/wompi_sandbox_pr136_manual_migration_2.log
run_sql supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261202061458_20261202120000_sandbox_wompi_admin_recovery_attestation.sql /tmp/wompi_sandbox_pr136_manual_migration_3.log
run_sql supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261202061549_20261202120100_sandbox_wompi_ambiguous_expiry_lock_guard.sql /tmp/wompi_sandbox_pr136_manual_migration_4.log
run_sql supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261202061633_20261202120200_sandbox_wompi_manual_retry_return_state.sql /tmp/wompi_sandbox_pr136_manual_migration_5.log
run_sql supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261202110931_sandbox_wompi_manual_retry_preserve_original_600s_reservation.sql /tmp/wompi_sandbox_pr136_manual_migration_6.log
run_sql supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261214011005_sandbox_wompi_converted_reservation_original_ttl.sql /tmp/wompi_sandbox_converted_reservation_ttl_migration.log
run_sql tests/wompi_sandbox_converted_reservation_ttl_assertions.sql /tmp/wompi_sandbox_converted_reservation_ttl_assertions.log
run_sql tests/wompi_sandbox_manual_attestation_retry_regression.sql /tmp/wompi_sandbox_manual_attestation_retry.log

# Same request ID started concurrently must converge to one request.
sql="SELECT public.start_storefront_wompi_checkout_request('96000000-0000-4000-8000-000000000096','SCRATCH-SBX-CONCURRENT',repeat('d',64),repeat('e',64),repeat('f',64));"
tmp1="$(mktemp)"; tmp2="$(mktemp)"
db_psql -A -t -d "$DB" -c "$sql" >"$tmp1" & pid1=$!
db_psql -X -A -t -v ON_ERROR_STOP=1 -d "$DB" -c "$sql" >"$tmp2" & pid2=$!
wait "$pid1"; wait "$pid2"
if ! grep -q '"success": true' "$tmp1" || ! grep -q '"success": true' "$tmp2"; then cat "$tmp1" "$tmp2" >&2; exit 1; fi
rows="$(db_psql -X -A -t -v ON_ERROR_STOP=1 -d "$DB" -c "SELECT count(*) FROM public.storefront_wompi_checkout_requests WHERE request_id='96000000-0000-4000-8000-000000000096';")"
rm -f "$tmp1" "$tmp2"
if [[ "$rows" != 1 ]]; then echo "FAIL: concurrent starts created $rows rows." >&2; exit 1; fi

# All three migration files must fail before DDL if the existing RPC lacks Sandbox markers.
db_psql -d "$DB" <<'SQL'
CREATE OR REPLACE FUNCTION public.read_storefront_wompi_return_state(
  p_request_id uuid,p_reference text,p_attempt_reference text,p_customer_phone_hash text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp'
AS $bad$ SELECT '{}'::jsonb $bad$;
SQL
for migration in \
  supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129015108_20261129100000_sandbox_wompi_return_state_read_rpc.sql \
  supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129015111_20261129100100_sandbox_wompi_checkout_approved_guard.sql \
  supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129015113_20261129100200_sandbox_wompi_terminal_retry_original_reservation.sql; do
  log="$(mktemp)"
  if db_psql -d "$DB" -f "$migration" >"$log" 2>&1; then cat "$log" >&2; rm -f "$log"; echo "FAIL: $migration accepted a non-Sandbox target." >&2; exit 1; fi
  if ! grep -Fq 'Sandbox-only migration refused' "$log"; then cat "$log" >&2; rm -f "$log"; echo "FAIL: $migration did not fail on its Sandbox marker check." >&2; exit 1; fi
  rm -f "$log"
done

printf 'PASS: PostgreSQL 17 disposable local/loopback DB; three Sandbox migrations; Sandbox SBX+legacy references, expiry, APPROVED/APPROVED_LATE, retry/original 600s reservation, 15-minute grace, no duplicate order/attempt/hold/inventory, role ACLs, concurrency, and fail-closed markers. DB dropped on exit; no Supabase/Wompi connections.\n'
