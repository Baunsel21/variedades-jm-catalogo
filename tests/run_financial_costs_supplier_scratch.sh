#!/usr/bin/env bash
set -Eeuo pipefail
TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ "${GITHUB_ACTIONS:-}" == 'true' && "${CI:-}" == 'true' ]]; then
  source "$TESTS_DIR/postgres17_ci_scratch_database.sh"
else
  source "$TESTS_DIR/scratch_postgres_isolation.sh"
  scratch_pg_reject_inherited_database_environment
fi
scratch_pg_install_exit_trap

export PAGER=cat
export PG_PAGER=cat
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}" )/.." && pwd)"
DB="sirevya_phase6_financial_scratch_$$_$(date +%s)"
ADMIN="00000000-0000-0000-0000-000000000001"
OTHER="00000000-0000-0000-0000-000000000002"
BASE_MIGRATION_FILE="${SIREVYA_BASE_MIGRATION_FILE:-$ROOT/supabase/migrations/20261114010000_admin_suppliers_expenses.sql}"
MIGRATION_FILE="${SIREVYA_MIGRATION_FILE:-$ROOT/supabase/migrations/20261116010000_financial_costs_supplier_links.sql}"
HELPER_ACL_FILE="${SIREVYA_HELPER_ACL_FILE:-$ROOT/supabase/migrations/20261116030000_restrict_financial_trigger_functions.sql}"
POLICY_CLEANUP_FILE="${SIREVYA_POLICY_CLEANUP_FILE:-$ROOT/supabase/migrations/20261203212000_expenses_supplier_policy_deduplication.sql}"
if [[ "${GITHUB_ACTIONS:-}" == 'true' && "${CI:-}" == 'true' ]]; then
  scratch_pg_initialize 17
else
  scratch_pg_initialize system
fi
scratch_pg_create_database "$DB"
psql -X -v ON_ERROR_STOP=1 -d "$DB" <<SQL
CREATE EXTENSION IF NOT EXISTS pgcrypto;
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='postgres') THEN CREATE ROLE postgres NOLOGIN SUPERUSER; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END\$\$;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
INSERT INTO auth.users VALUES ('$ADMIN'),('$OTHER');
CREATE TABLE public.store_settings(id bigint PRIMARY KEY, admin_user_id uuid NOT NULL);
INSERT INTO public.store_settings VALUES (1,'$ADMIN');
CREATE TABLE public.products(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES auth.users(id), code text NOT NULL);
INSERT INTO public.products(id,user_id,code) VALUES ('10000000-0000-0000-0000-000000000001','$ADMIN','P-SCRATCH');
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS \$\$ SELECT NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid \$\$;
CREATE OR REPLACE FUNCTION public.is_store_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS \$\$ SELECT auth.uid()=(SELECT admin_user_id FROM public.store_settings WHERE id=1) \$\$;
GRANT USAGE ON SCHEMA public, auth TO authenticated,anon;
GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_store_admin() TO authenticated;
SQL
# This disposable role mirrors Supabase service_role's BYPASSRLS attribute for trigger DML.
psql -X -v ON_ERROR_STOP=1 -d "$DB" -c "ALTER ROLE service_role BYPASSRLS;"
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f "$BASE_MIGRATION_FILE"
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f "$MIGRATION_FILE"
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f "$HELPER_ACL_FILE"
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f "$POLICY_CLEANUP_FILE"
psql -X -v ON_ERROR_STOP=1 -d "$DB" <<'SQL'
GRANT SELECT, INSERT, UPDATE ON public.expenses, public.product_cost_profiles TO service_role;
DO $$
DECLARE n integer;
BEGIN
 IF to_regclass('public.product_cost_profiles') IS NULL OR to_regclass('public.product_cost_history') IS NULL THEN RAISE EXCEPTION 'cost tables missing'; END IF;
 IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='expenses' AND column_name='supplier_id') THEN RAISE EXCEPTION 'supplier_id missing'; END IF;
 SELECT count(*) INTO n FROM pg_policies WHERE schemaname='public' AND tablename IN ('product_cost_profiles','product_cost_history') AND policyname LIKE 'product_cost%';
 IF n < 5 THEN RAISE EXCEPTION 'cost RLS policies missing'; END IF;
 SELECT count(*) INTO n FROM pg_policies
  WHERE schemaname='public' AND tablename='expenses'
    AND policyname LIKE 'expenses_admin_supplier_%';
 IF n <> 0 THEN RAISE EXCEPTION 'duplicate supplier expense policies remain: %', n; END IF;
 SELECT count(*) INTO n FROM pg_policies
  WHERE schemaname='public' AND tablename='expenses'
    AND policyname IN ('expenses_admin_select','expenses_admin_insert','expenses_admin_update','expenses_admin_delete');
 IF n <> 4 THEN RAISE EXCEPTION 'base expense policies changed: %', n; END IF;
 IF has_function_privilege('anon','public._sirevya_expense_supplier_owner()','EXECUTE')
    OR has_function_privilege('authenticated','public._sirevya_expense_supplier_owner()','EXECUTE')
    OR has_function_privilege('service_role','public._sirevya_expense_supplier_owner()','EXECUTE')
    OR has_function_privilege('anon','public._sirevya_record_product_cost_history()','EXECUTE')
    OR has_function_privilege('authenticated','public._sirevya_record_product_cost_history()','EXECUTE')
    OR has_function_privilege('service_role','public._sirevya_record_product_cost_history()','EXECUTE') THEN
   RAISE EXCEPTION 'trigger helper functions remain directly executable by client roles';
 END IF;
