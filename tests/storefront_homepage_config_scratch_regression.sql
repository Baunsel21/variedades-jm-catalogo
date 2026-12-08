\set ON_ERROR_STOP on

DO $acl$
DECLARE
  v_fn regprocedure;
  v_fn_list regprocedure[] := ARRAY[
    'public.get_public_homepage_config()'::regprocedure,
    'public.admin_get_homepage_config()'::regprocedure,
    'public.admin_save_homepage_config(jsonb)'::regprocedure
  ];
BEGIN
  FOREACH v_fn IN ARRAY v_fn_list LOOP
    IF (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid=v_fn::oid) IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'TEST FAILED: % is not SECURITY DEFINER',v_fn;
    END IF;
    IF NOT (SELECT p.proconfig @> ARRAY['search_path=pg_catalog']::text[]
            FROM pg_catalog.pg_proc p WHERE p.oid=v_fn::oid) THEN
      RAISE EXCEPTION 'TEST FAILED: % does not lock search_path',v_fn;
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
    RAISE EXCEPTION 'TEST FAILED: RPC execute ACL is not least-privilege';
  END IF;
  IF has_table_privilege('anon','public.store_settings','SELECT')
     OR has_table_privilege('authenticated','public.store_settings','SELECT')
     OR has_table_privilege('anon','public.store_settings','UPDATE')
     OR has_table_privilege('authenticated','public.store_settings','UPDATE') THEN
    RAISE EXCEPTION 'TEST FAILED: direct settings SELECT/UPDATE is granted';
  END IF;
  IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid='public.store_settings'::regclass)
     OR NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid='storage.objects'::regclass) THEN
    RAISE EXCEPTION 'TEST FAILED: expected RLS is disabled';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_policy p WHERE p.polrelid='storage.objects'::regclass)<>1 THEN
    RAISE EXCEPTION 'TEST FAILED: storage policy set was unexpectedly changed';
  END IF;
  IF NOT has_table_privilege('authenticated','storage.objects','INSERT') THEN
    RAISE EXCEPTION 'TEST FAILED: authenticated is missing the storage INSERT grant';
  END IF;
END
$acl$;

-- Unauthenticated and non-admin principals cannot read/write the admin RPCs or settings.
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='';
DO $no_admin$
DECLARE
  v_blocked boolean;
