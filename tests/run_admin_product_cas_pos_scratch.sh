#!/usr/bin/env bash
set -euo pipefail

source "$(dirname "$0")/scratch_postgres_isolation.sh"
scratch_pg_install_exit_trap
scratch_pg_initialize 17
scratch_pg_create_database sirevya_admin_cas_pos_scratch

printf '%s\n' '--- PostgreSQL version (must be 17) ---'
psql -d "$SCRATCH_PG_DATABASE" -c 'SHOW server_version'
printf '%s\n' '--- Synthetic fixture ---'
psql -d "$SCRATCH_PG_DATABASE" -f tests/fixtures/admin_product_cas_pos_scratch_setup.sql
printf '%s\n' '--- Local migration under test ---'
psql -d "$SCRATCH_PG_DATABASE" -f supabase/migrations/20261229221608_20261227010100_admin_product_compare_and_swap_pos_idempotency.sql
printf '%s\n' '--- SQL regression ---'
psql -d "$SCRATCH_PG_DATABASE" -f tests/admin_product_cas_pos_scratch_regression.sql

ledger_left="$(psql -A -t -d "$SCRATCH_PG_DATABASE" -c "SELECT count(*) FROM sirevya_private.admin_pos_sale_requests WHERE request_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc'")"
[[ "$ledger_left" == '0' ]] || { printf 'FAIL: un fallo de stock dejó la clave bloqueada en el libro (%s)\n' "$ledger_left" >&2; exit 1; }
printf '%s\n' 'PASS: un fallo de stock libera la clave de idempotencia.'
printf '%s\n' '--- Concurrent duplicate POS request ---'
psql -d "$SCRATCH_PG_DATABASE" -c "INSERT INTO public.products(id,user_id,code,name,category,quantity,sale_price) VALUES ('22222222-2222-4222-8222-222222222222','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','TEST-002','POS concurrente sintético','Pruebas',1,25000)"
first_sql="BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; SELECT public.admin_register_inventory_sale_idempotent('ffffffff-ffff-4fff-8fff-ffffffffffff','22222222-2222-4222-8222-222222222222',1,current_date,'',''); SELECT pg_sleep(1); COMMIT;"
second_sql="BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; SELECT public.admin_register_inventory_sale_idempotent('ffffffff-ffff-4fff-8fff-ffffffffffff','22222222-2222-4222-8222-222222222222',1,current_date,'',''); COMMIT;"
psql -A -t -d "$SCRATCH_PG_DATABASE" -c "$first_sql" > "$SCRATCH_PG_BASE/pos-first.log" & first_pid=$!
sleep 0.15
psql -A -t -d "$SCRATCH_PG_DATABASE" -c "$second_sql" > "$SCRATCH_PG_BASE/pos-second.log" & second_pid=$!
wait "$first_pid"
wait "$second_pid"
# Comparación en bash puro para funcionar también en imágenes sin Python (postgres:17).
json_rows() {
  grep -E '^\{' "$1" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//' || true
}
first_json="$(json_rows "$SCRATCH_PG_BASE/pos-first.log")"
second_json="$(json_rows "$SCRATCH_PG_BASE/pos-second.log")"
if [[ "$(printf '%s\n' "$first_json" | grep -c .)" != 1 || "$(printf '%s\n' "$second_json" | grep -c .)" != 1 ]]; then
  printf 'FAIL: se esperaba un único resultado JSON por sesión concurrente; first=%s second=%s\n' "$first_json" "$second_json" >&2
  exit 1
fi
if [[ "$first_json" != "$second_json" || "$first_json" != *'"success": true'* ]]; then
  printf 'FAIL: resultados concurrentes no fueron idénticos y exitosos: %s / %s\n' "$first_json" "$second_json" >&2
  exit 1
fi
printf 'PASS concurrent request_id: respuesta idéntica %s\n' "$first_json"
stock_and_sales="$(psql -A -t -d "$SCRATCH_PG_DATABASE" -c "SELECT (SELECT count(*) FROM public.sales WHERE product_id='22222222-2222-4222-8222-222222222222')::text||'|'||(SELECT quantity::text FROM public.products WHERE id='22222222-2222-4222-8222-222222222222')")"
[[ "$stock_and_sales" == '1|0' ]] || { printf 'FAIL: la venta concurrente debía crear una sola fila y descontar una unidad; observado %s\n' "$stock_and_sales" >&2; exit 1; }
printf 'PASS: dos sesiones concurrentes produjeron una venta POS y quantity=0 (observado %s).\n' "$stock_and_sales"

# Variante Sandbox: la RPC canónica ya recibe p_request_id (6 argumentos).
scratch_pg_create_database sirevya_admin_pos_request_id_scratch
printf '%s\n' '--- Synthetic fixture (canonical 6-arg signature) ---'
psql -d "$SCRATCH_PG_DATABASE" -f tests/fixtures/admin_pos_sale_secure_request_id_scratch_setup.sql
printf '%s\n' '--- Local migration under test (6-arg environment) ---'
psql -d "$SCRATCH_PG_DATABASE" -f supabase/migrations/20261229221608_20261227010100_admin_product_compare_and_swap_pos_idempotency.sql
printf '%s\n' '--- SQL regression (6-arg dispatch) ---'
psql -d "$SCRATCH_PG_DATABASE" -f tests/admin_pos_sale_secure_request_id_scratch_regression.sql
ledger_6="$(psql -A -t -d "$SCRATCH_PG_DATABASE" -c "SELECT count(*) FROM sirevya_private.admin_pos_sale_requests WHERE request_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc'")"
ledger_6_ok="$(psql -A -t -d "$SCRATCH_PG_DATABASE" -c "SELECT count(*)||'|'||coalesce(bool_and(result->>'success'='true'),false)::text FROM sirevya_private.admin_pos_sale_requests WHERE request_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc'")"
[[ "$ledger_6_ok" == '1|true' ]] || { printf 'FAIL: estado inesperado del libro 6-arg tras el fallo (%s)\n' "$ledger_6_ok" >&2; exit 1; }
printf '%s\n' 'PASS: 6-arg libera la clave tras un fallo y reevalúa el reintento.'
