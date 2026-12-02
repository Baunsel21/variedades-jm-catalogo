
CREATE OR REPLACE FUNCTION public.get_public_catalog_multifotos()
RETURNS TABLE(id uuid, image_paths text[])
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT p.id,
         COALESCE(
           array_agg(pi.image_path ORDER BY pi.sort_order, pi.created_at, pi.id)
             FILTER (WHERE pi.id IS NOT NULL),
           ARRAY[]::text[]
         ) AS image_paths
  FROM public.products AS p
  LEFT JOIN public.product_images AS pi ON pi.product_id = p.id
  GROUP BY p.id;
$function$;

CREATE OR REPLACE FUNCTION public.get_public_product_details()
RETURNS TABLE(id uuid, description text, size_guide text, size_guide_image text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT p.id,
         COALESCE(p.description, '') AS description,
         COALESCE(p.size_guide, '') AS size_guide,
         COALESCE(p.size_guide_image, '') AS size_guide_image
  FROM public.products AS p
  ORDER BY p.created_at DESC, p.id;
$function$;

CREATE OR REPLACE FUNCTION public.get_public_product_details_for_product(p_product_id uuid)
RETURNS TABLE(id uuid, description text, size_guide text, size_guide_image text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT p.id,
         COALESCE(p.description, '') AS description,
         COALESCE(p.size_guide, '') AS size_guide,
         COALESCE(p.size_guide_image, '') AS size_guide_image
  FROM public.products AS p
  WHERE p.id = p_product_id;
$function$;

REVOKE ALL ON FUNCTION public.get_public_catalog_multifotos() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_public_product_details() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_public_product_details_for_product(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_catalog_multifotos() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_public_product_details() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_public_product_details_for_product(uuid) TO anon, authenticated, service_role;
