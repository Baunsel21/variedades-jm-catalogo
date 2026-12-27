BEGIN;

DO $preflight$
BEGIN
  IF to_regprocedure('public.get_public_catalog()') IS NULL
     OR to_regprocedure('public.get_public_catalog_readonly()') IS NULL
     OR to_regprocedure('public.get_public_product_descriptions()') IS NULL THEN
    RAISE EXCEPTION 'Public catalog read-only replacement requires all existing catalog RPCs.';
  END IF;
END;
$preflight$;

-- Preserve the public RPC contract while removing reservation cleanup from a
-- read request. Reservation cleanup must not be triggered by anonymous catalog reads.
CREATE OR REPLACE FUNCTION public.get_public_catalog()
RETURNS TABLE(
  id uuid,
  code text,
  name text,
  category text,
  quantity integer,
  sale_price numeric,
  image_url text,
  colors text[],
  sizes text[],
  variants jsonb
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT c.id, c.code, c.name, c.category, c.quantity, c.sale_price,
         c.image_url, c.colors, c.sizes, c.variants
    FROM public.get_public_catalog_readonly() AS c
   ORDER BY c.category ASC, c.name ASC;
$function$;

-- SEO description lookup also used the legacy RPC only to obtain the public
-- product set. Point it directly at the read-only implementation.
CREATE OR REPLACE FUNCTION public.get_public_product_descriptions()
RETURNS TABLE(id text, description text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p.id::text, COALESCE(p.description, '')::text
    FROM public.products AS p
   WHERE NULLIF(BTRIM(COALESCE(p.description, '')), '') IS NOT NULL
     AND EXISTS (
       SELECT 1
         FROM public.get_public_catalog_readonly() AS public_product
        WHERE public_product.id = p.id
     );
$function$;

COMMIT;
