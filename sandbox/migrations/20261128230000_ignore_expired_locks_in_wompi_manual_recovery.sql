-- Sandbox-only parity fix; preserve TEST environment checks and WOMPI_TEST_MERCHANT_DASHBOARD audit source.
-- Expired active/grace locks do not block manual attestation; pending locks still do.
BEGIN;
DO $migration$
DECLARE
  v_definition text;
  v_old text := $old$  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_locks l
      WHERE l.customer_phone_hash=v_phone_hash AND l.reference<>v_order_reference
        AND l.status IN ('active','pending','terminal_grace')) THEN$old$;
  v_new text := $new$  IF EXISTS (SELECT 1 FROM public.storefront_wompi_checkout_locks l
      WHERE l.customer_phone_hash=v_phone_hash AND l.reference<>v_order_reference
        AND (l.status='pending' OR (l.status IN ('active','terminal_grace') AND l.expires_at>now()))) THEN$new$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_definition
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname='verify_storefront_wompi_no_transaction'
    AND pg_get_function_identity_arguments(p.oid)='p_attempt_reference text, p_admin_user_id uuid, p_confirmed boolean';
  IF v_definition IS NULL OR position(v_old in v_definition)=0 THEN
    RAISE EXCEPTION 'Expected Sandbox function body not found; migration aborted';
  END IF;
  EXECUTE replace(v_definition,v_old,v_new);
END
$migration$;
REVOKE ALL ON FUNCTION public.verify_storefront_wompi_no_transaction(text,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.verify_storefront_wompi_no_transaction(text,uuid,boolean) TO service_role;
COMMIT;