BEGIN
  v_blocked:=false;
  BEGIN PERFORM public.admin_get_homepage_config();
  EXCEPTION WHEN insufficient_privilege THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: admin_get accepted missing auth'; END IF;

  v_blocked:=false;
  BEGIN PERFORM public.admin_save_homepage_config('{}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: admin_save accepted missing auth'; END IF;

  PERFORM set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',true);
  v_blocked:=false;
  BEGIN PERFORM public.admin_get_homepage_config();
  EXCEPTION WHEN insufficient_privilege THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: admin_get accepted a non-admin'; END IF;

  v_blocked:=false;
  BEGIN PERFORM public.admin_save_homepage_config('{}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: admin_save accepted a non-admin'; END IF;

  v_blocked:=false;
  BEGIN PERFORM homepage_config FROM public.store_settings WHERE id=1;
  EXCEPTION WHEN insufficient_privilege THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: authenticated can directly SELECT store_settings'; END IF;

  v_blocked:=false;
  BEGIN UPDATE public.store_settings SET updated_at=now() WHERE id=1;
  EXCEPTION WHEN insufficient_privilege THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: authenticated can directly UPDATE store_settings'; END IF;
END
$no_admin$;
COMMIT;

-- Admin saves a complete valid configuration; each of the five section keys is present exactly once.
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
DO $admin_save$
DECLARE
  v_config jsonb := $json$
  {
    "version":1,
    "slide_interval_ms":7000,
    "banners":[
      {"id":"aaaaaaaa-0000-4000-8000-000000000001","title":"Hero banner","subtitle":"A short intro","image_url":"https://assets.example/hero.webp","mobile_image_url":"","alt_text":"Hero image","button_label":"Shop","link_type":"product","link_product_id":"11111111-1111-4111-8111-111111111111","link_category_id":null,"link_section_key":null,"external_url":"","sort_order":0,"active":true},
      {"id":"aaaaaaaa-0000-4000-8000-000000000002","title":"Draft banner","subtitle":"","image_url":"https://assets.example/draft.webp","mobile_image_url":"https://assets.example/draft-mobile.webp","alt_text":"Draft image","button_label":"","link_type":"none","link_product_id":null,"link_category_id":null,"link_section_key":null,"external_url":"","sort_order":1,"active":false},
      {"id":"aaaaaaaa-0000-4000-8000-000000000003","title":"Category banner","subtitle":"","image_url":"https://assets.example/category-banner.webp","mobile_image_url":"","alt_text":"Category banner","button_label":"Shop this category","link_type":"category","link_product_id":null,"link_category_id":"102","link_section_key":null,"external_url":"","sort_order":2,"active":true}
    ],
    "categories":[
      {"category_id":"101","display_name":"Featured category","image_url":"https://assets.example/category-a.webp","alt_text":"Category A","is_featured":true,"sort_order":0,"active":true},
      {"category_id":"102","display_name":"Featured category B","image_url":"https://assets.example/category-b.webp","alt_text":"Category B","is_featured":true,"sort_order":1,"active":true},
      {"category_id":"103","display_name":"Hidden category","image_url":"https://assets.example/category-c.webp","alt_text":"Category C","is_featured":false,"sort_order":2,"active":false}
    ],
    "sections":[
      {"key":"best_sellers","title":"Best sellers","active":true,"product_limit":8,"show_view_more":true,"sort_order":0,"layout":"rail","product_ids":["11111111-1111-4111-8111-111111111111"]},
      {"key":"promotions","title":"Promotions","active":false,"product_limit":6,"show_view_more":true,"sort_order":1,"layout":"grid","product_ids":[]},
      {"key":"favorites","title":"Favorites","active":true,"product_limit":4,"show_view_more":false,"sort_order":2,"layout":"rail","product_ids":["22222222-2222-4222-8222-222222222222"]},
      {"key":"special_offers","title":"Special offers","active":true,"product_limit":3,"show_view_more":true,"sort_order":3,"layout":"grid","product_ids":[]},
      {"key":"new_arrivals","title":"Novedades","active":true,"product_limit":4,"show_view_more":true,"sort_order":4,"layout":"rail","product_ids":["11111111-1111-4111-8111-111111111111"]}
    ]
  }
  $json$::jsonb;
  v_saved jsonb;
  v_admin jsonb;
BEGIN
  v_saved:=public.admin_save_homepage_config(v_config);
  IF v_saved IS DISTINCT FROM v_config THEN RAISE EXCEPTION 'TEST FAILED: admin save return mismatch'; END IF;
  v_admin:=public.admin_get_homepage_config();
  IF v_admin IS DISTINCT FROM v_config THEN RAISE EXCEPTION 'TEST FAILED: admin getter did not return full saved config'; END IF;
END
$admin_save$;
COMMIT;

DO $save_metadata$
BEGIN
  IF (SELECT updated_by FROM public.store_settings WHERE id=1)<>'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid
     OR (SELECT updated_at FROM public.store_settings WHERE id=1) IS NULL THEN
    RAISE EXCEPTION 'TEST FAILED: save did not update actor/time metadata';
  END IF;
END
$save_metadata$;

-- Public getter removes inactive banners, categories, and sections while preserving the public contract.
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
     OR jsonb_array_length(v_public->'banners')<>2
     OR jsonb_array_length(v_public->'categories')<>2
     OR jsonb_array_length(v_public->'sections')<>4
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_public->'banners') x(value) WHERE x.value->'active'<>'true'::jsonb)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_public->'categories') x(value) WHERE x.value->'active'<>'true'::jsonb)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_public->'sections') x(value) WHERE x.value->'active'<>'true'::jsonb) THEN
    RAISE EXCEPTION 'TEST FAILED: public getter leaked inactive config or violated contract: %',v_public;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_public->'sections') e(value) WHERE e.value->>'key'='new_arrivals' AND e.value->>'title'='Novedades') THEN
    RAISE EXCEPTION 'TEST FAILED: public getter did not expose active Novedades section';
  END IF;
  IF v_public->'categories'->0->>'category_name'<>'Category A'
     OR v_public->'categories'->1->>'category_name'<>'Category B'
     OR v_public->'banners'->1->>'link_category_name'<>'Category B' THEN
    RAISE EXCEPTION 'TEST FAILED: public getter did not resolve category names from the existing table: %',v_public;
  END IF;
  IF array_length(storage.foldername('homepage/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/aaaaaaaa-0000-4000-8000-000000000001.webp'),1)<>2 THEN
    RAISE EXCEPTION 'TEST FAILED: storage.foldername path semantics';
  END IF;
