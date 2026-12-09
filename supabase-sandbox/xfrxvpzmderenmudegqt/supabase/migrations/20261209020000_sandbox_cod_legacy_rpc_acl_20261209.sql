BEGIN;

DO $sandbox_only$
BEGIN
  IF to_regprocedure('public.create_contra_delivery_order_with_cedula_type(text,text,text,text,text,text,text,text,text,jsonb,text,numeric,numeric,numeric)') IS NULL
     OR NOT EXISTS (
       SELECT 1
         FROM pg_catalog.pg_attribute AS a
        WHERE a.attrelid = 'public.web_orders'::regclass
          AND a.attname = 'customer_cedula_type'
          AND a.attnum > 0
          AND NOT a.attisdropped
     ) THEN
    RAISE EXCEPTION 'Sandbox-only COD ACL migration refused: the typed Sandbox wrapper is absent.';
  END IF;
END;
$sandbox_only$;

-- The typed SECURITY DEFINER wrapper remains the only public checkout entry point.
-- It can still invoke these legacy functions as their owner, while direct anon/authenticated
-- calls can no longer bypass validation and persistence of customer_cedula_type.
REVOKE ALL ON FUNCTION public.create_contra_delivery_order_with_quote(
  text,text,text,text,text,text,text,text,jsonb,numeric,numeric
) FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.create_contra_delivery_order_with_coupon(
  text,text,text,text,text,text,text,text,jsonb,text,numeric,numeric,numeric
) FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