END $$;
INSERT INTO public.suppliers(user_id,name) VALUES ('00000000-0000-0000-0000-000000000001','Proveedor fase 6'),('00000000-0000-0000-0000-000000000002','Proveedor otro');
SQL
supplier=$(psql -X -At -d "$DB" -c "SELECT id FROM public.suppliers WHERE user_id='$ADMIN' LIMIT 1")
other_supplier=$(psql -X -At -d "$DB" -c "SELECT id FROM public.suppliers WHERE user_id='$OTHER' LIMIT 1")
admin_cmd(){ psql -X -v ON_ERROR_STOP=1 -d "$DB" -c "SET ROLE authenticated; SET request.jwt.claim.sub = '$ADMIN'; $1"; }
other_cmd(){ psql -X -v ON_ERROR_STOP=1 -d "$DB" -c "SET ROLE authenticated; SET request.jwt.claim.sub = '$OTHER'; $1"; }
anon_cmd(){ psql -X -v ON_ERROR_STOP=1 -d "$DB" -c "SET ROLE anon; RESET request.jwt.claim.sub; $1"; }
expect_fail(){ local label="$1"; shift; if "$@" >/tmp/sirevya_phase6_expected.log 2>&1; then cat /tmp/sirevya_phase6_expected.log; echo "FAIL $label"; exit 1; else echo "PASS $label"; fi; }
service_cmd(){ psql -X -v ON_ERROR_STOP=1 -d "$DB" -c "SET ROLE service_role; $1"; }
expect_sql_error(){
  local label="$1" expected="$2"; shift 2
  if "$@" >/tmp/sirevya_phase6_expected.log 2>&1; then cat /tmp/sirevya_phase6_expected.log; echo "FAIL $label"; exit 1; fi
  if ! grep -Fq "$expected" /tmp/sirevya_phase6_expected.log; then cat /tmp/sirevya_phase6_expected.log; echo "FAIL $label: expected error '$expected'"; exit 1; fi
  echo "PASS $label"
}
service_cmd "INSERT INTO public.expenses(user_id,concept,amount,supplier_id) VALUES ('$ADMIN','Service role trigger matching owner',1300,'$supplier');"
expect_sql_error "service_role expense owner trigger rejects mismatched supplier" "EXPENSE_SUPPLIER_OWNER_MISMATCH" service_cmd "INSERT INTO public.expenses(user_id,concept,amount,supplier_id) VALUES ('$ADMIN','Service role trigger mismatched owner',1300,'$other_supplier');"
expect_sql_error "service_role expense UPDATE trigger rejects mismatched supplier" "EXPENSE_SUPPLIER_OWNER_MISMATCH" service_cmd "UPDATE public.expenses SET supplier_id='$other_supplier' WHERE concept='Service role trigger matching owner';"
[[ "$(psql -X -At -d "$DB" -c "SELECT count(*) FROM public.expenses WHERE concept='Service role trigger matching owner' AND supplier_id='$supplier'")" == "1" ]] && echo 'PASS service_role expense owner trigger preserved valid insert' || { echo 'FAIL service_role expense trigger valid row'; exit 1; }
admin_cmd "INSERT INTO public.expenses(user_id,concept,amount,supplier_id) VALUES ('$ADMIN','Compra fase 6',1000,'$supplier'); SELECT count(*) FROM public.expenses WHERE supplier_id='$supplier';"
expect_fail "supplier owner mismatch" admin_cmd "INSERT INTO public.expenses(user_id,concept,amount,supplier_id) VALUES ('$ADMIN','Cruce',1000,'$other_supplier');"
admin_cmd "SELECT public.admin_upsert_product_cost('10000000-0000-0000-0000-000000000001','Rojo|M',100,20,5,'2026-11-14'); SELECT public.admin_upsert_product_cost('10000000-0000-0000-0000-000000000001','Rojo|M',120,20,5,'2026-11-15');"
history=$(psql -X -At -d "$DB" -c "SELECT count(*) FROM public.product_cost_history")
if [[ "$history" == "2" ]]; then echo "PASS cost history snapshots: $history"; else
  echo "FAIL cost history: $history"
  psql -X -d "$DB" -c "SELECT tgname, tgenabled, tgtype FROM pg_trigger WHERE tgrelid='public.product_cost_profiles'::regclass AND NOT tgisinternal; SELECT product_id,variant_key,purchase_cost,import_cost,other_cost,effective_from,changed_reason FROM public.product_cost_history ORDER BY changed_at,id;"
  exit 1
