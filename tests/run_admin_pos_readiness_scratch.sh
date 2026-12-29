#!/usr/bin/env bash
# Regresión POS de preparación: ejecuta la fuente instalada en Producción con versión remota 20261229221608
# sobre dos esquemas sintéticos (firma canónica de 5 argumentos, como Production,
# y de 6 argumentos con p_request_id, como Sandbox) en PostgreSQL 17 aislado.
# Sin Supabase, sin red y sin datos reales. Bash puro (sin Python).
set -euo pipefail

source "$(dirname "$0")/scratch_postgres_isolation.sh"
scratch_pg_install_exit_trap
scratch_pg_initialize 17

MIGRATION=supabase/migrations/20261229221608_20261227010100_admin_product_compare_and_swap_pos_idempotency.sql

fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
q() { psql -A -t -d "$SCRATCH_PG_DATABASE" -c "$1"; }
json_rows() { grep -E '^\{' "$1" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//' || true; }

# Dos ventas distintas (request_id distintos) compitiendo por la última unidad.
# Exactamente una debe confirmarse y la otra fallar por stock; el stock queda en 0.
run_last_unit_race() {
  local db="$1" first_id="$2" second_id="$3"
  local product='44444444-4444-4444-8444-444444444444'
  q "INSERT INTO public.products(id,user_id,code,name,category,quantity,cost_price,sale_price) VALUES ('$product','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','TEST-RACE','Última unidad sintética','Pruebas',1,1000,2000)" >/dev/null
  local a="BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; SELECT public.admin_register_inventory_sale_idempotent('$first_id','$product',1,current_date,'',''); SELECT pg_sleep(0.8); COMMIT;"
  local b="BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; SELECT public.admin_register_inventory_sale_idempotent('$second_id','$product',1,current_date,'',''); COMMIT;"
  psql -A -t -d "$db" -c "$a" > "$SCRATCH_PG_BASE/race-first.log" & local pid1=$!
  sleep 0.15
  psql -A -t -d "$db" -c "$b" > "$SCRATCH_PG_BASE/race-second.log" & local pid2=$!
  wait "$pid1"; wait "$pid2"
  local first second ok_count
  first="$(json_rows "$SCRATCH_PG_BASE/race-first.log")"
  second="$(json_rows "$SCRATCH_PG_BASE/race-second.log")"
  ok_count="$(printf '%s\n%s\n' "$first" "$second" | grep -c '"success": true' || true)"
  [[ "$ok_count" == '1' ]] || fail "la carrera por la última unidad debía confirmar exactamente una venta (first=$first second=$second)"
  printf '%s\n%s\n' "$first" "$second" | grep -q '"success": false' || fail "la venta perdedora debía fallar: $first / $second"
  local state
  state="$(q "SELECT (SELECT count(*) FROM public.sales WHERE product_id='$product')::text||'|'||(SELECT quantity::text FROM public.products WHERE id='$product')")"
  [[ "$state" == '1|0' ]] || fail "la carrera debía dejar 1 venta y stock 0; observado $state"
  printf 'PASS [%s]: dos ventas compitiendo por la última unidad -> %s\n' "$(basename "$db")" "$state"
}

# 1) Firma canónica de 5 argumentos (como Production hoy).
scratch_pg_create_database sirevya_pos_readiness_5arg
psql -d "$SCRATCH_PG_DATABASE" -f tests/fixtures/admin_product_cas_pos_scratch_setup.sql >/dev/null
psql -d "$SCRATCH_PG_DATABASE" -f "$MIGRATION" >/dev/null
psql -d "$SCRATCH_PG_DATABASE" -v mode=5arg -f tests/admin_pos_readiness_scratch_regression.sql
ledger="$(q "SELECT count(*) FROM sirevya_private.admin_pos_sale_requests")"
[[ "$ledger" == '3' ]] || fail "5arg: el libro debía conservar solo las 3 claves confirmadas; observado $ledger"
q "SELECT count(*) FROM sirevya_private.admin_pos_sale_requests WHERE result IS NULL" | grep -qx 0 || fail '5arg: quedó una clave sin resultado (bloqueada)'
run_last_unit_race "$SCRATCH_PG_DATABASE" '5a5a5a5a-5a5a-45a5-85a5-5a5a5a5a5a5a' '5b5b5b5b-5b5b-45b5-85b5-5b5b5b5b5b5b'

# 2) Firma canónica de 6 argumentos con p_request_id (como Sandbox).
scratch_pg_create_database sirevya_pos_readiness_6arg
psql -d "$SCRATCH_PG_DATABASE" -f tests/fixtures/admin_pos_sale_secure_request_id_scratch_setup.sql >/dev/null
psql -d "$SCRATCH_PG_DATABASE" -f "$MIGRATION" >/dev/null
psql -d "$SCRATCH_PG_DATABASE" -v mode=6arg -f tests/admin_pos_readiness_scratch_regression.sql
ledger="$(q "SELECT count(*) FROM sirevya_private.admin_pos_sale_requests")"
[[ "$ledger" == '3' ]] || fail "6arg: el libro debía conservar solo las 3 claves confirmadas; observado $ledger"
q "SELECT count(*) FROM sirevya_private.admin_pos_sale_requests WHERE result IS NULL" | grep -qx 0 || fail '6arg: quedó una clave sin resultado (bloqueada)'
# La RPC canónica de 6 argumentos recibe el mismo request_id (idempotencia nativa).
mismatch="$(q "SELECT count(*) FROM public.sales s JOIN sirevya_private.admin_pos_sale_requests r ON r.request_id=s.operation_key WHERE s.operation_key IS NOT NULL")"
[[ "$mismatch" -ge 2 ]] || fail "6arg: las ventas debían llevar el request_id del cliente (coincidencias=$mismatch)"
run_last_unit_race "$SCRATCH_PG_DATABASE" '6a6a6a6a-6a6a-46a6-86a6-6a6a6a6a6a6a' '6b6b6b6b-6b6b-46b6-86b6-6b6b6b6b6b6b'

printf '%s\n' 'PASS admin_pos_readiness_scratch: migración POS verificada con firmas de 5 y 6 argumentos.'
