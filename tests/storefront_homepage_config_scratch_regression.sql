\set ON_ERROR_STOP on

DO $acl$
DECLARE
  v_fn regprocedure;
  v_fn_list regprocedure[] := ARRAY[
    'public.get_public_homepage_config()'::regprocedure,
    'public.admin_get_homepage_config()'::regprocedure,
    'public.admin_save_homepage_config(jsonb)'::regprocedure
  ];
  v_bucket_public boolean;
  v_bucket_limit bigint;
  v_bucket_mimes text[];
BEGIN
  FOREACH v_fn IN ARRAY v_fn_list LOOP
    IF (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid=v_fn::oid) IS DISTINCT FROM true
       OR NOT (SELECT p.proconfig @> ARRAY['search_path=pg_catalog']::text[]
               FROM pg_catalog.pg_proc p WHERE p.oid=v_fn::oid) THEN
      RAISE EXCEPTION 'TEST FAILED: % must be SECURITY DEFINER with a locked search_path',v_fn;
    END IF;
    IF has_function_privilege('service_role',v_fn,'EXECUTE') THEN
      RAISE EXCEPTION 'TEST FAILED: service_role can execute %',v_fn;
    END IF;
  END LOOP;
  IF NOT has_function_privilege('anon','public.get_public_homepage_config()','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.get_public_homepage_config()','EXECUTE')
     OR has_function_privilege('anon','public.admin_get_homepage_config()','EXECUTE')
     OR has_function_privilege('anon','public.admin_save_homepage_config(jsonb)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.admin_get_homepage_config()','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.admin_save_homepage_config(jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED: homepage RPC execute ACL is not least-privilege';
  END IF;
  IF has_table_privilege('anon','public.store_settings','SELECT')
     OR has_table_privilege('authenticated','public.store_settings','SELECT')
     OR has_table_privilege('anon','public.store_settings','UPDATE')
     OR has_table_privilege('authenticated','public.store_settings','UPDATE') THEN
    RAISE EXCEPTION 'TEST FAILED: direct store_settings access was granted';
  END IF;
  IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid='public.store_settings'::regclass)
     OR NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid='storage.objects'::regclass) THEN
    RAISE EXCEPTION 'TEST FAILED: settings/storage RLS must remain enabled';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_policy p WHERE p.polrelid='storage.objects'::regclass)<>1
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_policy p
       WHERE p.polrelid='storage.objects'::regclass AND p.polname='homepage_admin_webp_insert'
         AND p.polcmd='a' AND p.polqual IS NULL
         AND p.polroles=ARRAY[(SELECT r.oid FROM pg_catalog.pg_roles r WHERE r.rolname='authenticated')]::oid[]
         AND pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid) ILIKE '%sirevya-sandbox-admin%'
         AND pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid) ILIKE '%homepage/%'
         AND pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid) ILIKE '%image/webp%'
         AND pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid) ILIKE '%is_store_admin%'
     ) THEN
    RAISE EXCEPTION 'TEST FAILED: only the authenticated Sandbox WebP INSERT policy should exist';
  END IF;
  IF NOT has_table_privilege('authenticated','storage.objects','INSERT') THEN
    RAISE EXCEPTION 'TEST FAILED: authenticated is missing the storage INSERT grant';
  END IF;
  SELECT b.public,b.file_size_limit,b.allowed_mime_types
    INTO v_bucket_public,v_bucket_limit,v_bucket_mimes
  FROM storage.buckets b WHERE b.id='sirevya-sandbox-admin' AND b.name='sirevya-sandbox-admin';
  IF v_bucket_public IS DISTINCT FROM true OR v_bucket_limit IS DISTINCT FROM 5242880
     OR v_bucket_mimes IS DISTINCT FROM ARRAY['image/webp']::text[] THEN
    RAISE EXCEPTION 'TEST FAILED: homepage image bucket must be public Sandbox WebP-only, capped at 5 MiB';
  END IF;
  IF EXISTS (SELECT 1 FROM storage.buckets WHERE id='sirevya-sandbox-homepage-video')
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid='storage.objects'::regclass AND polname='homepage_video_admin_insert') THEN
    RAISE EXCEPTION 'TEST FAILED: this image-only runtime must not add video storage';
  END IF;
END
$acl$;

