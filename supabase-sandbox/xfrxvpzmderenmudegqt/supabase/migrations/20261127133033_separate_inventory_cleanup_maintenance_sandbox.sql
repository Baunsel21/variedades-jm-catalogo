-- Sandbox-only candidate: separate global expiration maintenance from checkout,
-- inventory finalization, and public catalog reads. Preserve the 10-minute TTL.
-- The migration patches the installed function definitions from pg_catalog so it
-- preserves the exact current business logic and fails closed on unexpected text.

DO $patch_business_calls$
DECLARE
  v_signature text;
  v_definition text;
  v_needle text := E'  PERFORM public.cleanup_inventory_reservations();';
  v_occurrences integer;
  v_signatures text[] := ARRAY[
    'public.reserve_inventory(text,jsonb,integer)',
    'public.finalize_inventory_reservation(text)',
    'public.get_public_catalog()'
  ];
BEGIN
  FOREACH v_signature IN ARRAY v_signatures LOOP
    v_definition := pg_catalog.pg_get_functiondef(v_signature::regprocedure);
    v_occurrences := (char_length(v_definition) - char_length(replace(v_definition, v_needle, ''))) / char_length(v_needle);

    IF v_occurrences = 1 THEN
      EXECUTE replace(v_definition, v_needle, '');
    ELSIF v_occurrences = 0
       AND position('public.cleanup_inventory_reservations()' IN v_definition) = 0 THEN
      -- Idempotent when the migration is retried after a completed patch.
      CONTINUE;
    ELSE
      RAISE EXCEPTION 'Unexpected cleanup call contract in % (matches=%); refusing partial rewrite.', v_signature, v_occurrences;
    END IF;
  END LOOP;
END;
$patch_business_calls$;

-- Defense in depth: any overlooked/future caller is a no-op unless called by
-- the private maintenance wrapper in the same transaction.
DO $guard_global_cleanup$
DECLARE
  v_definition text;
  v_needle text := E'BEGIN\n  UPDATE public.inventory_reservations';
  v_replacement text := E'BEGIN\n  IF pg_catalog.current_setting(''sirevya.inventory_cleanup_mode'', true) IS DISTINCT FROM ''maintenance'' THEN\n    RETURN;\n  END IF;\n\n  UPDATE public.inventory_reservations';
  v_occurrences integer;
BEGIN
  v_definition := pg_catalog.pg_get_functiondef('public.cleanup_inventory_reservations()'::regprocedure);
  IF position('sirevya.inventory_cleanup_mode' IN v_definition) = 0 THEN
    v_occurrences := (char_length(v_definition) - char_length(replace(v_definition, v_needle, ''))) / char_length(v_needle);
    IF v_occurrences <> 1 THEN
      RAISE EXCEPTION 'Unexpected cleanup function body (guard anchor matches=%); refusing rewrite.', v_occurrences;
    END IF;
    EXECUTE replace(v_definition, v_needle, v_replacement);
  END IF;
END;
$guard_global_cleanup$;

CREATE OR REPLACE FUNCTION public.run_inventory_reservation_maintenance()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $maintenance$
BEGIN
  PERFORM pg_catalog.set_config('sirevya.inventory_cleanup_mode', 'maintenance', true);
  PERFORM public.cleanup_inventory_reservations();
END;
$maintenance$;
ALTER FUNCTION public.run_inventory_reservation_maintenance() OWNER TO postgres;

-- Global cleanup is not an API action. Only the database owner/cron wrapper may run it.
REVOKE ALL ON FUNCTION public.cleanup_inventory_reservations() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.run_inventory_reservation_maintenance() FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION public.cleanup_inventory_reservations() IS
  'Global expired-reservation maintenance only; no-op unless sirevya.inventory_cleanup_mode=maintenance.';
COMMENT ON FUNCTION public.run_inventory_reservation_maintenance() IS
  'Private pg_cron entrypoint for global expired-reservation maintenance; not callable by API roles.';

-- Keep the current Wompi cron job unchanged; use a separate stable job name.
DO $schedule_inventory_maintenance$
DECLARE
  v_job cron.job%ROWTYPE;
BEGIN
  SELECT * INTO v_job
  FROM cron.job
  WHERE jobname = 'sirevya-inventory-reservation-maintenance-sandbox'
  LIMIT 1;

  IF FOUND THEN
    IF v_job.schedule IS DISTINCT FROM '* * * * *'
       OR v_job.command IS DISTINCT FROM 'SELECT public.run_inventory_reservation_maintenance();'
       OR v_job.active IS DISTINCT FROM true
       OR v_job.username IS DISTINCT FROM 'postgres' THEN
      RAISE EXCEPTION 'Conflicting pg_cron job name sirevya-inventory-reservation-maintenance-sandbox; inspect before continuing.';
    END IF;
  ELSE
    PERFORM cron.schedule(
      'sirevya-inventory-reservation-maintenance-sandbox',
      '* * * * *',
      'SELECT public.run_inventory_reservation_maintenance();'
    );
  END IF;
END;
$schedule_inventory_maintenance$;

DO $verify_inventory_cleanup_isolation$
DECLARE
  v_signature text;
  v_definition text;
  v_signatures text[] := ARRAY[
    'public.reserve_inventory(text,jsonb,integer)',
    'public.finalize_inventory_reservation(text)',
    'public.get_public_catalog()'
  ];
BEGIN
  FOREACH v_signature IN ARRAY v_signatures LOOP
    v_definition := pg_catalog.pg_get_functiondef(v_signature::regprocedure);
    IF position('public.cleanup_inventory_reservations()' IN v_definition) > 0 THEN
      RAISE EXCEPTION 'Global cleanup still called from %.', v_signature;
    END IF;
  END LOOP;
  v_definition := pg_catalog.pg_get_functiondef('public.cleanup_inventory_reservations()'::regprocedure);
  IF position('sirevya.inventory_cleanup_mode' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Global cleanup maintenance guard is missing.';
  END IF;
  IF has_function_privilege('service_role', 'public.cleanup_inventory_reservations()', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role can still invoke global cleanup directly.';
  END IF;
  IF has_function_privilege('service_role', 'public.run_inventory_reservation_maintenance()', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role can still invoke the maintenance wrapper.';
  END IF;
END;
$verify_inventory_cleanup_isolation$;