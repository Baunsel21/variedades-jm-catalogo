#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source "$ROOT/tests/postgres17_ci_scratch_database.sh"
scratch_pg_install_exit_trap
scratch_pg_initialize 17
DB="sirevya_cod_city_guard_${GITHUB_RUN_ID}_${GITHUB_RUN_ATTEMPT}_$$"
scratch_pg_create_database "$DB"
db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }
major="$(db_psql -d postgres -A -t -c "SELECT current_setting('server_version_num')::integer / 10000;")"
[[ "$major" == 17 ]] || { echo "FAIL: PostgreSQL 17 requerido; detectado $major." >&2; exit 2; }
db_psql -d "$DB" -q -f tests/fixtures/wompi_sandbox_pr136_scratch_schema.sql >/tmp/cod_guard_schema.log 2>&1 || { cat /tmp/cod_guard_schema.log >&2; exit 1; }
# Doble aplicación: idempotente.
db_psql -d "$DB" -q -f supabase/migrations/20261229181537_cod_cali_idempotent_city_guard_20261229.sql >/tmp/cod_guard_apply1.log 2>&1 || { cat /tmp/cod_guard_apply1.log >&2; exit 1; }
db_psql -d "$DB" -q -f supabase/migrations/20261229181537_cod_cali_idempotent_city_guard_20261229.sql >/tmp/cod_guard_apply2.log 2>&1 || { cat /tmp/cod_guard_apply2.log >&2; exit 1; }
db_psql -d "$DB" -f tests/cod_cali_server_guard_proposal_scratch.sql
# md5 esperado = md5 del cuerpo instalado de create_contra_delivery_order_unpriced_20261015 con replay idempotente antes del guard.
expected="$(node -e "const c=require('crypto'),f=require('fs');const s=f.readFileSync('supabase/migrations/20261229181537_cod_cali_idempotent_city_guard_20261229.sql','utf8');const i=s.indexOf('\$function\$')+10,k=s.indexOf('\$function\$',i);process.stdout.write(c.createHash('md5').update(s.slice(i,k)).digest('hex'))")"
actual="$(db_psql -d "$DB" -At -c "select md5(prosrc) from pg_proc where pronamespace='public'::regnamespace and proname='create_contra_delivery_order_unpriced_20261015'")"
[[ "$expected" == "$actual" ]] || { echo "FAIL: md5 instalado $actual <> propuesta $expected" >&2; exit 1; }
echo "PASS: md5 instalado coincide con la migración ($actual)."