END
$public_get$;
COMMIT;

-- Invalid or duplicate category/product references are rejected without altering the saved singleton.
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
DO $invalid_configs$
DECLARE
  v_config jsonb := public.admin_get_homepage_config();
  v_bad jsonb;
  v_blocked boolean;
BEGIN
  -- The five-key contract must reject an old four-section payload.
  v_bad:=jsonb_set(v_config,'{sections}',(v_config->'sections') - 4,true);
  v_blocked:=false;
  BEGIN PERFORM public.admin_save_homepage_config(v_bad); EXCEPTION WHEN SQLSTATE '22023' THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: four-section homepage config was accepted after Novedades migration'; END IF;

  -- Banners may link to Novedades using the same validated section-link contract.
  v_bad:=jsonb_set(v_config,'{banners,1,link_type}',to_jsonb('section'::text),true);
  v_bad:=jsonb_set(v_bad,'{banners,1,link_section_key}',to_jsonb('new_arrivals'::text),true);
  IF public.admin_save_homepage_config(v_bad) IS DISTINCT FROM v_bad THEN
    RAISE EXCEPTION 'TEST FAILED: banner could not link to Novedades section';
  END IF;
  PERFORM public.admin_save_homepage_config(v_config);

  v_bad:=jsonb_set(v_config,'{sections,0,product_ids}',jsonb_build_array('33333333-3333-4333-8333-333333333333'::text),true);
  v_blocked:=false;
  BEGIN PERFORM public.admin_save_homepage_config(v_bad); EXCEPTION WHEN SQLSTATE '22023' THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: nonexistent section product was accepted'; END IF;

  v_bad:=jsonb_set(v_config,'{sections,0,product_ids}',jsonb_build_array('11111111-1111-4111-8111-111111111111'::text,'11111111-1111-4111-8111-111111111111'::text),true);
  v_blocked:=false;
  BEGIN PERFORM public.admin_save_homepage_config(v_bad); EXCEPTION WHEN SQLSTATE '22023' THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: duplicate product IDs in a section were accepted'; END IF;

  v_bad:=jsonb_set(v_config,'{categories,0,category_id}',to_jsonb('99999'::text),true);
  v_blocked:=false;
  BEGIN PERFORM public.admin_save_homepage_config(v_bad); EXCEPTION WHEN SQLSTATE '22023' THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: nonexistent category was accepted'; END IF;

  v_bad:=jsonb_set(v_config,'{categories,1,category_id}',to_jsonb('101'::text),true);
  v_blocked:=false;
  BEGIN PERFORM public.admin_save_homepage_config(v_bad); EXCEPTION WHEN SQLSTATE '22023' THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: duplicate category IDs were accepted'; END IF;

  v_bad:=jsonb_set(v_config,'{banners,0,link_product_id}',to_jsonb('33333333-3333-4333-8333-333333333333'::text),true);
  v_blocked:=false;
  BEGIN PERFORM public.admin_save_homepage_config(v_bad); EXCEPTION WHEN SQLSTATE '22023' THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: nonexistent banner product was accepted'; END IF;

  v_bad:=jsonb_set(v_config,'{banners,0,link_type}',to_jsonb('category'::text),true);
  v_bad:=jsonb_set(v_bad,'{banners,0,link_product_id}','null'::jsonb,true);
  v_bad:=jsonb_set(v_bad,'{banners,0,link_category_id}',to_jsonb('99999'::text),true);
  v_blocked:=false;
  BEGIN PERFORM public.admin_save_homepage_config(v_bad); EXCEPTION WHEN SQLSTATE '22023' THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: nonexistent banner category was accepted'; END IF;

  FOREACH v_bad IN ARRAY ARRAY[
    jsonb_set(v_config,'{categories,0,image_url}',to_jsonb('https://user:pass@assets.example/category.webp'::text),true),
    jsonb_set(v_config,'{banners,0,image_url}',to_jsonb('https://user:pass@assets.example/banner.webp'::text),true),
    jsonb_set(v_config,'{banners,0,mobile_image_url}',to_jsonb('https://user:pass@assets.example/banner-mobile.webp'::text),true),
    jsonb_set(
      jsonb_set(
        jsonb_set(v_config,'{banners,0,link_type}',to_jsonb('url'::text),true),
        '{banners,0,link_product_id}','null'::jsonb,true
      ),
      '{banners,0,external_url}',to_jsonb('https://user:pass@links.example/collection'::text),true
    )
  ] LOOP
    v_blocked:=false;
    BEGIN
      PERFORM public.admin_save_homepage_config(v_bad);
    EXCEPTION WHEN SQLSTATE '22023' THEN
      v_blocked:=true;
    END;
    IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: homepage URL with embedded credentials was accepted: %',v_bad; END IF;
  END LOOP;

  v_bad:=jsonb_set(v_config,'{categories,0,image_url}',to_jsonb('https://assets.example/category.webp?contact=user@example.com'::text),true);
  IF public.admin_save_homepage_config(v_bad) IS DISTINCT FROM v_bad THEN
    RAISE EXCEPTION 'TEST FAILED: safe @ character in URL query was rejected';
  END IF;
  PERFORM public.admin_save_homepage_config(v_config);

  IF public.admin_get_homepage_config() IS DISTINCT FROM v_config THEN
    RAISE EXCEPTION 'TEST FAILED: rejected config changed persisted homepage data';
  END IF;
