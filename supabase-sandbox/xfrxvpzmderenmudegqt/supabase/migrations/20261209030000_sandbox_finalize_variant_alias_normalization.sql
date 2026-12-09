-- Sandbox-only surgical correction: use the same color/size alias normalization
-- during inventory finalization that reserve_inventory already uses.
-- The live finalizer may contain later ledger/idempotency hardening. Patch only the
-- four equality expressions in its current definition so all other logic and ACLs survive.
BEGIN;

DO $migration$
DECLARE
  v_oid regprocedure := to_regprocedure('public.finalize_inventory_reservation(text)');
  v_definition text;
  v_color_old text := $old$lower(trim(COALESCE(x.value->>'color', ''))) = lower(trim(COALESCE(r.color, '')))$old$;
  v_size_old text := $old$lower(trim(COALESCE(x.value->>'size', ''))) = lower(trim(COALESCE(r.size, '')))$old$;
  v_color_new text := $new$(CASE WHEN lower(trim(COALESCE(x.value->>'color', ''))) IN ('', 'sin color') THEN '' ELSE lower(trim(x.value->>'color')) END) =
          (CASE WHEN lower(trim(COALESCE(r.color, ''))) IN ('', 'sin color') THEN '' ELSE lower(trim(r.color)) END)$new$;
  v_size_new text := $new$(CASE WHEN lower(trim(COALESCE(x.value->>'size', ''))) IN ('', 'unica', 'única') THEN '' ELSE lower(trim(x.value->>'size')) END) =
          (CASE WHEN lower(trim(COALESCE(r.size, ''))) IN ('', 'unica', 'única') THEN '' ELSE lower(trim(r.size)) END)$new$;
  v_color_count integer;
  v_size_count integer;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'Expected public.finalize_inventory_reservation(text) to exist';
  END IF;

  v_definition := pg_get_functiondef(v_oid);
  v_color_count := (length(v_definition) - length(replace(v_definition, v_color_old, ''))) / length(v_color_old);
  v_size_count := (length(v_definition) - length(replace(v_definition, v_size_old, ''))) / length(v_size_old);

  -- Depending on the deployed implementation, the finalizer either repeats the
  -- equality in its UPDATE (two occurrences) or selects a unique ordinal and updates
  -- by ordinal (one occurrence). Require the same supported count for both keys.
  IF v_color_count NOT IN (1, 2) OR v_size_count <> v_color_count THEN
    RAISE EXCEPTION 'Unexpected finalizer source anchors: color %, size % (expected matching counts of 1 or 2)', v_color_count, v_size_count;
  END IF;

  v_definition := replace(v_definition, v_color_old, v_color_new);
  v_definition := replace(v_definition, v_size_old, v_size_new);
  EXECUTE v_definition;

  v_definition := pg_get_functiondef(v_oid);
  IF position('sin color' IN lower(v_definition)) = 0
     OR position('única' IN lower(v_definition)) = 0 THEN
    RAISE EXCEPTION 'Finalizer alias normalization verification failed';
  END IF;
END;
$migration$;

COMMIT;
