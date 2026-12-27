BEGIN;
REVOKE ALL ON FUNCTION public.get_public_product_details() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_product_details() TO service_role;
ALTER FUNCTION public.get_public_product_details() SET search_path = pg_catalog, public, pg_temp;
DO $legacy$
BEGIN
  IF to_regprocedure('public.get_public_product_details_for_product(text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.get_public_product_details_for_product(text) FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_public_product_details_for_product(text) TO service_role';
    EXECUTE 'ALTER FUNCTION public.get_public_product_details_for_product(text) SET search_path = pg_catalog, public, pg_temp';
  END IF;
END;
$legacy$;
COMMIT;