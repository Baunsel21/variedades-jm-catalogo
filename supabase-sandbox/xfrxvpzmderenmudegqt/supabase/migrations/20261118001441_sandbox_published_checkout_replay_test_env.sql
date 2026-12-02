BEGIN;

-- Sandbox-only follow-up: the previously installed replay function used the
-- production environment literal in its legacy attempt_issued branch. Replace
-- only that guard while preserving the rest of the already-reviewed function.
DO $do$
DECLARE
  v_definition text;
  v_old text := 'v_attempt.environment<>''prod''';
  v_new text := 'v_attempt.environment<>''test''';
BEGIN
  SELECT pg_get_functiondef(p.oid)
    INTO v_definition
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public'
     AND p.proname='start_storefront_wompi_checkout_request'
     AND pg_get_function_identity_arguments(p.oid)='p_request_id uuid, p_reference text, p_snapshot_hash text, p_cart_hash text, p_customer_phone_hash text'
   LIMIT 1;
  IF v_definition IS NULL THEN
    RAISE EXCEPTION 'Sandbox replay function not found';
  END IF;
  IF position(v_new in v_definition)>0 THEN
    NULL;
  ELSIF position(v_old in v_definition)>0 THEN
    EXECUTE replace(v_definition, v_old, v_new);
  ELSE
    RAISE EXCEPTION 'Sandbox replay function has an unexpected environment guard';
  END IF;
END
$do$;

COMMIT;
