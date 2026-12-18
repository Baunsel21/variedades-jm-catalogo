-- Sandbox-only least-privilege correction for direct browser table access.
-- This migration is intentionally kept under the isolated Sandbox workdir.
-- It changes ACLs only; it does not alter rows, orders, inventory, reservations,
-- policies, triggers, sequences, default privileges, or Production.
BEGIN;

DO $preflight$
DECLARE
  v_rls_count integer;
  v_browser_cleanup_cron boolean := false;
BEGIN
  IF to_regclass('public.products') IS NULL
     OR to_regclass('public.inventory_reservations') IS NULL
     OR to_regclass('public.web_orders') IS NULL THEN
    RAISE EXCEPTION 'Sandbox ACL preflight failed: required table missing.';
  END IF;

  SELECT count(*) INTO v_rls_count
  FROM pg_class c
  WHERE c.oid IN (
    'public.products'::regclass,
    'public.inventory_reservations'::regclass,
    'public.web_orders'::regclass
  )
  AND c.relrowsecurity;
  IF v_rls_count <> 3 THEN
    RAISE EXCEPTION 'Sandbox ACL preflight failed: RLS must remain enabled on products, inventory_reservations, and web_orders.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies p
    WHERE p.schemaname='public' AND p.tablename='products'
      AND 'authenticated'::name = ANY(p.roles)
      AND p.cmd IN ('ALL','INSERT','UPDATE','DELETE')
      AND (coalesce(p.qual,'') || ' ' || coalesce(p.with_check,'')) ILIKE '%is_store_admin%'
  ) THEN
    RAISE EXCEPTION 'Sandbox ACL preflight failed: authenticated products admin/owner policy is missing.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies p
    WHERE p.schemaname='public' AND p.tablename='inventory_reservations'
      AND 'anon'::name = ANY(p.roles)
      AND 'authenticated'::name = ANY(p.roles)
      AND p.cmd='ALL'
      AND coalesce(p.qual,'')='false'
      AND coalesce(p.with_check,'')='false'
  ) THEN
    RAISE EXCEPTION 'Sandbox ACL preflight failed: the deny-all browser policy on inventory_reservations is missing.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies p
    WHERE p.schemaname='public' AND p.tablename='web_orders'
      AND 'authenticated'::name = ANY(p.roles)
      AND p.cmd='SELECT'
      AND coalesce(p.qual,'') ILIKE '%is_store_admin%'
  ) THEN
    RAISE EXCEPTION 'Sandbox ACL preflight failed: authenticated admin read policy on web_orders is missing.';
  END IF;

  -- Reservation maintenance must never depend on browser-role table grants.
  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE $cron_check$
      SELECT EXISTS (
        SELECT 1 FROM cron.job
        WHERE active
          AND username IN ('anon','authenticated')
          AND (command ILIKE '%cleanup_inventory_reservations%'
               OR command ILIKE '%release_expired_inventory_reservations%')
      )
    $cron_check$ INTO v_browser_cleanup_cron;
    IF v_browser_cleanup_cron THEN
      RAISE EXCEPTION 'Sandbox ACL preflight failed: active reservation cleanup cron is owned by a browser role.';
    END IF;
  END IF;
END;
$preflight$;

-- Reservation rows are only accessed by trusted server paths and the
-- postgres-owned maintenance triggers/cron. Browser roles receive no direct ACL.
REVOKE ALL PRIVILEGES ON TABLE public.inventory_reservations
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.inventory_reservations
  TO service_role;

-- Keep anonymous SELECT compatibility for the legacy products relation,
-- but never let anonymous clients write directly. The existing RLS policy
-- continues to restrict authenticated CRUD to the store admin/owner.
REVOKE ALL PRIVILEGES ON TABLE public.products FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.products TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.products TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.products TO service_role;

-- Visitors cannot read or mutate web_orders directly. The authenticated
-- administrator keeps SELECT under the existing is_store_admin() RLS policy.
REVOKE ALL PRIVILEGES ON TABLE public.web_orders
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.web_orders TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.web_orders TO service_role;

COMMIT;
