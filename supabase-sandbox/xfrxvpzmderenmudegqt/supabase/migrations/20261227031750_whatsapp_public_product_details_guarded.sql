BEGIN;
ALTER FUNCTION public.get_public_catalog() SET search_path = pg_catalog, public, pg_temp;
CREATE OR REPLACE FUNCTION public.get_public_product_details_for_product(p_product_id uuid)
RETURNS TABLE(id uuid, description text, size_guide text, size_guide_image text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT p.id,
         coalesce(p.description, ''),
         coalesce(p.size_guide, ''),
         coalesce(p.size_guide_image, '')
    FROM public.products AS p
   WHERE p.id = p_product_id
     AND EXISTS (
       SELECT 1
         FROM public.get_public_catalog() AS c
        WHERE c.id = p.id
          AND c.quantity > 0
     )
   LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public.get_public_product_details_for_product(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_product_details_for_product(uuid) TO anon, authenticated, service_role;
COMMIT;