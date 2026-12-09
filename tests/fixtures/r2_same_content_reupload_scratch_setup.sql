\set ON_ERROR_STOP on
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE SCHEMA auth;
CREATE SCHEMA sirevya_private;
CREATE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION public.is_store_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $$ SELECT auth.uid()='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid $$;
CREATE FUNCTION sirevya_private.r2_product_key_is_valid(p_object_key text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog
AS $$ SELECT coalesce(p_object_key ~* '^products/[A-Za-z0-9_-]{1,80}/(gallery|variants|size-guide)/[A-Za-z0-9_-]{1,120}\.(webp|jpe?g|png|gif|avif)$',false) $$;
CREATE TABLE sirevya_private.r2_reference_serialization(
  singleton_id smallint PRIMARY KEY CHECK(singleton_id=1),
  generation bigint NOT NULL DEFAULT 0
);
INSERT INTO sirevya_private.r2_reference_serialization(singleton_id,generation) VALUES(1,0);
CREATE FUNCTION sirevya_private.r2_serialize_reference_writes() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,sirevya_private,pg_temp
AS $$ BEGIN UPDATE sirevya_private.r2_reference_serialization SET generation=generation+1 WHERE singleton_id=1; IF NOT FOUND THEN RAISE EXCEPTION 'serialization row missing'; END IF; END $$;
CREATE TABLE sirevya_private.r2_product_image_state(
  object_key text PRIMARY KEY,
  state text NOT NULL,
  operation_token uuid,
  lease_until timestamptz,
  content_sha256 text,
  last_error_code text,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION public.sirevya_begin_r2_product_image_upload(p_object_key text,p_operation_token uuid,p_sha256 text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog
AS $$ SELECT '{}'::jsonb $$;
