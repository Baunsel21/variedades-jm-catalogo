BEGIN;

CREATE OR REPLACE FUNCTION public.admin_list_wompi_orders_with_environment(
  p_limit integer DEFAULT 200,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  id uuid,
  reference text,
  created_at timestamptz,
  updated_at timestamptz,
  customer_name text,
  phone text,
  city text,
  address text,
  items jsonb,
  subtotal bigint,
  shipping bigint,
  total bigint,
  payment_method text,
  payment_status text,
  transaction_id text,
  coupon_code text,
  coupon_discount_total bigint,
  wompi_reconciliation_required boolean,
  coupon_reconciliation_required boolean,
  wompi_environment text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.is_store_admin() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT o.id, o.reference, o.created_at, o.updated_at, o.customer_name,
         o.phone, o.city, o.address, o.items, o.subtotal, o.shipping, o.total,
         o.payment_method, o.payment_status, o.transaction_id, o.coupon_code,
         o.coupon_discount_total, o.wompi_reconciliation_required,
         o.coupon_reconciliation_required, coalesce(latest_attempt.environment, 'unknown')
    FROM public.orders AS o
    LEFT JOIN LATERAL (
      SELECT a.environment
        FROM public.storefront_wompi_payment_attempts AS a
       WHERE a.order_reference = o.reference
       ORDER BY a.attempt_number DESC, a.updated_at DESC
       LIMIT 1
    ) AS latest_attempt ON true
   WHERE lower(coalesce(o.payment_method, '')) = 'wompi'
     AND NOT EXISTS (
       SELECT 1
         FROM public.admin_order_archive_entries AS e
        WHERE e.source = 'wompi'
          AND e.order_id = o.id
          AND e.restored_at IS NULL
          AND public._admin_order_archive_wompi_safe(
            o.reference, o.payment_method, o.payment_status, o.transaction_id,
            o.total, o.wompi_reconciliation_required, o.coupon_reconciliation_required
          )
     )
   ORDER BY coalesce(o.updated_at, o.created_at) DESC, o.created_at DESC, o.id DESC
   LIMIT least(greatest(coalesce(p_limit, 200), 1), 500)
   OFFSET least(greatest(coalesce(p_offset, 0), 0), 1000000);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_wompi_orders_with_environment(integer, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_list_wompi_orders_with_environment(integer, integer) TO authenticated;

COMMIT;
