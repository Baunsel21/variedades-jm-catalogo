CREATE FUNCTION public.cleanup_inventory_reservations()
RETURNS void
LANGUAGE plpgsql
AS $cleanup$
BEGIN
  RETURN;
END;
$cleanup$;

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
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $unsafe_catalog$
BEGIN
  PERFORM public.cleanup_inventory_reservations();
  RETURN QUERY
  SELECT p.id, p.code, p.name, p.category, p.quantity, p.sale_price, p.image_url,
         p.colors, p.sizes, p.variants
    FROM public.products AS p;
END;
$unsafe_catalog$;
