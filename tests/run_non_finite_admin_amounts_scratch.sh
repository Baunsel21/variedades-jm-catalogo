#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PGHOST="${SCRATCH_PGHOST:-127.0.0.1}"
export PGPORT="${SCRATCH_PGPORT:-5432}"
export PGUSER="${SCRATCH_PGUSER:-postgres}"
export PGPASSWORD="${SCRATCH_PGPASSWORD:-}"
DB="sirevya_non_finite_amounts_$$_$(date +%s)"
ADMIN="00000000-0000-0000-0000-000000000001"
cleanup(){ dropdb --if-exists "$DB" >/dev/null 2>&1 || true; }
trap cleanup EXIT
createdb "$DB"
psql -X -v ON_ERROR_STOP=1 -d "$DB" <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END
\$\$;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
INSERT INTO auth.users VALUES ('$ADMIN');
CREATE TABLE public.store_settings(id bigint PRIMARY KEY,admin_user_id uuid NOT NULL);
INSERT INTO public.store_settings VALUES (1,'$ADMIN');
CREATE TABLE public.products(id uuid PRIMARY KEY,user_id uuid NOT NULL,category text);
INSERT INTO public.products VALUES ('10000000-0000-0000-0000-000000000001','$ADMIN','CORSET');
CREATE TABLE public.product_cost_profiles(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL,product_id uuid NOT NULL,
 variant_key text NOT NULL DEFAULT '',purchase_cost numeric(14,2) NOT NULL,
 import_cost numeric(14,2) NOT NULL,other_cost numeric(14,2) NOT NULL,
 effective_from date NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(product_id,variant_key)
);
CREATE TABLE public.product_cost_history(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL,product_id uuid NOT NULL,
 variant_key text NOT NULL DEFAULT '',purchase_cost numeric(14,2) NOT NULL,
 import_cost numeric(14,2) NOT NULL,other_cost numeric(14,2) NOT NULL,
 effective_from date NOT NULL,changed_reason text NOT NULL DEFAULT '',changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.storefront_product_combos(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),rule_type text,product_a_id uuid,product_b_id uuid,
 category_a text,category_b text,steps jsonb,title text,message text,button_label text,
 enabled boolean,start_at timestamptz,end_at timestamptz,discount_type text,
 discount_value numeric,combo_price numeric,display_location text,display_category text,
 priority integer,time_zone text,created_at timestamptz,updated_at timestamptz,updated_by uuid
);
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
\$\$ SELECT NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid \$\$;
CREATE OR REPLACE FUNCTION public.is_store_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public
AS \$\$ SELECT auth.uid()=(SELECT admin_user_id FROM public.store_settings WHERE id=1) \$\$;
GRANT USAGE ON SCHEMA public,auth TO authenticated,anon;
GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_store_admin() TO authenticated;
SQL
psql -X -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/supabase/migrations/20261224130000_reject_non_finite_admin_amounts.sql"
admin_cmd(){ psql -X -v ON_ERROR_STOP=1 -d "$DB" -c "SET ROLE authenticated; SET request.jwt.claim.sub='$ADMIN'; $1"; }
expect_error(){
  local label="$1" expected="$2"; shift 2
  if "$@" >/tmp/sirevya_non_finite_expected.log 2>&1; then
    cat /tmp/sirevya_non_finite_expected.log; echo "FAIL $label: call unexpectedly succeeded"; exit 1
  fi
  if ! grep -Fq "$expected" /tmp/sirevya_non_finite_expected.log; then
    cat /tmp/sirevya_non_finite_expected.log; echo "FAIL $label: expected $expected"; exit 1
  fi
  echo "PASS $label"
}
admin_cmd "SELECT public.admin_upsert_product_cost('10000000-0000-0000-0000-000000000001','scratch',100,20,5,current_date);"
expect_error "cost RPC rejects NaN" "COST_MUST_BE_FINITE" admin_cmd "SELECT public.admin_upsert_product_cost('10000000-0000-0000-0000-000000000001','nan','NaN'::numeric,0,0,current_date);"
expect_error "cost RPC rejects positive infinity" "COST_MUST_BE_FINITE" admin_cmd "SELECT public.admin_upsert_product_cost('10000000-0000-0000-0000-000000000001','inf','Infinity'::numeric,0,0,current_date);"
expect_error "pair combo RPC rejects NaN" "Los importes de la promoción deben ser números finitos" admin_cmd "SELECT public.admin_save_storefront_product_combo_v2(NULL::uuid,'product_pair',NULL::uuid,NULL::uuid,NULL::text,NULL::text,'x','x','x',true,NULL::timestamptz,NULL::timestamptz,'fixed_amount','NaN'::numeric,NULL::numeric,'home',NULL::text,1,'America/Bogota');"
expect_error "flow combo RPC rejects NaN" "Los importes del combo deben ser números finitos" admin_cmd "SELECT public.admin_save_storefront_combo_flow_v1(NULL::uuid,'[{},{}]'::jsonb,'x','x','x',true,NULL::timestamptz,NULL::timestamptz,'fixed_amount','NaN'::numeric,NULL::numeric,'home',NULL::text,1,'America/Bogota');"
[[ "$(psql -X -At -d "$DB" -c "SELECT count(*) FROM public.product_cost_profiles WHERE variant_key='scratch' AND purchase_cost=100")" == "1" ]] || { echo 'FAIL valid finite cost was not persisted'; exit 1; }
echo 'PASS non-finite admin amount PostgreSQL 17 scratch regression; Production untouched.'
