\set ON_ERROR_STOP on
\ir storefront_homepage_scratch_setup.sql

-- Isolated Production-contract fixture. It contains only synthetic catalog rows.
ALTER TABLE public.products ADD COLUMN sale_price numeric(12,2) NOT NULL DEFAULT 0;
INSERT INTO public.categories(id,name) VALUES (900001,'Colección sintética scratch');
INSERT INTO public.products(id,name,sale_price) VALUES
  ('11111111-1111-4111-8111-111111111111','Producto sintético uno',50000),
  ('22222222-2222-4222-8222-222222222222','Producto sintético dos',80000);

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES ('product-images','product-images',true,5242880,ARRAY['image/webp']::text[]);
CREATE POLICY "product images upload"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id='product-images' AND (SELECT public.is_store_admin()));
