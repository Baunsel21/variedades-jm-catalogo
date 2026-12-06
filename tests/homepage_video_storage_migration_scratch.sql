\set ON_ERROR_STOP on

DO $contract$
DECLARE
  v_public boolean;
  v_size bigint;
  v_types text[];
BEGIN
  SELECT b.public,b.file_size_limit,b.allowed_mime_types
  INTO v_public,v_size,v_types
  FROM storage.buckets b WHERE b.id='sirevya-sandbox-homepage-video';
  IF v_public IS DISTINCT FROM true OR v_size IS DISTINCT FROM 20971520
     OR v_types IS DISTINCT FROM ARRAY['video/mp4','video/webm']::text[] THEN
    RAISE EXCEPTION 'TEST FAILED: video bucket must be public, 20 MiB, MP4/WebM only';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid='storage.objects'::regclass
      AND p.polname='homepage_video_admin_insert'
      AND p.polcmd='a' AND p.polqual IS NULL
      AND p.polroles=ARRAY[(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='authenticated')]::oid[]
  ) THEN
    RAISE EXCEPTION 'TEST FAILED: expected authenticated INSERT-only video policy is missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid='storage.objects'::regclass
      AND pg_catalog.pg_get_expr(COALESCE(p.polqual,p.polwithcheck),p.polrelid) ILIKE '%sirevya-sandbox-homepage-video%'
      AND p.polcmd IN ('r','w','d','*')
  ) THEN
    RAISE EXCEPTION 'TEST FAILED: migration added a video SELECT/UPDATE/DELETE policy';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
    WHERE p.polrelid='storage.objects'::regclass
      AND p.polname='homepage_video_admin_insert'
      AND (p.polqual IS NOT NULL OR pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid) NOT ILIKE '%is_store_admin%')
  ) THEN
    RAISE EXCEPTION 'TEST FAILED: video policy must require the server-side admin guard';
  END IF;
END
$contract$;

BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
SET LOCAL sirevya.test_admin='true';
INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
  ('sirevya-sandbox-homepage-video','homepage-video/11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.mp4','{"mimetype":"video/mp4"}'::jsonb),
  ('sirevya-sandbox-homepage-video','homepage-video/11111111-1111-4111-8111-111111111111/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.webm','{"mimetype":"video/webm"}'::jsonb);

DO $delete_denied$
DECLARE v_deleted integer;
BEGIN
  DELETE FROM storage.objects
  WHERE bucket_id='sirevya-sandbox-homepage-video'
    AND name='homepage-video/11111111-1111-4111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.mp4';
  GET DIAGNOSTICS v_deleted=ROW_COUNT;
  IF v_deleted<>0 THEN RAISE EXCEPTION 'TEST FAILED: RLS allowed deletion of a homepage video'; END IF;
END
$delete_denied$;

DO $denials$
DECLARE
  v_denied boolean;
BEGIN
  v_denied:=false;
  BEGIN
    INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
      ('sirevya-sandbox-homepage-video','homepage-video/11111111-1111-4111-8111-111111111111/cccccccc-cccc-4ccc-8ccc-cccccccccccc.mp4','{"mimetype":"application/pdf"}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_denied:=true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: unexpected MIME type was accepted'; END IF;

  v_denied:=false;
  BEGIN
    INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
      ('sirevya-sandbox-homepage-video','homepage-video/22222222-2222-4222-8222-222222222222/dddddddd-dddd-4ddd-8ddd-dddddddddddd.mp4','{"mimetype":"video/mp4"}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_denied:=true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: foreign user folder was accepted'; END IF;

  v_denied:=false;
  BEGIN
    INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
      ('sirevya-sandbox-homepage-video','homepage-video/11111111-1111-4111-8111-111111111111/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.avi','{"mimetype":"video/mp4"}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_denied:=true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: unsupported video extension was accepted'; END IF;
END
$denials$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
SET LOCAL sirevya.test_admin='false';
DO $non_admin$
DECLARE v_denied boolean:=false;
BEGIN
  BEGIN
    INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
      ('sirevya-sandbox-homepage-video','homepage-video/11111111-1111-4111-8111-111111111111/ffffffff-ffff-4fff-8fff-ffffffffffff.mp4','{"mimetype":"video/mp4"}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_denied:=true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: non-admin authenticated user uploaded video'; END IF;
END
$non_admin$;
RESET ROLE;

SET LOCAL ROLE anon;
SET LOCAL request.jwt.claim.sub='';
SET LOCAL sirevya.test_admin='true';
DO $anon_denial$
DECLARE v_denied boolean:=false;
BEGIN
  BEGIN
    INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
      ('sirevya-sandbox-homepage-video','homepage-video/11111111-1111-4111-8111-111111111111/99999999-9999-4999-8999-999999999999.mp4','{"mimetype":"video/mp4"}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_denied:=true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: anonymous user uploaded video'; END IF;
  IF (SELECT count(*) FROM storage.objects)<>0 THEN
    RAISE EXCEPTION 'TEST FAILED: public bucket must not grant object listing through RLS';
  END IF;
END
$anon_denial$;
ROLLBACK;

DO $webp_preserved$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='sirevya-sandbox-admin' AND public IS TRUE)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid='storage.objects'::regclass AND polname='homepage_admin_webp_insert') THEN
    RAISE EXCEPTION 'TEST FAILED: existing WebP bucket or insert policy was lost';
  END IF;
END
$webp_preserved$;

DO $pass$
BEGIN
  RAISE NOTICE 'PASS: bounded public video bucket; MP4/WebM admin inserts; wrong MIME/path/admin/anon denied; RLS blocks object listing and deletion; existing WebP bucket/policy preserved.';
END
$pass$;
