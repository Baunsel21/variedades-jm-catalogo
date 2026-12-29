#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
if [[ "$(id -u)" -eq 0 ]]; then
  echo 'FAIL: ejecuta el scratch como usuario no root; el clúster scratch no debe inicializarse como root.' >&2
  exit 2
fi
source "$ROOT/tests/scratch_postgres_isolation.sh"
scratch_pg_reject_inherited_database_environment
scratch_pg_install_exit_trap

PG_LOCALE="$(locale -a 2>/dev/null | awk 'tolower($0)=="en_us.utf8" || tolower($0)=="en_us.utf-8" {print; exit}')"
if [[ -z "$PG_LOCALE" ]]; then
  PG_LOCALE="$(locale -a 2>/dev/null | awk 'tolower($0)=="c.utf8" || tolower($0)=="c.utf-8" {print; exit}')"
fi
[[ -n "$PG_LOCALE" ]] || { echo 'FAIL: se requiere una locale UTF-8 instalada (en_US.UTF-8 o C.UTF-8); no se usará --no-locale.' >&2; exit 2; }
PG_LOCALE_CHARMAP="$(LC_ALL="$PG_LOCALE" locale charmap 2>/dev/null || true)"
[[ "$PG_LOCALE_CHARMAP" == 'UTF-8' || "$PG_LOCALE_CHARMAP" == 'UTF8' ]] || {
  echo "FAIL: la locale de scratch $PG_LOCALE no usa UTF-8 (charmap=$PG_LOCALE_CHARMAP)." >&2
  exit 2
}
scratch_pg_initialize 17 "$PG_LOCALE"

DB="sirevya_sales_history_scratch"
scratch_pg_create_database "$DB"
DB_PSQL=(psql --dbname "$DB")
printf 'SHOW server_version: %s (locale: %s; base: %s; socket: %s)\n' "$SCRATCH_PG_VERSION" "$PG_LOCALE" "$DB" "$SCRATCH_PG_SOCKET"
printf 'SQL 1/3: tests/fixtures/admin_sales_history_rpc_scratch_setup.sql\n'
"${DB_PSQL[@]}" -f tests/fixtures/admin_sales_history_rpc_scratch_setup.sql
printf 'SQL 2/3: supabase/migrations/20261224143300_admin_list_sales_history_paged.sql\n'
"${DB_PSQL[@]}" -f supabase/migrations/20261224143300_admin_list_sales_history_paged.sql
printf 'SQL 3/5: supabase/migrations/20261229062118_harden_sales_history_helper_search_path.sql\n'
"${DB_PSQL[@]}" -f supabase/migrations/20261229062118_harden_sales_history_helper_search_path.sql
printf 'SQL 4/5: tests/admin_sales_history_helper_search_path_regression.sql\n'
"${DB_PSQL[@]}" -f tests/admin_sales_history_helper_search_path_regression.sql
printf 'SQL 5/5: tests/admin_sales_history_rpc_scratch_regression.sql\n'
"${DB_PSQL[@]}" -f tests/admin_sales_history_rpc_scratch_regression.sql
printf 'PASS: RPC del historial verificada con datos sintéticos en PostgreSQL 17 nativo temporal.\n'

SCRATCH_BASE_FINAL="$SCRATCH_PG_BASE"
trap - EXIT
scratch_pg_cleanup
[[ ! -e "$SCRATCH_BASE_FINAL" ]] || { echo 'FAIL: quedaron archivos del cluster sales history scratch.' >&2; exit 1; }
echo 'PASS: cluster, base de datos y temporales del historial eliminados.'
