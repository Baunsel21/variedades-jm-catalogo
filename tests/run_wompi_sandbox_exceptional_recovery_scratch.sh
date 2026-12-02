#!/usr/bin/env bash
# Disposable PostgreSQL 17 regression for the Sandbox-only exceptional Wompi recovery.
# Loopback/local only; never connects to Supabase or Wompi.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
MIGRATION=supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261129210613_sandbox_wompi_exceptional_approved_recovery_20261129.sql
if ! command -v psql >/dev/null 2>&1; then echo "FAIL: se requiere psql para PostgreSQL 17 aislado." >&2; exit 2; fi
DB="sirevya_sbx_exc_recovery_${RANDOM}_$$_$(date +%s)"
if [[ -n "${SCRATCH_PGHOST:-}" ]]; then
  case "$SCRATCH_PGHOST" in 127.0.0.1|localhost|::1) ;; *) echo "FAIL: SCRATCH_PGHOST solo puede ser loopback." >&2; exit 2 ;; esac
  PGHOST="$SCRATCH_PGHOST"; PGPORT="${SCRATCH_PGPORT:-5432}"; PGUSER="${SCRATCH_PGUSER:-postgres}"; PGPASSWORD="${SCRATCH_PGPASSWORD:-}"
  export PGHOST PGPORT PGUSER PGPASSWORD
  db_psql(){ psql -X -v ON_ERROR_STOP=1 "$@"; }
  db_create(){ psql -X -v ON_ERROR_STOP=1 -d postgres -c "CREATE DATABASE \"$DB\"" >/dev/null; }
  db_drop(){ psql -X -v ON_ERROR_STOP=1 -d postgres -c "DROP DATABASE IF EXISTS \"$DB\"" >/dev/null 2>&1 || true; }
else
  if ! command -v pg_lsclusters >/dev/null 2>&1; then echo "FAIL: configure PostgreSQL 17 local o SCRATCH_PGHOST loopback." >&2; exit 2; fi
  port="$(pg_lsclusters --no-header | awk '$1==17 && $4=="online" { print $3; exit }')"
  if [[ -z "$port" ]]; then echo "FAIL: no hay clúster PostgreSQL 17 local en línea." >&2; exit 2; fi
  db_psql(){ sudo -u postgres psql -X -v ON_ERROR_STOP=1 -p "$port" "$@"; }
  db_create(){ sudo -u postgres createdb -p "$port" "$DB"; }
  db_drop(){ sudo -u postgres dropdb -p "$port" --if-exists "$DB" >/dev/null 2>&1 || true; }
fi
cleanup(){ db_drop; }
trap cleanup EXIT
db_create
major="$(db_psql -d postgres -A -t -c "SELECT current_setting('server_version_num')::integer / 10000;")"
if [[ "$major" != 17 ]]; then echo "FAIL: PostgreSQL 17 requerido; detectado $major." >&2; exit 2; fi
run_sql(){ local file="$1" log; log="$(mktemp)"; if ! db_psql -d "$DB" -f "$file" >"$log" 2>&1; then cat "$log" >&2; rm -f "$log"; exit 1; fi; rm -f "$log"; }

run_sql tests/fixtures/wompi_sandbox_exceptional_recovery_schema.sql
run_sql "$MIGRATION"
run_sql "$MIGRATION"   # repeatable: second application must succeed without duplicating objects
run_sql tests/wompi_sandbox_exceptional_recovery_assertions.sql

# Runtime EXECUTE denial for anon/authenticated.
for role in anon authenticated; do
  log="$(mktemp)"
  if db_psql -d "$DB" >"$log" 2>&1 <<SQL
SET ROLE $role;
SELECT public.recover_storefront_wompi_exceptional_approved_sandbox('SBXTX-1','SBX-00000000000000000000000000000000','{}'::jsonb,'00000000-0000-4000-8000-0000000000ad');
SQL
  then cat "$log" >&2; rm -f "$log"; echo "FAIL: $role executed the recovery RPC." >&2; exit 1; fi
  grep -Fq 'permission denied for function recover_storefront_wompi_exceptional_approved_sandbox' "$log" || { cat "$log" >&2; rm -f "$log"; echo "FAIL: $role denial was not EXECUTE ACL." >&2; exit 1; }
  rm -f "$log"
  log="$(mktemp)"
  if db_psql -d "$DB" -c "SET ROLE $role; SELECT count(*) FROM public.sandbox_wompi_exceptional_recovery_audit;" >"$log" 2>&1; then
    cat "$log" >&2; rm -f "$log"; echo "FAIL: $role read the audit table." >&2; exit 1; fi
  rm -f "$log"
done

# Two concurrent recoveries of the same order: exactly one converts, the other is an idempotent replay.
sql="SET ROLE service_role; SELECT test.recover(40)->>'code';"
t1="$(mktemp)"; t2="$(mktemp)"
db_psql -A -t -d "$DB" -c "$sql" >"$t1" & p1=$!
db_psql -A -t -d "$DB" -c "$sql" >"$t2" & p2=$!
wait "$p1"; wait "$p2"
codes="$(cat "$t1" "$t2" | grep -E '^SBX_EXC_' | sort | tr '\n' ' ')"
rm -f "$t1" "$t2"
if [[ "$codes" != "SBX_EXC_ALREADY_PROCESSED SBX_EXC_RECOVERED " ]]; then echo "FAIL: concurrent codes were: $codes" >&2; exit 1; fi
state="$(db_psql -A -t -d "$DB" -c "SELECT (SELECT quantity FROM public.products WHERE id=c.product_id)||'|'||(SELECT count(*) FROM public.inventory_reservations WHERE reference=c.ref AND status='CONVERTED')||'|'||(SELECT count(*) FROM public.orders WHERE reference=c.ref)||'|'||(SELECT count(*) FROM public.sandbox_wompi_exceptional_recovery_audit WHERE order_reference=c.ref AND outcome='RECOVERED') FROM test.cases c WHERE n=40;")"
if [[ "$state" != "7|1|1|1" ]]; then echo "FAIL: concurrent state $state (expected stock 7, 1 converted, 1 order, 1 recovery)." >&2; exit 1; fi

# Fail closed on a non-Sandbox target (inbox not restricted to environment='test').
db_psql -d "$DB" -q -c "ALTER TABLE public.storefront_wompi_webhook_inbox DROP CONSTRAINT storefront_wompi_webhook_inbox_environment_ck; ALTER TABLE public.storefront_wompi_webhook_inbox ADD CONSTRAINT storefront_wompi_webhook_inbox_environment_ck CHECK (environment = ANY (ARRAY['prod','test']));"
log="$(mktemp)"
if db_psql -d "$DB" -f "$MIGRATION" >"$log" 2>&1; then cat "$log" >&2; rm -f "$log"; echo "FAIL: migration accepted a non-Sandbox target." >&2; exit 1; fi
grep -Fq 'Sandbox-only migration refused' "$log" || { cat "$log" >&2; rm -f "$log"; echo "FAIL: migration did not fail on its Sandbox marker." >&2; exit 1; }
rm -f "$log"

printf 'PASS: PostgreSQL 17 disposable DB; Sandbox exceptional APPROVED recovery: valid recovery, idempotent replays, provider/order/attempt/reservation/variant/stock/coupon/reuse/inbox/ledger rejections with audit evidence, rollback, ACLs, concurrency, finalizer/cleanup/release compatibility, repeatable migration and Sandbox guard. DB dropped; no Supabase/Wompi connections.\n'
