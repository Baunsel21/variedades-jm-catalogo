DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN EXECUTE 'CREATE ROLE anon NOLOGIN'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN EXECUTE 'CREATE ROLE authenticated NOLOGIN'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN EXECUTE 'CREATE ROLE service_role NOLOGIN'; END IF;
END;
$roles$;

CREATE TABLE public.products (
  id uuid PRIMARY KEY,
  code text NOT NULL,
  name text NOT NULL,
  category text NOT NULL,
  quantity integer NOT NULL,
  sale_price numeric NOT NULL,
  image_url text,
  colors text[] NOT NULL DEFAULT '{}'::text[],
  sizes text[] NOT NULL DEFAULT '{}'::text[],
  variants jsonb NOT NULL DEFAULT '[]'::jsonb
);

INSERT INTO public.products(id, code, name, category, quantity, sale_price, image_url, colors, sizes, variants) VALUES
  ('00000000-0000-4000-8000-000000000101', 'SCRATCH-READ-02', 'Blusa de prueba', 'Vestuario', 4, 42000, 'https://images.example.invalid/blusa.webp', ARRAY['Negro']::text[], ARRAY['M']::text[], '[{"color":"Negro","size":"M","stock":4}]'::jsonb),
  ('00000000-0000-4000-8000-000000000102', 'SCRATCH-READ-01', 'Bolso de prueba', 'Accesorios', 2, 55000, NULL, '{}'::text[], '{}'::text[], '[]'::jsonb);

CREATE FUNCTION public.get_public_catalog()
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
AS $catalog_base$
BEGIN
  RETURN QUERY
  SELECT p.id, p.code, p.name, p.category, p.quantity, p.sale_price, p.image_url,
         p.colors, p.sizes, p.variants
    FROM public.products AS p
   ORDER BY p.category ASC, p.name ASC;
END;
$catalog_base$;
ALTER FUNCTION public.get_public_catalog() OWNER TO postgres;
