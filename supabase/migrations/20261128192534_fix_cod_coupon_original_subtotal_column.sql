-- The COD coupon RPC must persist the original cart subtotal in the existing web_orders.subtotal column.
-- The table has no original_subtotal column; the legacy COD writer already uses subtotal for this value.
BEGIN;
DO $migration$
DECLARE
  v_definition text;
  v_old text := 'SET original_subtotal=round((v_quote->>''original_subtotal'')::numeric,0),';
  v_new text := 'SET subtotal=round((v_quote->>''original_subtotal'')::numeric,0),';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_definition
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname='create_contra_delivery_order_with_coupon'
    AND pg_get_function_identity_arguments(p.oid)='p_client_reference text, p_customer_name text, p_customer_cedula text, p_customer_phone text, p_customer_email text, p_customer_city text, p_customer_address text, p_customer_neighborhood text, p_items jsonb, p_coupon_code text, p_expected_total numeric, p_expected_discount_total numeric, p_expected_coupon_discount_total numeric';
  IF v_definition IS NULL OR position(v_old in v_definition)=0 THEN
    RAISE EXCEPTION 'Expected COD coupon function fragment not found; migration aborted';
  END IF;
  EXECUTE replace(v_definition,v_old,v_new);
END
$migration$;
COMMIT;
