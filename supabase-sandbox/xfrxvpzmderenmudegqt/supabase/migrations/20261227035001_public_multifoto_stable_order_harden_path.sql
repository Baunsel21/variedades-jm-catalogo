BEGIN;
DO $migration$
DECLARE v_result text;
BEGIN
 IF to_regclass('public.products') IS NULL OR to_regclass('public.product_images') IS NULL
    OR to_regprocedure('public.get_public_catalog_multifotos()') IS NULL THEN
  RAISE EXCEPTION 'La RPC pública de multifotos o sus tablas requeridas no existen; no se aplicaron cambios.';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.product_images'::regclass AND attname='sort_order' AND atttypid='integer'::regtype AND attnum>0 AND NOT attisdropped)
 OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.product_images'::regclass AND attname='created_at' AND atttypid='timestamp with time zone'::regtype AND attnum>0 AND NOT attisdropped)
 OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.product_images'::regclass AND attname='id' AND atttypid='uuid'::regtype AND attnum>0 AND NOT attisdropped) THEN
  RAISE EXCEPTION 'public.product_images no tiene las columnas exactas necesarias para ordenar las fotos de forma estable.';
 END IF;
 SELECT pg_get_function_result('public.get_public_catalog_multifotos()'::regprocedure) INTO v_result;
 IF v_result='TABLE(id uuid, code text, name text, category text, quantity integer, sale_price numeric, image_url text, image_paths text[])' THEN
  EXECUTE $production_function$
   CREATE OR REPLACE FUNCTION public.get_public_catalog_multifotos()
   RETURNS TABLE(id uuid, code text, name text, category text, quantity integer, sale_price numeric, image_url text, image_paths text[])
   LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp'
   AS $function$
    SELECT p.id,p.code,p.name,p.category,p.quantity,p.sale_price,p.image_url,
     COALESCE(array_agg(pi.image_path ORDER BY pi.sort_order,pi.created_at,pi.id)
       FILTER (WHERE pi.image_path IS NOT NULL),ARRAY[]::text[]) AS image_paths
    FROM public.products AS p LEFT JOIN public.product_images AS pi ON pi.product_id=p.id
    GROUP BY p.id,p.code,p.name,p.category,p.quantity,p.sale_price,p.image_url
    ORDER BY p.category ASC,p.name ASC;
   $function$;
  $production_function$;
 ELSIF v_result='TABLE(id uuid, image_paths text[])' THEN
  EXECUTE $sandbox_function$
   CREATE OR REPLACE FUNCTION public.get_public_catalog_multifotos()
   RETURNS TABLE(id uuid,image_paths text[])
   LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp'
   AS $function$
    SELECT p.id,COALESCE(array_agg(pi.image_path ORDER BY pi.sort_order,pi.created_at,pi.id)
      FILTER (WHERE pi.id IS NOT NULL),ARRAY[]::text[]) AS image_paths
    FROM public.products AS p LEFT JOIN public.product_images AS pi ON pi.product_id=p.id
    GROUP BY p.id;
   $function$;
  $sandbox_function$;
 ELSE
  RAISE EXCEPTION 'Firma de get_public_catalog_multifotos no reconocida (%); se preservó la función sin cambios.',v_result;
 END IF;
END;
$migration$;
COMMIT;
