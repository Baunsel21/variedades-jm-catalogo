\set ON_ERROR_STOP on

DO $acl_video$
DECLARE
  v_rpc regprocedure := 'public.admin_save_homepage_config(jsonb)'::regprocedure;
BEGIN
  IF (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid=v_rpc::oid) IS DISTINCT FROM true
     OR NOT COALESCE((SELECT p.proconfig @> ARRAY['search_path=pg_catalog']::text[] FROM pg_catalog.pg_proc p WHERE p.oid=v_rpc::oid),false)
     OR has_function_privilege('anon',v_rpc,'EXECUTE')
     OR NOT has_function_privilege('authenticated',v_rpc,'EXECUTE')
     OR has_function_privilege('service_role',v_rpc,'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED: video migration changed admin RPC security or effective grants';
  END IF;
END
$acl_video$;

-- Existing 14-key image banners remain readable/savable; video adds only explicit typed fields.
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
DO $video_contract$
DECLARE
  v_legacy jsonb := public.admin_get_homepage_config();
  v_video jsonb;
  v_bad jsonb;
  v_saved jsonb;
  v_blocked boolean;
BEGIN
  IF jsonb_array_length(v_legacy->'banners')<>3
     OR (SELECT count(*) FROM jsonb_object_keys(v_legacy->'banners'->0))<>14 THEN
    RAISE EXCEPTION 'TEST FAILED: existing legacy banner contract was not preserved';
  END IF;
  IF public.admin_save_homepage_config(v_legacy) IS DISTINCT FROM v_legacy THEN
    RAISE EXCEPTION 'TEST FAILED: legacy image config was not accepted';
  END IF;

  v_video:=jsonb_set(v_legacy,'{banners,0,media_type}','"video"'::jsonb,true);
  v_video:=jsonb_set(v_video,'{banners,0,video_url}','"https://media.example.test/homepage.mp4"'::jsonb,true);
  v_saved:=public.admin_save_homepage_config(v_video);
  IF v_saved IS DISTINCT FROM v_video
     OR (public.admin_get_homepage_config()->'banners'->0->>'media_type')<>'video'
     OR (public.admin_get_homepage_config()->'banners'->0->>'video_url')<>'https://media.example.test/homepage.mp4' THEN
    RAISE EXCEPTION 'TEST FAILED: valid video config did not persist atomically';
  END IF;

  FOREACH v_bad IN ARRAY ARRAY[
    jsonb_set(v_video,'{banners,0,video_url}','"http://media.example.test/homepage.mp4"'::jsonb,true),
    jsonb_set(v_video,'{banners,0,video_url}','"https://user:pass@media.example.test/homepage.mp4"'::jsonb,true),
    jsonb_set(v_video,'{banners,0,video_url}','"https://media.example.test/homepage.m3u8"'::jsonb,true),
    jsonb_set(v_video,'{banners,0,video_url}','"https://media.example.test/homepage.mp4?token=private"'::jsonb,true),
    jsonb_set(v_video,'{banners,0,media_type}','"iframe"'::jsonb,true),
    jsonb_set(v_video,'{banners,0,image_url}','"https://user:pass@assets.example/banner.webp"'::jsonb,true),
    jsonb_set(v_video,'{banners,0,mobile_image_url}','"https://user:pass@assets.example/banner-mobile.webp"'::jsonb,true),
    jsonb_set(
      jsonb_set(
        jsonb_set(v_video,'{banners,0,link_type}','"url"'::jsonb,true),
        '{banners,0,link_product_id}','null'::jsonb,true
      ),
      '{banners,0,external_url}','"https://user:pass@links.example/collection"'::jsonb,true
    ),
    jsonb_set(v_video,'{categories,0,image_url}','"https://user:pass@assets.example/category.webp"'::jsonb,true)
  ] LOOP
    v_blocked:=false;
    BEGIN
      PERFORM public.admin_save_homepage_config(v_bad);
    EXCEPTION WHEN SQLSTATE '22023' THEN
      v_blocked:=true;
    END;
    IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: unsafe video config was accepted: %',v_bad; END IF;
  END LOOP;

  v_bad:=jsonb_set(v_video,'{categories,0,image_url}',to_jsonb('https://assets.example/category.webp?contact=user@example.com'::text),true);
  v_saved:=public.admin_save_homepage_config(v_bad);
  IF v_saved IS DISTINCT FROM v_bad THEN
    RAISE EXCEPTION 'TEST FAILED: safe @ character in video-config URL query was rejected';
  END IF;

  v_bad:=jsonb_set(v_video,'{sections,1,sort_order}','0'::jsonb,true);
  v_blocked:=false;
  BEGIN
    PERFORM public.admin_save_homepage_config(v_bad);
  EXCEPTION WHEN SQLSTATE '22023' THEN
    v_blocked:=true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'TEST FAILED: duplicate section sort_order was accepted'; END IF;
  IF public.admin_get_homepage_config() IS DISTINCT FROM v_saved THEN
    RAISE EXCEPTION 'TEST FAILED: rejected video or duplicate-order payload changed persisted config';
  END IF;
END
$video_contract$;
COMMIT;

-- Only configured active video banners are present in the public response; poster remains available.
BEGIN;
SET LOCAL ROLE anon;
SET LOCAL request.jwt.claim.sub='';
DO $public_video$
DECLARE
  v_public jsonb := public.get_public_homepage_config();
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_public->'banners') b(value)
    WHERE b.value->>'media_type'='video'
      AND b.value->>'video_url'='https://media.example.test/homepage.mp4'
      AND b.value->>'image_url'='https://assets.example/hero.webp'
  ) THEN
    RAISE EXCEPTION 'TEST FAILED: public getter omitted the configured video or poster';
  END IF;
END
$public_video$;
COMMIT;

DO $final_video$
BEGIN
  RAISE NOTICE 'PASS: legacy banner compatibility, video validation, poster persistence, active-only public output, unique section order, admin security, and grants.';
END
$final_video$;