-- A missing identity and a non-admin must be denied by both admin RPCs.
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='';
DO $denied_admin$
DECLARE v_denied boolean;
BEGIN
  v_denied:=false;
  BEGIN PERFORM public.admin_get_homepage_config();
  EXCEPTION WHEN insufficient_privilege THEN v_denied:=true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: admin getter accepted missing auth'; END IF;
  v_denied:=false;
  BEGIN PERFORM public.admin_save_homepage_config('{}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_denied:=true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: admin save accepted missing auth'; END IF;

  PERFORM set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',true);
  v_denied:=false;
  BEGIN PERFORM public.admin_get_homepage_config();
  EXCEPTION WHEN insufficient_privilege THEN v_denied:=true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: admin getter accepted non-admin'; END IF;
  v_denied:=false;
  BEGIN PERFORM public.admin_save_homepage_config('{}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_denied:=true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: admin save accepted non-admin'; END IF;
END
$denied_admin$;
ROLLBACK;

-- The RPC keeps all four legacy rows, with only the three commercial sections active/visible.
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
DO $admin_config$
DECLARE
  v_config jsonb := $json$
  {
    "version":1,
    "slide_interval_ms":7000,
    "banners":[],
    "categories":[],
    "sections":[
      {"key":"best_sellers","title":"Más vendidos","active":true,"product_limit":8,"show_view_more":true,"sort_order":0,"layout":"rail","product_ids":[]},
      {"key":"promotions","title":"Promociones","active":true,"product_limit":8,"show_view_more":true,"sort_order":1,"layout":"grid","product_ids":[]},
      {"key":"favorites","title":"Favoritos","active":false,"product_limit":8,"show_view_more":false,"sort_order":99,"layout":"rail","product_ids":[]},
      {"key":"special_offers","title":"Ofertas especiales","active":true,"product_limit":8,"show_view_more":true,"sort_order":2,"layout":"grid","product_ids":[]}
    ]
  }
  $json$::jsonb;
  v_bad jsonb;
  v_denied boolean;
BEGIN
  IF public.admin_save_homepage_config(v_config) IS DISTINCT FROM v_config THEN
    RAISE EXCEPTION 'TEST FAILED: save did not return the submitted configuration';
  END IF;
  IF public.admin_get_homepage_config() IS DISTINCT FROM v_config THEN
    RAISE EXCEPTION 'TEST FAILED: admin getter did not retain the legacy favorites row';
  END IF;

  v_bad:=jsonb_set(v_config,'{sections,2,active}','true'::jsonb);
  v_denied:=false;
  BEGIN PERFORM public.admin_save_homepage_config(v_bad);
  EXCEPTION WHEN SQLSTATE '22023' THEN v_denied:=true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: active legacy favorites row was accepted'; END IF;

  v_bad:=jsonb_set(v_config,'{sections,2,show_view_more}','true'::jsonb);
  v_denied:=false;
  BEGIN PERFORM public.admin_save_homepage_config(v_bad);
  EXCEPTION WHEN SQLSTATE '22023' THEN v_denied:=true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: visible legacy favorites row was accepted'; END IF;

  v_bad:=jsonb_set(v_config,'{sections,1,sort_order}','0'::jsonb);
  v_denied:=false;
  BEGIN PERFORM public.admin_save_homepage_config(v_bad);
  EXCEPTION WHEN SQLSTATE '22023' THEN v_denied:=true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: duplicate commercial sort_order was accepted'; END IF;

  v_bad:=jsonb_set(v_config,'{sections}',(v_config->'sections')-3);
  v_denied:=false;
  BEGIN PERFORM public.admin_save_homepage_config(v_bad);
  EXCEPTION WHEN SQLSTATE '22023' THEN v_denied:=true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: missing commercial section was accepted'; END IF;

  v_bad:=jsonb_set(v_config,'{sections,1,active}','false'::jsonb);
  PERFORM public.admin_save_homepage_config(v_bad);
  IF public.admin_get_homepage_config() IS DISTINCT FROM v_bad THEN
    RAISE EXCEPTION 'TEST FAILED: admin getter lost valid inactive section state';
  END IF;
  PERFORM public.admin_save_homepage_config(v_config);
END
$admin_config$;
COMMIT;

-- Public output is active-only, contains the exact commercial section contract, and never exposes favorites.
BEGIN;
SET LOCAL ROLE anon;
SET LOCAL request.jwt.claim.sub='';
DO $public_get$
DECLARE v_public jsonb;
BEGIN
  v_public:=public.get_public_homepage_config();
  IF jsonb_typeof(v_public)<>'object'
     OR v_public->'version'<>'1'::jsonb
     OR v_public->'slide_interval_ms'<>'7000'::jsonb
     OR jsonb_array_length(v_public->'banners')<>0
     OR jsonb_array_length(v_public->'categories')<>0
     OR jsonb_array_length(v_public->'sections')<>3
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_public->'sections') e(value) WHERE e.value->'active'<>'true'::jsonb)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_public->'sections') e(value) WHERE e.value->>'key'='favorites')
     OR (SELECT array_agg(e.value->>'key' ORDER BY (e.value->>'sort_order')::integer)
         FROM jsonb_array_elements(v_public->'sections') e(value))<>
        ARRAY['best_sellers','promotions','special_offers']::text[] THEN
    RAISE EXCEPTION 'TEST FAILED: public getter leaked inactive/non-commercial sections or broke the three-section contract: %',v_public;
  END IF;
