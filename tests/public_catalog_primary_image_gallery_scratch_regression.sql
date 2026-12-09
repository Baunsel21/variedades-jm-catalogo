\set ON_ERROR_STOP on
CREATE TABLE public.products (
  id uuid PRIMARY KEY,
  image_url text
);
CREATE TABLE public.product_images (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES public.products(id),
  image_path text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sirevya_gallery_ungranted') THEN CREATE ROLE sirevya_gallery_ungranted NOLOGIN; END IF;
END
$roles$;

CREATE FUNCTION public.get_public_catalog_multifotos()
RETURNS TABLE(id uuid, image_paths text[])
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $baseline$
  SELECT p.id,
         COALESCE(
           array_agg(pi.image_path ORDER BY pi.sort_order, pi.created_at, pi.id)
             FILTER (WHERE pi.id IS NOT NULL),
           ARRAY[]::text[]
         ) AS image_paths
  FROM public.products AS p
  LEFT JOIN public.product_images AS pi ON pi.product_id = p.id
  GROUP BY p.id;
$baseline$;

INSERT INTO public.products(id,image_url) VALUES
  ('00000000-0000-4000-8000-000000000001','products/one/gallery/main.webp'),
  ('00000000-0000-4000-8000-000000000002',NULL),
  ('00000000-0000-4000-8000-000000000003','products/three/gallery/main.webp'),
  ('00000000-0000-4000-8000-000000000004',NULL);
INSERT INTO public.product_images(id,product_id,image_path,sort_order,created_at) VALUES
  ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','products/one/gallery/second.webp',2,'2026-12-01T00:00:00Z'),
  ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','products/one/gallery/first.webp',1,'2026-12-02T00:00:00Z'),
  ('10000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000002','products/two/gallery/later.webp',7,'2026-12-02T00:00:00Z'),
  ('10000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000002','products/two/gallery/earlier.webp',3,'2026-12-01T00:00:00Z'),
  ('10000000-0000-4000-8000-000000000005','00000000-0000-4000-8000-000000000003','products/three/gallery/main.webp',0,'2026-12-01T00:00:00Z'),
  ('10000000-0000-4000-8000-000000000006','00000000-0000-4000-8000-000000000003','products/three/gallery/extra.webp',1,'2026-12-02T00:00:00Z');

DO $reproduce_existing_defect$
DECLARE
  v_paths text[];
BEGIN
  SELECT image_paths INTO v_paths
  FROM public.get_public_catalog_multifotos()
  WHERE id='00000000-0000-4000-8000-000000000001';
  IF 'products/one/gallery/main.webp'=ANY(v_paths) THEN
    RAISE EXCEPTION 'TEST FIXTURE ERROR: the original RPC unexpectedly includes products.image_url without a matching gallery row';
  END IF;
END
$reproduce_existing_defect$;

\ir ../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261209034000_sandbox_public_catalog_primary_image_gallery_20261209.sql

DO $verify_gallery$
DECLARE
  v_paths text[];
BEGIN
  SELECT image_paths INTO v_paths FROM public.get_public_catalog_multifotos() WHERE id='00000000-0000-4000-8000-000000000001';
  IF v_paths IS DISTINCT FROM ARRAY['products/one/gallery/main.webp','products/one/gallery/first.webp','products/one/gallery/second.webp']::text[] THEN
    RAISE EXCEPTION 'TEST FAILED: primary image or ordered gallery is wrong: %',v_paths;
  END IF;

  SELECT image_paths INTO v_paths FROM public.get_public_catalog_multifotos() WHERE id='00000000-0000-4000-8000-000000000002';
  IF v_paths IS DISTINCT FROM ARRAY['products/two/gallery/earlier.webp','products/two/gallery/later.webp']::text[] THEN
    RAISE EXCEPTION 'TEST FAILED: gallery-only product order is wrong: %',v_paths;
  END IF;

  SELECT image_paths INTO v_paths FROM public.get_public_catalog_multifotos() WHERE id='00000000-0000-4000-8000-000000000003';
  IF v_paths IS DISTINCT FROM ARRAY['products/three/gallery/main.webp','products/three/gallery/extra.webp']::text[] THEN
    RAISE EXCEPTION 'TEST FAILED: the primary path was lost or duplicated: %',v_paths;
  END IF;

  SELECT image_paths INTO v_paths FROM public.get_public_catalog_multifotos() WHERE id='00000000-0000-4000-8000-000000000004';
  IF v_paths IS DISTINCT FROM ARRAY[]::text[] THEN
    RAISE EXCEPTION 'TEST FAILED: an image-free product should return an empty array, got %',v_paths;
  END IF;

  IF NOT has_function_privilege('anon','public.get_public_catalog_multifotos()','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.get_public_catalog_multifotos()','EXECUTE')
     OR NOT has_function_privilege('service_role','public.get_public_catalog_multifotos()','EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED: public catalog RPC lost required caller grants';
  END IF;
  IF has_function_privilege('sirevya_gallery_ungranted','public.get_public_catalog_multifotos()','EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED: public execution remains granted to an unrelated role';
  END IF;
END
$verify_gallery$;

SELECT 'PASS public_catalog_primary_image_gallery_scratch_regression' AS result;
