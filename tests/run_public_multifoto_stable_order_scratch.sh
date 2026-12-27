#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "\${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
if [[ "$(id -u)" -eq 0 ]]; then echo 'FAIL: ejecuta el scratch como usuario no root.' >&2; exit 2; fi
source "$ROOT/tests/scratch_postgres_isolation.sh"
scratch_pg_reject_inherited_database_environment
scratch_pg_install_exit_trap
PG_LOCALE="$(locale -a 2>/dev/null | awk 'tolower($0)=="en_us.utf8" || tolower($0)=="en_us.utf-8" {print; exit}')"
if [[ -z "$PG_LOCALE" ]]; then PG_LOCALE="$(locale -a 2>/dev/null | awk 'tolower($0)=="c.utf8" || tolower($0)=="c.utf-8" {print; exit}')"; fi
[[ -n "$PG_LOCALE" ]] || { echo 'FAIL: se requiere una locale UTF-8 instalada.' >&2; exit 2; }
PG_LOCALE_CHARMAP="$(LC_ALL="$PG_LOCALE" locale charmap 2>/dev/null || true)"
[[ "$PG_LOCALE_CHARMAP" == 'UTF-8' || "$PG_LOCALE_CHARMAP" == 'UTF8' ]] || { echo "FAIL: locale $PG_LOCALE no UTF-8." >&2; exit 2; }
scratch_pg_initialize 17 "$PG_LOCALE"
for variant in production sandbox; do
 DB="sirevya_multifoto_\${variant}_scratch"; scratch_pg_create_database "$DB"; DB_PSQL=(psql --dbname "$DB")
 if [[ "$variant" == "production" ]]; then
  FIXTURE="tests/fixtures/public_multifoto_production_scratch_setup.sql"
  MIGRATION="supabase/migrations/20261227035000_public_multifoto_stable_order_harden_path.sql"
 else
  FIXTURE="tests/fixtures/public_multifoto_sandbox_scratch_setup.sql"
  MIGRATION="supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261227035001_public_multifoto_stable_order_harden_path.sql"
 fi
 printf '%s\n' "--- PostgreSQL 17 scratch: $variant ---"
 "\${DB_PSQL[@]}" -f "$FIXTURE"; "\${DB_PSQL[@]}" -f "$MIGRATION"; "\${DB_PSQL[@]}" -f tests/public_multifoto_stable_order_scratch_regression.sql
done
SCRATCH_BASE_FINAL="$SCRATCH_PG_BASE"; trap - EXIT; scratch_pg_cleanup
[[ ! -e "$SCRATCH_BASE_FINAL" ]] || { echo 'FAIL: quedaron archivos temporales.' >&2; exit 1; }
echo 'PASS: ambas firmas de multifotos verificadas en PG17 scratch temporal; cleanup completado.'
