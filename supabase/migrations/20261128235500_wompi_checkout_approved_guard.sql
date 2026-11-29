BEGIN;

-- Read-only, service-role-only guard used by wompi-create-checkout. Keep this
-- separate from list_pending_wompi_orders_for_phone, whose contract is also used
-- by the webhook to detect competing pending orders.
CREATE FUNCTION public.list_wompi_checkout_guard_orders_for_phone(p_customer_phone text)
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
        o.wompi_reconciliation_required,o.coupon_reconciliation_required
      FROM public.orders o
      WHERE lower(o.payment_method)='wompi'
        AND public._storefront_coupon_normalized_phone(o.phone)=v_phone
        AND (upper(coalesce(o.payment_status,''))='APPROVED'
          OR coalesce(o.wompi_reconciliation_required,false)
          OR coalesce(o.coupon_reconciliation_required,false))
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
