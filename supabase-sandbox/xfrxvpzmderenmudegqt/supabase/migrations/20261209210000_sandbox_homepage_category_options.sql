-- Sandbox-only read RPC for category options in the connected homepage editor.
-- This migration adds no tables, policies, or data changes.

DO $preflight$
BEGIN
  IF to_regprocedure('auth.uid()') IS NULL
     OR to_regprocedure('public.is_store_admin()') IS NULL
     OR to_regclass('public.categories') IS NULL THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_CATEGORY_OPTIONS_PREFLIGHT_REQUIRED_DEPENDENCY_MISSING';
  END IF;
END
$preflight$;

CREATE OR REPLACE FUNCTION public.admin_get_homepage_category_options()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.is_store_admin() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'STOREFRONT_HOMEPAGE_ADMIN_REQUIRED' USING ERRCODE='42501';
  END IF;

  RETURN COALESCE(
    (SELECT jsonb_agg(
              jsonb_build_object('category_id',c.id::text,'name',c.name)
              ORDER BY c.name,c.id)
     FROM public.categories AS c),
    '[]'::jsonb
  );
END
$function$;

REVOKE ALL ON FUNCTION public.admin_get_homepage_category_options()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_get_homepage_category_options() TO authenticated;
