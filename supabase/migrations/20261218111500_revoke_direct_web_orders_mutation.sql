-- Remove direct browser-side writes to COD/web orders.
-- All order creation and status transitions remain behind vetted SECURITY DEFINER RPCs.
-- This migration changes ACL/policy metadata only; it does not touch business rows.
BEGIN;

DO $preflight$
DECLARE
  v_oid oid;
BEGIN
  IF to_regclass('public.web_orders') IS NULL THEN
    RAISE EXCEPTION 'WEB_ORDERS_DIRECT_WRITE_GUARD_TABLE_MISSING';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_class
     WHERE oid = 'public.web_orders'::regclass
       AND relrowsecurity
  ) THEN
    RAISE EXCEPTION 'WEB_ORDERS_DIRECT_WRITE_GUARD_RLS_REQUIRED';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_policies
     WHERE schemaname='public'
       AND tablename='web_orders'
       AND policyname='web_orders_authenticated_read'
       AND cmd='SELECT'
       AND 'authenticated'::name = ANY(roles)
  ) OR NOT has_table_privilege('authenticated','public.web_orders','SELECT') THEN
    RAISE EXCEPTION 'WEB_ORDERS_DIRECT_WRITE_GUARD_ADMIN_READ_REQUIRED';
  END IF;

  FOREACH v_oid IN ARRAY ARRAY[
    to_regprocedure('public.admin_update_web_order_status_secure(uuid,text)'),
    to_regprocedure('public.create_contra_delivery_order_with_quote(text,text,text,text,text,text,text,text,jsonb,numeric,numeric)'),
    to_regprocedure('public.create_contra_delivery_order_with_coupon(text,text,text,text,text,text,text,text,jsonb,text,numeric,numeric,numeric)'),
    to_regprocedure('public.create_contra_delivery_order_with_cedula_type(text,text,text,text,text,text,text,text,text,jsonb,text,numeric,numeric,numeric)')
  ] LOOP
    IF v_oid IS NULL OR NOT (SELECT prosecdef FROM pg_proc WHERE oid=v_oid) THEN
      RAISE EXCEPTION 'WEB_ORDERS_DIRECT_WRITE_GUARD_REQUIRED_RPC_MISSING_OR_NOT_DEFINER';
    END IF;
  END LOOP;

  IF has_function_privilege(
       'authenticated',
       'public.admin_update_web_order_status_secure(uuid,text)',
       'EXECUTE'
     ) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'WEB_ORDERS_DIRECT_WRITE_GUARD_STATUS_RPC_NOT_GRANTED';
  END IF;
END;
$preflight$;

-- The browser only reads web_orders directly. Creation and status/inventory
-- transitions use SECURITY DEFINER RPCs; service_role and the table owner keep
-- their existing server-side privileges unchanged.
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.web_orders
  FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS web_orders_authenticated_update ON public.web_orders;
GRANT SELECT ON TABLE public.web_orders TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