END
$public_get$;
COMMIT;

-- The image bucket accepts only admin WebP objects under the authenticated user's UUID prefix.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES ('homepage-unrelated-test','homepage-unrelated-test',true,5242880,ARRAY['image/webp']::text[]);
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
INSERT INTO storage.objects(bucket_id,name,metadata)
VALUES ('sirevya-sandbox-admin',
        'homepage/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/cccccccc-cccc-4ccc-8ccc-cccccccccccc.webp',
        '{"mimetype":"image/webp"}'::jsonb);
DO $upload_denials$
DECLARE v_denied boolean;
BEGIN
  v_denied:=false;
  BEGIN INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
    ('sirevya-sandbox-admin','homepage/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.webp','{"mimetype":"image/webp"}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_denied:=true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: upload to another user prefix was accepted'; END IF;

  v_denied:=false;
  BEGIN INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
    ('sirevya-sandbox-admin','homepage/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/dddddddd-dddd-4ddd-8ddd-dddddddddddd.png','{"mimetype":"image/webp"}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_denied:=true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: non-WebP extension was accepted'; END IF;

  v_denied:=false;
  BEGIN INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
    ('sirevya-sandbox-admin','homepage/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/ffffffff-ffff-4fff-8fff-ffffffffffff.webp','{"mimetype":"image/png"}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_denied:=true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: non-WebP MIME was accepted'; END IF;

  v_denied:=false;
  BEGIN INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
    ('homepage-unrelated-test','homepage/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/12121212-1212-4212-8212-121212121212.webp','{"mimetype":"image/webp"}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_denied:=true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: upload to a non-Sandbox homepage bucket was accepted'; END IF;
END
$upload_denials$;
COMMIT;

BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
DO $non_admin_upload$
DECLARE v_denied boolean:=false;
BEGIN
  BEGIN INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
    ('sirevya-sandbox-admin','homepage/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/34343434-3434-4434-8434-343434343434.webp','{"mimetype":"image/webp"}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_denied:=true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: non-admin upload was accepted'; END IF;
END
$non_admin_upload$;
COMMIT;

BEGIN;
SET LOCAL ROLE anon;
SET LOCAL request.jwt.claim.sub='';
DO $anon_upload$
DECLARE v_denied boolean:=false;
BEGIN
  BEGIN INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
    ('sirevya-sandbox-admin','homepage/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/56565656-5656-4656-8656-565656565656.webp','{"mimetype":"image/webp"}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_denied:=true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'TEST FAILED: anonymous upload was accepted'; END IF;
END
$anon_upload$;
COMMIT;

DO $final$
BEGIN
  IF (SELECT count(*) FROM storage.objects)<>1 THEN
    RAISE EXCEPTION 'TEST FAILED: denied uploads left rows or the valid WebP was lost';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM storage.objects
    WHERE bucket_id='sirevya-sandbox-admin'
      AND name='homepage/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/cccccccc-cccc-4ccc-8ccc-cccccccccccc.webp'
      AND metadata->>'mimetype'='image/webp'
  ) THEN
    RAISE EXCEPTION 'TEST FAILED: valid user-scoped WebP was not retained';
  END IF;
  RAISE NOTICE 'PASS: Sandbox homepage RPC ACL, active-only public getter, three commercial sections, inactive favorites row, and WebP-only user-scoped Storage policy.';
END
$final$;
