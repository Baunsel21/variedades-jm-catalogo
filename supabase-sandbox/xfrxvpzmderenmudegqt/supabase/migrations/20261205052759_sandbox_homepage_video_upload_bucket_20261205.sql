-- Sandbox-only, additive storage bucket for configurable homepage video banners.
-- Does not alter the existing WebP bucket, grant table permissions, or add list/update/delete policies.
DO $preflight$
DECLARE
  v_expected_policy_expr constant text :=
    'bucket_id=''sirevya-sandbox-homepage-video''::textandname~''^homepage-video/''::text||uid::text||''/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]mp4|webm$''::textandmetadata->>''mimetype''::text=''video/mp4''::textormetadata->>''mimetype''::text=''video/webm''::textandis_store_admin';
  v_bucket_count integer;
  v_policy_count integer;
BEGIN
  IF to_regclass('storage.buckets') IS NULL
     OR to_regclass('storage.objects') IS NULL
     OR to_regprocedure('auth.uid()') IS NULL
     OR to_regprocedure('public.is_store_admin()') IS NULL
     OR to_regrole('anon') IS NULL
     OR to_regrole('authenticated') IS NULL
     OR to_regrole('service_role') IS NULL THEN
    RAISE EXCEPTION 'HOMEPAGE_VIDEO_STORAGE_PREFLIGHT_REQUIRED_OBJECT_OR_ROLE_MISSING';
  END IF;

  IF (SELECT p.prorettype FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('auth.uid()')) IS DISTINCT FROM 'uuid'::regtype
     OR (SELECT p.prorettype FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.is_store_admin()')) IS DISTINCT FROM 'boolean'::regtype
     OR (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.is_store_admin()')) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'HOMEPAGE_VIDEO_STORAGE_PREFLIGHT_ADMIN_OR_AUTH_FUNCTION_CONTRACT_MISMATCH';
  END IF;

  IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid='storage.objects'::regclass)
     OR NOT has_table_privilege('authenticated','storage.objects','INSERT') THEN
    RAISE EXCEPTION 'HOMEPAGE_VIDEO_STORAGE_PREFLIGHT_STORAGE_RLS_OR_AUTH_INSERT_MISSING';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    WHERE a.attrelid='storage.buckets'::regclass AND a.attnum>0 AND NOT a.attisdropped
      AND a.attname IN ('id','name','public','file_size_limit','allowed_mime_types')
    GROUP BY a.attrelid
    HAVING count(*)<>5
  ) OR EXISTS (
    SELECT 1 FROM (VALUES
      ('storage.buckets','id','text'),
      ('storage.buckets','name','text'),
      ('storage.buckets','public','boolean'),
      ('storage.buckets','file_size_limit','bigint'),
      ('storage.buckets','allowed_mime_types','text[]'),
      ('storage.objects','bucket_id','text'),
      ('storage.objects','name','text'),
      ('storage.objects','metadata','jsonb')
    ) AS expected(relation_name,column_name,expected_type)
    WHERE (SELECT pg_catalog.format_type(a.atttypid,a.atttypmod)
           FROM pg_catalog.pg_attribute a
           WHERE a.attrelid=to_regclass(expected.relation_name)
             AND a.attname=expected.column_name AND a.attnum>0 AND NOT a.attisdropped)
          IS DISTINCT FROM expected.expected_type
  ) THEN
    RAISE EXCEPTION 'HOMEPAGE_VIDEO_STORAGE_PREFLIGHT_STORAGE_COLUMN_CONTRACT_MISMATCH';
  END IF;

  SELECT count(*) INTO v_bucket_count
  FROM storage.buckets b
  WHERE b.id='sirevya-sandbox-homepage-video' OR b.name='sirevya-sandbox-homepage-video';
  IF v_bucket_count>0 AND NOT EXISTS (
    SELECT 1 FROM storage.buckets b
    WHERE b.id='sirevya-sandbox-homepage-video'
      AND b.name='sirevya-sandbox-homepage-video'
      AND b.public IS TRUE
      AND b.file_size_limit=20971520
      AND b.allowed_mime_types=ARRAY['video/mp4','video/webm']::text[]
  ) THEN
    RAISE EXCEPTION 'HOMEPAGE_VIDEO_STORAGE_PREFLIGHT_BUCKET_NAME_OR_CONFIG_COLLISION';
  END IF;

  SELECT count(*) INTO v_policy_count
  FROM pg_catalog.pg_policy p
  WHERE p.polrelid='storage.objects'::regclass
    AND p.polname='homepage_video_admin_insert';
  IF v_policy_count>0 AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid='storage.objects'::regclass
      AND p.polname='homepage_video_admin_insert'
      AND p.polcmd='a'
      AND p.polpermissive IS TRUE
      AND p.polqual IS NULL
      AND p.polroles=ARRAY[(SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname='authenticated')]::oid[]
      AND replace(replace(regexp_replace(lower(pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid)),'[[:space:]()]','','g'),'public.',''),'auth.','')=v_expected_policy_expr
      AND EXISTS (SELECT 1 FROM pg_catalog.pg_depend d
                  WHERE d.classid='pg_catalog.pg_policy'::regclass AND d.objid=p.oid
                    AND d.refclassid='pg_catalog.pg_proc'::regclass
                    AND d.refobjid=to_regprocedure('public.is_store_admin()'))
      AND EXISTS (SELECT 1 FROM pg_catalog.pg_depend d
                  WHERE d.classid='pg_catalog.pg_policy'::regclass AND d.objid=p.oid
                    AND d.refclassid='pg_catalog.pg_proc'::regclass
                    AND d.refobjid=to_regprocedure('auth.uid()'))
  ) THEN
    RAISE EXCEPTION 'HOMEPAGE_VIDEO_STORAGE_PREFLIGHT_POLICY_NAME_COLLISION';
  END IF;
END
$preflight$;

INSERT INTO storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
VALUES ('sirevya-sandbox-homepage-video','sirevya-sandbox-homepage-video',true,20971520,ARRAY['video/mp4','video/webm']::text[])
ON CONFLICT (id) DO NOTHING;

DO $policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid='storage.objects'::regclass AND p.polname='homepage_video_admin_insert'
  ) THEN
    CREATE POLICY homepage_video_admin_insert ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (
        bucket_id='sirevya-sandbox-homepage-video'
        AND name ~ ('^homepage-video/' || auth.uid()::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](mp4|webm)$')
        AND (metadata->>'mimetype'='video/mp4' OR metadata->>'mimetype'='video/webm')
        AND public.is_store_admin()
      );
  END IF;
END
$policy$;
