BEGIN;

CREATE OR REPLACE FUNCTION public.get_public_catalog_multifotos()
RETURNS TABLE(id uuid, image_paths text[])
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT p.id,
         COALESCE(
           (
             SELECT array_agg(images.image_path ORDER BY images.priority, images.sort_order, images.created_at, images.image_id)
             FROM (
               SELECT DISTINCT ON (candidate.image_path)
                      candidate.image_path,
                      candidate.priority,
                      candidate.sort_order,
                      candidate.created_at,
                      candidate.image_id
               FROM (
                 SELECT p.image_url AS image_path,
                        0 AS priority,
                        0 AS sort_order,
                        NULL::timestamptz AS created_at,
                        NULL::uuid AS image_id
                 UNION ALL
                 SELECT pi.image_path,
                        1 AS priority,
                        pi.sort_order,
                        pi.created_at,
                        pi.id AS image_id
                 FROM public.product_images AS pi
                 WHERE pi.product_id = p.id
               ) AS candidate
               WHERE NULLIF(BTRIM(candidate.image_path), '') IS NOT NULL
               ORDER BY candidate.image_path,
                        candidate.priority,
                        candidate.sort_order,
                        candidate.created_at NULLS FIRST,
                        candidate.image_id NULLS FIRST
             ) AS images
           ),
           ARRAY[]::text[]
         ) AS image_paths
  FROM public.products AS p;
$function$;

REVOKE ALL ON FUNCTION public.get_public_catalog_multifotos() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_catalog_multifotos() TO anon, authenticated, service_role;

COMMIT;
