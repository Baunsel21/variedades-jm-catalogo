SET search_path=pg_catalog,public;
DO $roles$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END; $roles$;
GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;
CREATE TABLE public.products(id uuid PRIMARY KEY);
CREATE TABLE public.product_images(id uuid PRIMARY KEY,product_id uuid NOT NULL REFERENCES public.products(id),user_id uuid NOT NULL,image_path text NOT NULL,sort_order integer NOT NULL DEFAULT 0,created_at timestamptz NOT NULL DEFAULT now());
INSERT INTO public.products VALUES('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
INSERT INTO public.product_images(id,product_id,user_id,image_path,sort_order,created_at) VALUES
('00000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','products/a/photo-3.webp',1,'2026-12-01T11:00:00Z'),
('00000000-0000-4000-8000-000000000002','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','products/a/photo-2.webp',0,'2026-12-01T10:00:00Z'),
('00000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','products/a/photo-1.webp',0,'2026-12-01T10:00:00Z'),
('00000000-0000-4000-8000-000000000004','22222222-2222-4222-8222-222222222222','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','products/b/photo-1.webp',0,'2026-12-02T10:00:00Z');
CREATE OR REPLACE FUNCTION public.get_public_catalog_multifotos()
RETURNS TABLE(id uuid,image_paths text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp' AS $function$
 SELECT p.id,COALESCE(array_agg(pi.image_path ORDER BY pi.sort_order,pi.created_at,pi.id) FILTER(WHERE pi.id IS NOT NULL),ARRAY[]::text[])
 FROM public.products AS p LEFT JOIN public.product_images AS pi ON pi.product_id=p.id GROUP BY p.id;
$function$;
REVOKE ALL ON FUNCTION public.get_public_catalog_multifotos() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_catalog_multifotos() TO anon,authenticated,service_role;