END
$invalid_configs$;
COMMIT;

-- A valid admin can insert only a correctly scoped WebP object.
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
INSERT INTO storage.objects(bucket_id,name,metadata)
VALUES ('sirevya-sandbox-admin',
        'homepage/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/cccccccc-cccc-4ccc-8ccc-cccccccccccc.webp',
        '{"mimetype":"image/webp"}'::jsonb);
COMMIT;

-- Anonymous, non-admin, wrong-folder, wrong-bucket and wrong-MIME uploads are all denied.
BEGIN;
SET LOCAL ROLE anon;
SET LOCAL request.jwt.claim.sub='';
DO $anon_upload$
DECLARE v_blocked boolean:=false;
BEGIN
  BEGIN
    INSERT INTO storage.objects(bucket_id,name,metadata)
    VALUES ('sirevya-sandbox-admin','homepage/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/dddddddd-dddd-4ddd-8ddd-dddddddddddd.webp','{"mimetype":"image/webp"}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: anonymous upload was accepted'; END IF;
END
$anon_upload$;
COMMIT;

BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
DO $denied_uploads$
DECLARE v_blocked boolean;
BEGIN
  v_blocked:=false;
  BEGIN INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
    ('sirevya-sandbox-admin','homepage/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.webp','{"mimetype":"image/webp"}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: non-admin upload was accepted'; END IF;
END
$denied_uploads$;
COMMIT;

BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
DO $denied_uploads$
DECLARE v_blocked boolean;
BEGIN
  v_blocked:=false;
  BEGIN INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
    ('sirevya-sandbox-admin','homepage/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/ffffffff-ffff-4fff-8fff-ffffffffffff.webp','{"mimetype":"image/webp"}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: wrong-folder upload was accepted'; END IF;

  v_blocked:=false;
  BEGIN INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
    ('other-public-bucket','homepage/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/12121212-1212-4212-8212-121212121212.webp','{"mimetype":"image/webp"}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: wrong-bucket upload was accepted'; END IF;

  v_blocked:=false;
  BEGIN INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
    ('sirevya-sandbox-admin','homepage/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/34343434-3434-4434-8434-343434343434.webp','{"mimetype":"image/png"}'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN v_blocked:=true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: wrong-MIME upload was accepted'; END IF;
END
$denied_uploads$;
COMMIT;

DO $final$
BEGIN
  IF (SELECT count(*) FROM storage.objects)<>1 THEN
    RAISE EXCEPTION 'TEST FAILED: failed uploads left rows or valid upload was lost';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects
                 WHERE bucket_id='sirevya-sandbox-admin'
                   AND name='homepage/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/cccccccc-cccc-4ccc-8ccc-cccccccccccc.webp'
                   AND metadata->>'mimetype'='image/webp') THEN
    RAISE EXCEPTION 'TEST FAILED: valid admin WebP upload was not retained';
  END IF;
  RAISE NOTICE 'PASS: homepage migration RPC ACL, validation, active-only public output, and storage INSERT policy.';
END
$final$;
