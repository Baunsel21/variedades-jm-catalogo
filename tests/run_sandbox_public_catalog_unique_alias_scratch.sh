#!/usr/bin/env bash
# Disposable PostgreSQL 17 regression for public catalog availability normalization.
# Uses synthetic rows only; never connects to Supabase or external services.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BASELINE="$ROOT/supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261120045201_restore_get_public_catalog_20261119190000.sql"
FIX="$ROOT/supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261209034000_sandbox_public_catalog_unique_size_alias_fix.sql"

if ! command -v psql >/dev/null 2>&1; then echo "FAIL: se requiere psql." >&2; exit 2; fi
DB="sirevya_sbx_public_catalog_alias_${RANDOM}_$$_$(date +%s)"
if [[ -n "${SCRATCH_PGHOST:-}" ]]; then
  export PGHOST="$SCRATCH_PGHOST" PGPORT="${SCRATCH_PGPORT:-5432}"
  export PGUSER="${SCRATCH_PGUSER:-postgres}" PGPASSWORD="${SCRATCH_PGPASSWORD:-}"
  db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }
  db_create() { db_psql -d postgres -c "CREATE DATABASE \"$DB\"" >/dev/null; }
  db_drop() { db_psql -d postgres -c "DROP DATABASE IF EXISTS \"$DB\"" >/dev/null 2>&1 || true; }
else
  if ! command -v pg_lsclusters >/dev/null 2>&1; then echo "FAIL: SCRATCH_PGHOST o PostgreSQL 17 local es obligatorio." >&2; exit 2; fi
  PORT="$(pg_lsclusters --no-header | awk '$1==17 && $4=="online" { print $3; exit }')"
  if [[ -z "$PORT" ]]; then echo "FAIL: no hay un clúster PostgreSQL 17 local en línea." >&2; exit 2; fi
  db_psql() { sudo -u postgres psql -X -v ON_ERROR_STOP=1 -p "$PORT" "$@"; }
  db_create() { sudo -u postgres createdb -p "$PORT" "$DB"; }
  db_drop() { sudo -u postgres dropdb -p "$PORT" --if-exists "$DB" >/dev/null 2>&1 || true; }
fi
cleanup() { db_drop; }
trap cleanup EXIT

db_create
major="$(db_psql -d postgres -A -t -c "SELECT current_setting('server_version_num')::integer / 10000;")"
if [[ "$major" != 17 ]]; then echo "FAIL: PostgreSQL 17 requerido; detectado $major." >&2; exit 2; fi

db_psql -d "$DB" <<'SQL'
CREATE TABLE public.products (
  id uuid PRIMARY KEY,
  code text NOT NULL,
  name text NOT NULL,
  category text NOT NULL,
  quantity integer NOT NULL,
  sale_price numeric NOT NULL,
  image_url text,
  colors text[] NOT NULL DEFAULT '{}',
  sizes text[] NOT NULL DEFAULT '{}',
  variants jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE TABLE public.inventory_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id),
  quantity integer NOT NULL,
  reference text NOT NULL,
  status text NOT NULL,
  expires_at timestamptz NOT NULL,
  color text NOT NULL DEFAULT '',
  size text NOT NULL DEFAULT ''
);
CREATE FUNCTION public.cleanup_inventory_reservations()
RETURNS void LANGUAGE plpgsql AS $$ BEGIN RETURN; END; $$;
SQL

# Load the real Sandbox RPC source but omit its ACL statements because this scratch
# database intentionally does not create or mutate cluster-global auth roles.
sed '/^REVOKE ALL ON FUNCTION public.get_public_catalog()/,$d' "$BASELINE" | db_psql -d "$DB"
db_psql -d "$DB" -f "$FIX"

db_psql -d "$DB" <<'SQL'
DO $$
DECLARE
  v_quantity integer;
  v_variants jsonb;
BEGIN
  INSERT INTO public.products(id,code,name,category,quantity,sale_price,image_url,colors,sizes,variants)
  VALUES
    ('00000000-0000-4000-8000-000000000101','SYNTH-UNICA-1','Alias Única a vacío','Corsets',6,50000,NULL,ARRAY['Negro'],ARRAY['Única'],'[{"color":"Negro","size":"Única","stock":6}]'::jsonb),
    ('00000000-0000-4000-8000-000000000102','SYNTH-UNICA-2','Alias vacío a Única','Corsets',5,50000,NULL,ARRAY['Sin color'],ARRAY['Única'],'[{"color":"Sin color","size":"","stock":5}]'::jsonb),
    ('00000000-0000-4000-8000-000000000103','SYNTH-UNICA-3','Talla distinta no afectada','Corsets',4,50000,NULL,ARRAY['Negro'],ARRAY['M'],'[{"color":"Negro","size":"M","stock":4}]'::jsonb);

  INSERT INTO public.inventory_reservations(product_id,quantity,reference,status,expires_at,color,size)
  VALUES
    ('00000000-0000-4000-8000-000000000101',2,'synthetic-empty-size','active',now()+interval '5 minutes','Negro',''),
    ('00000000-0000-4000-8000-000000000102',3,'synthetic-unique-size','active',now()+interval '5 minutes','','Única');

  SELECT quantity,variants INTO v_quantity,v_variants
    FROM public.get_public_catalog()
   WHERE id='00000000-0000-4000-8000-000000000101';
  IF v_quantity<>4 OR (v_variants->0->>'stock')::integer<>4 THEN
    RAISE EXCEPTION 'empty reservation size did not reduce Única variant: quantity %, variants %',v_quantity,v_variants;
  END IF;

  SELECT quantity,variants INTO v_quantity,v_variants
    FROM public.get_public_catalog()
   WHERE id='00000000-0000-4000-8000-000000000102';
  IF v_quantity<>2 OR (v_variants->0->>'stock')::integer<>2 THEN
    RAISE EXCEPTION 'Única reservation size did not reduce empty-size variant: quantity %, variants %',v_quantity,v_variants;
  END IF;

  SELECT quantity,variants INTO v_quantity,v_variants
    FROM public.get_public_catalog()
   WHERE id='00000000-0000-4000-8000-000000000103';
  IF v_quantity<>4 OR (v_variants->0->>'stock')::integer<>4 THEN
    RAISE EXCEPTION 'unrelated size was incorrectly reduced: quantity %, variants %',v_quantity,v_variants;
  END IF;
END;
$$;
SQL

printf 'PASS: PostgreSQL 17 scratch; public catalog applies reservations across empty/Única size aliases in both directions and leaves distinct sizes unchanged. Database dropped; no remote services used.\n'
