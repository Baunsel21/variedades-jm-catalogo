#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
source "$ROOT/tests/postgres17_ci_scratch_database.sh"
scratch_pg_install_exit_trap
scratch_pg_initialize 17
DB="sirevya_sbx_finalizer_ambiguity_${GITHUB_RUN_ID}_${GITHUB_RUN_ATTEMPT}_$$"
scratch_pg_create_database "$DB"
db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }

major="$(db_psql -d postgres -A -t -c "SELECT current_setting('server_version_num')::integer / 10000;")"
if [[ "$major" != 17 ]]; then
  echo "FAIL: PostgreSQL 17 requerido; detectado $major." >&2
  exit 2
fi

db_psql -d "$DB" <<'SQL'
CREATE TABLE public.products (
  id uuid PRIMARY KEY,
  code text NOT NULL,
  variants jsonb NOT NULL DEFAULT '[]'::jsonb,
  quantity integer NOT NULL DEFAULT 0
);
CREATE TABLE public.inventory_reservations (
  id uuid PRIMARY KEY,
  reference text NOT NULL,
  product_id uuid NOT NULL REFERENCES public.products(id),
  quantity integer NOT NULL,
  color text,
  size text,
  expires_at timestamptz NOT NULL,
  status text NOT NULL
);
-- Deliberately no cleanup_inventory_reservations() stub: an accidental cleanup call
-- must make the assertions fail. All fixture data below is synthetic and local.
SQL

db_psql -d "$DB" -f "$MIGRATION"
db_psql -d "$DB" <<'SQL'
DO $$
DECLARE
  v_result jsonb;
  v_stock_first integer;
  v_stock_second integer;
  v_product_quantity integer;
  v_status text;
BEGIN
  INSERT INTO public.products(id, code, variants, quantity)
  VALUES (
    '00000000-0000-4000-8000-000000000001',
    'SYNTH-DUPLICATE',
    '[{"color":" Azul ","size":" M ","stock":5},{"color":"azul","size":"m","stock":8}]'::jsonb,
    13
  );
  INSERT INTO public.inventory_reservations(id, reference, product_id, quantity, color, size, expires_at, status)
  VALUES (
    '00000000-0000-4000-8000-000000000011',
    'synthetic-duplicate-ref',
    '00000000-0000-4000-8000-000000000001',
    2,
    'AZUL',
    'm',
    now() + interval '5 minutes',
    'active'
  );

  v_result := public.finalize_inventory_reservation('synthetic-duplicate-ref');
  IF COALESCE((v_result->>'success')::boolean, true) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'ambiguous duplicate was not rejected: %', v_result;
  END IF;
  IF COALESCE(v_result->>'message', '') NOT LIKE '%2 variantes%' THEN
    RAISE EXCEPTION 'ambiguous failure did not report two normalized matches: %', v_result;
  END IF;
  SELECT (variants->0->>'stock')::integer,
         (variants->1->>'stock')::integer,
         quantity
    INTO v_stock_first, v_stock_second, v_product_quantity
    FROM public.products
   WHERE id = '00000000-0000-4000-8000-000000000001';
  SELECT status INTO v_status
    FROM public.inventory_reservations
   WHERE reference = 'synthetic-duplicate-ref';
  IF v_stock_first <> 5 OR v_stock_second <> 8 OR v_product_quantity <> 13 OR v_status <> 'active' THEN
    RAISE EXCEPTION 'ambiguous finalization changed state: stocks %,%, product quantity %, reservation status %',
      v_stock_first, v_stock_second, v_product_quantity, v_status;
  END IF;

  INSERT INTO public.products(id, code, variants, quantity)
  VALUES (
    '00000000-0000-4000-8000-000000000002',
    'SYNTH-UNIQUE',
    '[{"color":"Borgoña","size":"L","stock":6}]'::jsonb,
    6
  );
  INSERT INTO public.inventory_reservations(id, reference, product_id, quantity, color, size, expires_at, status)
  VALUES (
    '00000000-0000-4000-8000-000000000012',
    'synthetic-unique-ref',
    '00000000-0000-4000-8000-000000000002',
    2,
    ' borgoña ',
    'l',
    now() + interval '5 minutes',
    'active'
  );

  v_result := public.finalize_inventory_reservation('synthetic-unique-ref');
  IF COALESCE((v_result->>'success')::boolean, false) IS DISTINCT FROM true
     OR COALESCE((v_result->>'items_finalized')::integer, 0) <> 1 THEN
    RAISE EXCEPTION 'unique variant did not finalize: %', v_result;
  END IF;
  SELECT (variants->0->>'stock')::integer, quantity
    INTO v_stock_first, v_product_quantity
    FROM public.products
   WHERE id = '00000000-0000-4000-8000-000000000002';
  SELECT status INTO v_status
    FROM public.inventory_reservations
   WHERE reference = 'synthetic-unique-ref';
  IF v_stock_first <> 4 OR v_product_quantity <> 4 OR v_status <> 'CONVERTED' THEN
    RAISE EXCEPTION 'unique finalization did not decrement once: stock %, product quantity %, status %',
      v_stock_first, v_product_quantity, v_status;
  END IF;

  v_result := public.finalize_inventory_reservation('synthetic-unique-ref');
  IF COALESCE((v_result->>'success')::boolean, false) IS DISTINCT FROM true
     OR COALESCE((v_result->>'already_finalized')::boolean, false) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'retry was not idempotent: %', v_result;
  END IF;
  SELECT (variants->0->>'stock')::integer, quantity
    INTO v_stock_first, v_product_quantity
    FROM public.products
   WHERE id = '00000000-0000-4000-8000-000000000002';
  SELECT status INTO v_status
    FROM public.inventory_reservations
   WHERE reference = 'synthetic-unique-ref';
  IF v_stock_first <> 4 OR v_product_quantity <> 4 OR v_status <> 'CONVERTED' THEN
    RAISE EXCEPTION 'idempotent retry changed inventory: stock %, product quantity %, status %',
      v_stock_first, v_product_quantity, v_status;
  END IF;
END;
$$;
SQL

printf 'PASS: PostgreSQL 17 disposable local DB; ambiguous normalized variant match rejected with unchanged stock/reservation; unique variant decremented once; retry idempotent. DB dropped; no remote services used.\n'
