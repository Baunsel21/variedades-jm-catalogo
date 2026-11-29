BEGIN;

-- Fail closed unless the pre-existing return RPC is unmistakably the Sandbox implementation.
-- This marker check protects against accidentally running these local migrations on Production.
DO $sandbox_only$
DECLARE v_source text;
BEGIN
  SELECT p.prosrc INTO v_source
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname='read_storefront_wompi_return_state'
     AND p.pronargs=4
     AND p.proargtypes[0]='uuid'::regtype AND p.proargtypes[1]='text'::regtype
     AND p.proargtypes[2]='text'::regtype AND p.proargtypes[3]='text'::regtype
   LIMIT 1;
  IF v_source IS NULL
     OR position('SBX-[A-Z0-9]{32}' IN v_source)=0
     OR position($marker$environment<>'test'$marker$ IN v_source)=0
     OR position('EXPIRED_BEFORE_SUBMISSION' IN v_source)=0
     OR position($marker$environment<>'prod'$marker$ IN v_source)>0 THEN
    RAISE EXCEPTION 'Sandbox-only migration refused: existing return-state RPC does not carry the Sandbox test/SBX markers';
  END IF;
END;
$sandbox_only$;


-- Read-only, service-role-only guard used by wompi-create-checkout. Keep this
-- separate from list_pending_wompi_orders_for_phone, whose contract is also used
-- by the webhook to detect competing pending orders.
CREATE OR REPLACE FUNCTION public.list_wompi_checkout_guard_orders_for_phone(p_customer_phone text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_phone text:=public._storefront_coupon_normalized_phone(p_customer_phone);
  v_orders jsonb;
BEGIN
  IF v_phone !~ '^[0-9]{10}$' THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_PHONE_INVALID');
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC,q.reference),'[]'::jsonb)
    INTO v_orders
    FROM (
      SELECT o.reference,o.created_at,o.total,o.subtotal,o.shipping,o.city,o.items,
        o.payment_status,o.transaction_id,o.coupon_id,o.coupon_code,o.coupon_discount_total,
        (coalesce(o.wompi_reconciliation_required,false)
          OR upper(coalesce(o.payment_status,''))='APPROVED_LATE'
          OR EXISTS (SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=o.reference AND a.environment='test' AND a.status='APPROVED_LATE')
          OR (upper(coalesce(o.payment_status,''))<>'APPROVED' AND EXISTS (SELECT 1
            FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=o.reference AND a.environment='test' AND a.status='APPROVED'))
        ) AS wompi_reconciliation_required,
        coalesce(o.coupon_reconciliation_required,false) AS coupon_reconciliation_required
      FROM public.orders o
      WHERE lower(o.payment_method)='wompi'
        AND public._storefront_coupon_normalized_phone(o.phone)=v_phone
        AND (upper(coalesce(o.payment_status,'')) IN ('APPROVED','APPROVED_LATE')
          OR coalesce(o.wompi_reconciliation_required,false)
          OR coalesce(o.coupon_reconciliation_required,false)
          OR EXISTS (SELECT 1 FROM public.storefront_wompi_payment_attempts a
            WHERE a.order_reference=o.reference AND a.environment='test'
              AND a.status IN ('APPROVED','APPROVED_LATE')))
      ORDER BY o.created_at DESC,o.reference
      LIMIT 1001
    ) q;

  IF jsonb_array_length(v_orders)>1000 THEN
    RETURN jsonb_build_object('success',false,'code','WOMPI_CHECKOUT_GUARD_LIMIT');
  END IF;
  RETURN jsonb_build_object('success',true,'orders',v_orders);
END;
$function$;

ALTER FUNCTION public.list_wompi_checkout_guard_orders_for_phone(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.list_wompi_checkout_guard_orders_for_phone(text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.list_wompi_checkout_guard_orders_for_phone(text)
  TO service_role;

COMMIT;
