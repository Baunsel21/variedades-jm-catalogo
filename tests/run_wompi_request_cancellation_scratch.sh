#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
if ! command -v psql >/dev/null 2>&1; then
  echo "FAIL: se requiere el cliente psql." >&2
  exit 2
fi
DB="sirevya_wompi_request_scratch_${RANDOM}_$(date +%s)"
if [[ -n "${SCRATCH_PGHOST:-}" ]]; then
  PGHOST="$SCRATCH_PGHOST"; PGPORT="${SCRATCH_PGPORT:-5432}"; PGUSER="${SCRATCH_PGUSER:-postgres}"
  export PGHOST PGPORT PGUSER PGPASSWORD="${SCRATCH_PGPASSWORD:-}"
  db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }
  db_create() { psql -X -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE \"$DB\""; }
  db_drop() { psql -X -v ON_ERROR_STOP=1 -d postgres -c "DROP DATABASE IF EXISTS \"$DB\"" >/dev/null 2>&1 || true; }
else
  if ! command -v pg_lsclusters >/dev/null 2>&1; then echo "FAIL: se requiere PostgreSQL local 17 o SCRATCH_PGHOST." >&2; exit 2; fi
  port="$(pg_lsclusters --no-header | awk '$1==17 && $4=="online" { print $3; exit }')"
  if [[ -z "$port" ]]; then echo "FAIL: no hay clúster PostgreSQL 17 local online." >&2; exit 2; fi
  db_psql() { sudo -u postgres psql -X -v ON_ERROR_STOP=1 -p "$port" "$@"; }
  db_create() { sudo -u postgres createdb -p "$port" "$DB"; }
  db_drop() { sudo -u postgres dropdb -p "$port" --if-exists "$DB" >/dev/null 2>&1 || true; }
fi
cleanup() { db_drop; }
trap cleanup EXIT
db_create
db_psql -d "$DB" -f tests/wompi_request_cancellation_scratch_setup.sql >/tmp/sirevya_wompi_prod_rpc_setup.log 2>&1 || { tail -100 /tmp/sirevya_wompi_prod_rpc_setup.log; exit 1; }
db_psql -d "$DB" -f supabase/migrations/20261116070000_wompi_request_cancellation_manual_recovery.sql >/tmp/sirevya_wompi_candidate_migration.log 2>&1 || { tail -120 /tmp/sirevya_wompi_candidate_migration.log; exit 1; }
db_psql -d "$DB" -f supabase/migrations/20261128192534_fix_cod_coupon_original_subtotal_column.sql >/tmp/sirevya_cod_coupon_fix.log 2>&1 || { tail -100 /tmp/sirevya_cod_coupon_fix.log; exit 1; }
db_psql -d "$DB" -f supabase/migrations/20261128204500_wompi_production_return_state_read_rpc.sql >/tmp/sirevya_wompi_return_state_rpc.log 2>&1 || { tail -120 /tmp/sirevya_wompi_return_state_rpc.log; exit 1; }
db_psql -d "$DB" -f supabase/migrations/20261128235500_wompi_checkout_approved_guard.sql >/tmp/sirevya_wompi_approved_checkout_guard.log 2>&1 || { tail -80 /tmp/sirevya_wompi_approved_checkout_guard.log; exit 1; }
db_psql -d "$DB" -f supabase/migrations/20261128235600_wompi_terminal_retry_original_reservation.sql >/tmp/sirevya_wompi_terminal_retry_migration.log 2>&1 || { tail -140 /tmp/sirevya_wompi_terminal_retry_migration.log; exit 1; }
db_psql -d "$DB" -f supabase/migrations/20261201010000_wompi_resume_same_10m_reservation.sql >/tmp/sirevya_wompi_resume_same_reservation.log 2>&1 || { tail -140 /tmp/sirevya_wompi_resume_same_reservation.log; exit 1; }
db_psql -d "$DB" -f tests/fixtures/wompi_production_return_state_rpc_scratch_data.sql
db_psql -d "$DB" -f tests/wompi_production_return_state_rpc_scratch_assertions.sql
db_psql -d "$DB" -f tests/wompi_request_cancellation_scratch_regression.sql

# Two simultaneous starts with one UUID must converge on the same request row.
tmp1="$(mktemp)"; tmp2="$(mktemp)"
sql="SELECT public.start_storefront_wompi_checkout_request('40000000-0000-4000-8000-000000000004','SCRATCH-CONCURRENT',repeat('d',64),repeat('e',64),repeat('f',64));"
db_psql -A -t -d "$DB" -c "$sql" >"$tmp1" & pid1=$!
db_psql -X -A -t -v ON_ERROR_STOP=1 -d "$DB" -c "$sql" >"$tmp2" & pid2=$!
wait "$pid1"; wait "$pid2"
if ! grep -q '"success": true' "$tmp1" || ! grep -q '"success": true' "$tmp2"; then cat "$tmp1" "$tmp2" >&2; exit 1; fi
rows="$(db_psql -X -A -t -v ON_ERROR_STOP=1 -d "$DB" -c "SELECT count(*) FROM public.storefront_wompi_checkout_requests WHERE request_id='40000000-0000-4000-8000-000000000004';")"
rm -f "$tmp1" "$tmp2"
if [[ "$rows" != "1" ]]; then echo "FAIL: concurrent starts created $rows rows." >&2; exit 1; fi

