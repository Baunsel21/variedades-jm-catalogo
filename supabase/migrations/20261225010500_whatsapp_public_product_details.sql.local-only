-- Preparación local para consultar descripción/guía solo ante una pregunta de talla.
-- El preflight aborta si existe cualquier overload; inspeccionar contrato y permisos
-- antes de una futura migración remota, nunca sobrescribir una definición a ciegas.
BEGIN;

DO $preflight$
BEGIN
  IF to_regprocedure('public.get_public_catalog()') IS NULL THEN
    RAISE EXCEPTION 'Preflight: public.get_public_catalog() no existe; no se define el detalle de producto sin catálogo público confirmado.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc AS p
    JOIN pg_catalog.pg_namespace AS n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname='get_public_product_details_for_product'
  ) THEN
    RAISE EXCEPTION 'Preflight: ya existe una función get_public_product_details_for_product; audite sus firmas, columnas y permisos antes de reconciliar.';
  END IF;
END;
$preflight$;

CREATE FUNCTION public.get_public_product_details_for_product(p_product_id uuid)
RETURNS TABLE(id uuid, description text, size_guide text, size_guide_image text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p.id, coalesce(p.description,''), coalesce(p.size_guide,''), coalesce(p.size_guide_image,'')
    FROM public.products AS p
   WHERE p.id=p_product_id
     AND EXISTS (
       SELECT 1 FROM public.get_public_catalog() AS c
        WHERE c.id=p.id AND c.quantity>0
     )
   LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION public.get_public_product_details_for_product(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_product_details_for_product(uuid) TO anon, authenticated, service_role;

COMMIT;
