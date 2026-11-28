-- Sandbox audit accuracy: no-attempt attestations must identify the TEST merchant dashboard.
BEGIN;
DO $migration$
DECLARE v_definition text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_definition
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname='verify_storefront_wompi_no_attempt'
    AND pg_get_function_identity_arguments(p.oid)='p_order_reference text, p_admin_user_id uuid, p_confirmed boolean';
  IF v_definition IS NULL OR position('WOMPI_PRODUCTION_MERCHANT_DASHBOARD' in v_definition)=0 THEN
    RAISE EXCEPTION 'Expected Sandbox no-attempt audit source not found; migration aborted';
  END IF;
  EXECUTE replace(v_definition,'WOMPI_PRODUCTION_MERCHANT_DASHBOARD','WOMPI_TEST_MERCHANT_DASHBOARD');
END
$migration$;
REVOKE ALL ON FUNCTION public.verify_storefront_wompi_no_attempt(text,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.verify_storefront_wompi_no_attempt(text,uuid,boolean) TO service_role;
COMMIT;
