#!/usr/bin/env bash
# Disposable local PostgreSQL 17 regression for the Sandbox-only inventory finalizer.
# Uses synthetic rows only; it never connects to Supabase or external payment services.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MIGRATION="$ROOT/supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203194924_sandbox_finalizer_reject_ambiguous_variant_matches_20261203.sql"
ALIAS_MIGRATION="$ROOT/supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261209030000_sandbox_finalize_variant_alias_normalization.sql"
if ! command -v psql >/dev/null 2>&1; then
  echo "FAIL: se requiere psql." >&2
  exit 2
fi
DB="sirevya_sbx_finalizer_ambiguity_${RANDOM}_$$_$(date +%s)"
if [[ -n "${SCRATCH_PGHOST:-}" ]]; then
  export PGHOST="$SCRATCH_PGHOST" PGPORT="${SCRATCH_PGPORT:-5432}"
  export PGUSER="${SCRATCH_PGUSER:-postgres}" PGPASSWORD="${SCRATCH_PGPASSWORD:-}"
  db_psql() { psql -X -v ON_ERROR_STOP=1 "$@"; }
  db_create() { db_psql -d postgres -c "CREATE DATABASE \"$DB\"" >/dev/null; }
  db_drop() { db_psql -d postgres -c "DROP DATABASE IF EXISTS \"$DB\"" >/dev/null 2>&1 || true; }
else
  if ! command -v pg_lsclusters >/dev/null 2>&1; then
    echo "FAIL: SCRATCH_PGHOST o un clúster PostgreSQL 17 local es obligatorio." >&2
    exit 2
  fi
  PORT="$(pg_lsclusters --no-header | awk '$1==17 && $4=="online" { print $3; exit }')"
  if [[ -z "$PORT" ]]; then
    echo "FAIL: no hay un clúster PostgreSQL 17 local en línea." >&2
    exit 2
  fi
  db_psql() { sudo -u postgres psql -X -v ON_ERROR_STOP=1 -p "$PORT" "$@"; }
  db_create() { sudo -u postgres createdb -p "$PORT" "$DB"; }
  db_drop() { sudo -u postgres dropdb -p "$PORT" --if-exists "$DB" >/dev/null 2>&1 || true; }
fi
cleanup() { db_drop; }
trap cleanup EXIT

db_create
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
db_psql -d "$DB" -f "$ALIAS_MIGRATION"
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
  -- Alias compatibility: reserve_inventory accepts empty/Sin color and
  -- empty/Unica/Única as equivalent keys. Finalization must do the same.
  INSERT INTO public.products(id, code, variants, quantity)
  VALUES (
    '00000000-0000-4000-8000-000000000003',
    'SYNTH-ALIASES',
    '[{"color":"","size":"","stock":7}]'::jsonb,
    7
  );
  INSERT INTO public.inventory_reservations(id, reference, product_id, quantity, color, size, expires_at, status)
  VALUES (
    '00000000-0000-4000-8000-000000000013',
    'synthetic-alias-ref',
    '00000000-0000-4000-8000-000000000003',
    2,
    'Sin color',
    'Única',
    now() + interval '5 minutes',
    'active'
  );

  v_result := public.finalize_inventory_reservation('synthetic-alias-ref');
  IF COALESCE((v_result->>'success')::boolean, false) IS DISTINCT FROM true
     OR COALESCE((v_result->>'items_finalized')::integer, 0) <> 1 THEN
    RAISE EXCEPTION 'empty variant aliases did not finalize: %', v_result;
  END IF;
  SELECT (variants->0->>'stock')::integer, quantity
    INTO v_stock_first, v_product_quantity
    FROM public.products
   WHERE id = '00000000-0000-4000-8000-000000000003';
  SELECT status INTO v_status
    FROM public.inventory_reservations
   WHERE reference = 'synthetic-alias-ref';
  IF v_stock_first <> 5 OR v_product_quantity <> 5 OR v_status <> 'CONVERTED' THEN
    RAISE EXCEPTION 'alias finalization did not decrement once: stock %, product quantity %, status %',
      v_stock_first, v_product_quantity, v_status;
  END IF;

  -- Reverse direction: an explicit legacy label in the variant must match
  -- an empty color/size stored by a normalized reservation payload.
  INSERT INTO public.products(id, code, variants, quantity)
  VALUES (
    '00000000-0000-4000-8000-000000000004',
    'SYNTH-ALIASES-REVERSE',
    '[{"color":"Sin color","size":"Única","stock":9}]'::jsonb,
    9
  );
  INSERT INTO public.inventory_reservations(id, reference, product_id, quantity, color, size, expires_at, status)
  VALUES (
    '00000000-0000-4000-8000-000000000014',
    'synthetic-alias-reverse-ref',
    '00000000-0000-4000-8000-000000000004',
    3,
    '',
    '',
    now() + interval '5 minutes',
    'active'
  );

  v_result := public.finalize_inventory_reservation('synthetic-alias-reverse-ref');
  IF COALESCE((v_result->>'success')::boolean, false) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'reverse aliases did not finalize: %', v_result;
  END IF;
  SELECT (variants->0->>'stock')::integer, quantity
    INTO v_stock_first, v_product_quantity
    FROM public.products
   WHERE id = '00000000-0000-4000-8000-000000000004';
  IF v_stock_first <> 6 OR v_product_quantity <> 6 THEN
    RAISE EXCEPTION 'reverse alias finalization did not decrement once: stock %, product quantity %',
      v_stock_first, v_product_quantity;
  END IF;
END;
$$;
SQL

printf 'PASS: PostgreSQL 17 disposable local DB; ambiguous normalized variant match rejected with unchanged stock/reservation; unique variant decremented once; retry idempotent; empty/Sin color and empty/Unica/Única aliases finalize in both directions. DB dropped; no remote services used.\n'