fi
service_cmd "INSERT INTO public.product_cost_profiles(user_id,product_id,variant_key,purchase_cost,import_cost,other_cost,effective_from) VALUES ('$ADMIN','10000000-0000-0000-0000-000000000001','service-role-trigger',100,0,0,current_date); UPDATE public.product_cost_profiles SET purchase_cost=125 WHERE product_id='10000000-0000-0000-0000-000000000001' AND variant_key='service-role-trigger';"
service_history=$(psql -X -At -d "$DB" -c "SELECT count(*) FROM public.product_cost_history WHERE product_id='10000000-0000-0000-0000-000000000001' AND variant_key='service-role-trigger'")
if [[ "$service_history" == "2" ]]; then echo 'PASS service_role cost-history trigger recorded INSERT and UPDATE'; else echo "FAIL service_role cost-history trigger snapshots: $service_history"; exit 1; fi
other_visible="$(other_cmd "SELECT count(*) FROM public.product_cost_profiles;" 2>&1)"; echo "$other_visible"
[[ "$(printf '%s\n' "$other_visible" | grep -E '^[[:space:]]*0[[:space:]]*$' | tail -1 | tr -d ' ')" == "0" ]] && echo 'PASS other admin cannot read cost profile' || { echo 'FAIL other admin cost visibility'; exit 1; }
expect_fail "other admin cannot set admin product cost" other_cmd "SELECT public.admin_upsert_product_cost('10000000-0000-0000-0000-000000000001','',1,0,0,'2026-11-15');"
expect_fail "anon cannot read costs" anon_cmd "SELECT count(*) FROM public.product_cost_profiles;"
[[ "$(psql -X -At -d "$DB" -c "SELECT count(*) FROM public.products WHERE code='P-SCRATCH'")" == "1" ]] && echo 'PASS existing product preserved' || exit 1
echo 'PASS phase6 financial costs/supplier scratch; production untouched.'
