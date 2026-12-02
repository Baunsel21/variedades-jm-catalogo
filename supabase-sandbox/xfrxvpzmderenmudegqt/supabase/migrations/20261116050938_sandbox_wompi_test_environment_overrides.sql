BEGIN;
DO $$
DECLARE r record; v_definition text;
BEGIN
  FOR r IN
    SELECT p.oid
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='public'
       AND p.proname LIKE '%wompi%'
       AND pg_get_functiondef(p.oid) LIKE '%''prod''%'
     ORDER BY p.proname
  LOOP
    v_definition:=pg_get_functiondef(r.oid);
    v_definition:=replace(v_definition,'''prod''','''test''');
    v_definition:=replace(v_definition,'WOMPI_PRODUCTION_MERCHANT_DASHBOARD','WOMPI_TEST_MERCHANT_DASHBOARD');
    EXECUTE v_definition;
  END LOOP;
END $$;
ALTER TABLE public.storefront_wompi_manual_recovery_events
  DROP CONSTRAINT IF EXISTS storefront_wompi_manual_recovery_events_environment_check;
ALTER TABLE public.storefront_wompi_manual_recovery_events
  ADD CONSTRAINT storefront_wompi_manual_recovery_events_environment_check CHECK (environment='test');
ALTER TABLE public.storefront_wompi_recovery_audit
  DROP CONSTRAINT IF EXISTS storefront_wompi_recovery_audit_attestation_source_check;
ALTER TABLE public.storefront_wompi_recovery_audit
  ADD CONSTRAINT storefront_wompi_recovery_audit_attestation_source_check
  CHECK (attestation_source='WOMPI_TEST_MERCHANT_DASHBOARD');
COMMIT;