# Serialize two begin_attempts and two publishes; only one attempt/session may be exposed.
publish_req="50000000-0000-4000-8000-000000000005"
publish_ref="SCRATCH-CONCURRENT-PUBLISH"
before_qty="$(db_psql -X -A -t -v ON_ERROR_STOP=1 -d "$DB" -c "SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111';")"
fixture="$(db_psql -X -A -t -v ON_ERROR_STOP=1 -d "$DB" -c "SELECT public.scratch_start_and_prepare('$publish_req','$publish_ref','3000000005',true);")"
if ! grep -q '"success": true' <<<"$fixture"; then echo "FAIL: unable to prepare synthetic concurrent publish fixture: $fixture" >&2; exit 1; fi
begin_sql="SELECT public.advance_storefront_wompi_checkout_request('$publish_req',(SELECT snapshot_hash FROM public.storefront_wompi_checkout_requests WHERE request_id='$publish_req'),'begin_attempt','{}'::jsonb);"
tmpb1="$(mktemp)"; tmpb2="$(mktemp)"
db_psql -X -A -t -v ON_ERROR_STOP=1 -d "$DB" -c "$begin_sql" >"$tmpb1" & pidb1=$!
db_psql -X -A -t -v ON_ERROR_STOP=1 -d "$DB" -c "$begin_sql" >"$tmpb2" & pidb2=$!
wait "$pidb1"; wait "$pidb2"
begin_results="$(cat "$tmpb1" "$tmpb2")"; rm -f "$tmpb1" "$tmpb2"
attempt_count="$(db_psql -X -A -t -v ON_ERROR_STOP=1 -d "$DB" -c "SELECT count(*) FROM public.storefront_wompi_payment_attempts WHERE order_reference='$publish_ref';")"
if [[ "$(grep -o '"success": true' <<<"$begin_results" | wc -l)" != "2" || "$attempt_count" != "1" ]]; then echo "FAIL: concurrent begin_attempt did not converge to one attempt." >&2; exit 1; fi
publish_sql="SELECT public.publish_storefront_wompi_checkout_request('$publish_req',(SELECT snapshot_hash FROM public.storefront_wompi_checkout_requests WHERE request_id='$publish_req'),(SELECT attempt_reference FROM public.storefront_wompi_checkout_requests WHERE request_id='$publish_req'),200000,(SELECT expires_at FROM public.storefront_wompi_checkout_requests WHERE request_id='$publish_req'));"
tmp3="$(mktemp)"; tmp4="$(mktemp)"
db_psql -X -A -t -v ON_ERROR_STOP=1 -d "$DB" -c "$publish_sql" >"$tmp3" & pid3=$!
db_psql -X -A -t -v ON_ERROR_STOP=1 -d "$DB" -c "$publish_sql" >"$tmp4" & pid4=$!
wait "$pid3"; wait "$pid4"
successes="$(grep -h -o '"success": true' "$tmp3" "$tmp4" | wc -l)"
denials="$(grep -h -o 'WOMPI_REQUEST_ALREADY_PUBLISHED' "$tmp3" "$tmp4" | wc -l)"
rm -f "$tmp3" "$tmp4"
if [[ "$successes" != "1" || "$denials" != "1" ]]; then echo "FAIL: publish fence was not one-shot (success=$successes denial=$denials)." >&2; exit 1; fi
after_qty="$(db_psql -X -A -t -v ON_ERROR_STOP=1 -d "$DB" -c "SELECT quantity FROM public.products WHERE id='11111111-1111-4111-8111-111111111111';")"
final_state="$(db_psql -X -A -t -v ON_ERROR_STOP=1 -d "$DB" -c "SELECT (SELECT state FROM public.storefront_wompi_checkout_requests WHERE request_id='$publish_req')||'|'||(SELECT count(*) FROM public.orders WHERE reference='$publish_ref')||'|'||(SELECT count(*) FROM public.inventory_reservations WHERE reference='$publish_ref' AND lower(status)='active' AND expires_at>now());")"
if [[ "$before_qty" != "$after_qty" || "$final_state" != "published|1|1" ]]; then echo "FAIL: final order/reservation/quantity invariant failed ($final_state, qty=$before_qty/$after_qty)." >&2; exit 1; fi

db_psql -d "$DB" -f tests/wompi_terminal_retry_original_reservation_scratch.sql

printf 'PASS: PostgreSQL 17 scratch; catalog-derived schema; candidate migrations 204500, 235500 and 235600 applied in order; return-state RPC security/read-only/status matrix, terminal deadline, approved guard, audited manual recovery accepted/rejected, original reservation/600-second TTL, 15-minute grace, retries, idempotency and inventory invariants passed; disposable database dropped.\n'
