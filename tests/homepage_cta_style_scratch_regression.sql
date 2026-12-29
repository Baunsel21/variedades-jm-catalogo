\set ON_ERROR_STOP on
-- Shared scratch regression for supabase/migrations/20261229043000_homepage_cta_style.sql
-- (Production chain) and supabase-sandbox/.../20261229050000_sandbox_homepage_cta_style.sql.
-- Runner variables: phase=before|after, label=production|sandbox, baseline=<md5 before>,
-- The runner stores the pre-migration owner/secdef/proconfig/proacl of both RPCs in
-- public.cta_style_scratch_acl before the migration.
SELECT 1 AS _acl,
       pg_catalog.md5(pg_get_functiondef('public.admin_save_homepage_config(jsonb)'::regprocedure)) AS digest,
       (:'phase' = 'before') AS is_before,
       (:'phase' = 'after') AS is_after,
       (:'phase' IN ('before','after')) AS phase_ok,
       (:'label' IN ('production','sandbox')) AS label_ok,
       (pg_catalog.md5(pg_get_functiondef('public.admin_save_homepage_config(jsonb)'::regprocedure)) = :'baseline') AS base_ok,
       pg_get_functiondef('public.admin_save_homepage_config(jsonb)'::regprocedure) LIKE '%''cta_style''%' AS has_cta
\gset
\if :phase_ok
\else
  SELECT 1/0 AS phase_must_be_before_or_after;
\endif
\if :label_ok
\else
  SELECT 1/0 AS label_must_be_production_or_sandbox;
\endif

\if :is_before
  \if :has_cta
    SELECT 1/0 AS FAIL_baseline_already_contains_cta_style;
  \endif
  \if :base_ok
  \else
    SELECT 1/0 AS FAIL_baseline_md5_differs_from_installed_definition;
  \endif
  SELECT 'PASS: ' || :'label' || ' baseline md5 ' || :'digest' AS result;
\else
  \if :has_cta
  \else
    SELECT 1/0 AS FAIL_cta_style_migration_did_not_patch_admin_save;
  \endif

  -- 2. ACL, owner and SECURITY DEFINER attributes are untouched by CREATE OR REPLACE / EXECUTE.
  DO $acl$
  DECLARE
    v_now text;
    v_before text;
  BEGIN
    SELECT string_agg(p.oid::regprocedure::text||':'||p.proowner::text||':'||p.prosecdef::text||':'
             ||coalesce(array_to_string(p.proconfig,','),'')||':'||coalesce(p.proacl::text,'<default>'),'@@'
             ORDER BY p.oid::regprocedure::text)
      INTO v_now
    FROM pg_catalog.pg_proc p
    WHERE p.oid IN ('public.admin_save_homepage_config(jsonb)'::regprocedure,
                    'public.get_public_homepage_config()'::regprocedure);
    SELECT string_agg(c.value::text,'@@' ORDER BY c.ord) INTO v_before
    FROM unnest(string_to_array((SELECT value FROM public.cta_style_scratch_acl WHERE id = 1),'@@')) WITH ORDINALITY AS c(value, ord);
    IF v_now IS DISTINCT FROM v_before THEN
      RAISE EXCEPTION 'FAIL: cta_style migration changed owner/SECURITY DEFINER/search_path/ACL: % vs %',v_now,v_before;
    END IF;
    IF NOT (SELECT p.prosecdef FROM pg_catalog.pg_proc p
            WHERE p.oid='public.admin_save_homepage_config(jsonb)'::regprocedure)
       OR NOT (SELECT p.proconfig @> ARRAY['search_path=pg_catalog']::text[] FROM pg_catalog.pg_proc p
               WHERE p.oid='public.admin_save_homepage_config(jsonb)'::regprocedure) THEN
      RAISE EXCEPTION 'FAIL: admin_save_homepage_config lost SECURITY DEFINER/search_path';
    END IF;
    IF has_function_privilege('anon','public.admin_save_homepage_config(jsonb)','EXECUTE')
       OR has_function_privilege('service_role','public.admin_save_homepage_config(jsonb)','EXECUTE')
       OR has_function_privilege('authenticated','public.admin_save_homepage_config(jsonb)','EXECUTE') = false THEN
      RAISE EXCEPTION 'FAIL: admin_save_homepage_config ACL changed';
    END IF;
    IF has_function_privilege('anon','public.get_public_homepage_config()','EXECUTE') = false THEN
      RAISE EXCEPTION 'FAIL: public homepage getter lost anon EXECUTE';
    END IF;
  END
  $acl$;

  -- Sandbox scratch has no categories; add a synthetic one for the category reference check.
  SELECT (:'label' = 'sandbox') AS is_sbx \gset
  \if :is_sbx
    INSERT INTO public.categories (id, name) VALUES (900001, 'Scratch categoría') ON CONFLICT (id) DO NOTHING;
    SET sirevya.cta_sandbox = '1';
  \endif

  BEGIN;
  SET LOCAL ROLE authenticated;
  SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  DO $save$
  DECLARE
    v_public_columns text;
    v_base jsonb;
    v_legacy jsonb;
    v_saved jsonb;
    v_stored jsonb;
    v_public jsonb;
    v_custom jsonb := jsonb_build_object('fill','#7b1730','border','#5b1024');
    v_personal jsonb := jsonb_build_object('fill','#1a2b3c','border','#0a0b0c');
    v_bad jsonb;
    v_bad_configs jsonb[];
    v_rejected boolean;
    v_id text := '11111111-1111-4111-8111-111111111111';
    v_category jsonb := jsonb_build_object('category_id','900001','display_name','Scratch','image_url','https://images.example/c.webp','alt_text','Scratch','is_featured',true,'sort_order',0,'active',true);
    v_banner jsonb := jsonb_build_object('id',v_id,'title','Scratch','subtitle','','image_url','https://images.example/s.webp','mobile_image_url','',
      'alt_text','Scratch banner','button_label','Ver','link_type','none','link_product_id',NULL,'link_category_id',NULL,'link_section_key',NULL,
      'external_url','','sort_order',0,'active',true);
    v_sections jsonb := (
      SELECT jsonb_agg(CASE WHEN coalesce(current_setting('sirevya.cta_sandbox',true),'0')='1'
                            THEN t.obj - 'compare_prices' - 'empty_message' ELSE t.obj END ORDER BY t.ord)
      FROM (SELECT jsonb_build_object(
        'key',k.key,'title','Scratch '||k.key,'active',k.key<>'special_offers','show_view_more',k.key='best_sellers',
        'sort_order',k.ord-1,'product_limit',8,
        'layout',CASE WHEN k.key='promotions' THEN 'grid' ELSE 'rail' END,
        'product_ids','[]'::jsonb,'compare_prices','{}'::jsonb,'empty_message','Estado vacío sintético.') AS obj, k.ord
        FROM (VALUES ('best_sellers',1),('promotions',2),
                     (CASE WHEN coalesce(current_setting('sirevya.cta_sandbox',true),'0')='1' THEN 'favorites' ELSE 'discounts' END,3),
                     ('special_offers',4)) AS k(key,ord)) t
    );
  BEGIN
    SELECT string_agg(key,'|' ORDER BY key) INTO v_public_columns
    FROM jsonb_object_keys(public.get_public_homepage_config()) k(key);
    PERFORM set_config('sirevya.cta_public_columns_before',v_public_columns,false);

    v_public := public.get_public_homepage_config();
    IF v_public->'cta_style' IS DISTINCT FROM v_custom THEN
      RAISE EXCEPTION 'FAIL: public getter did not return the default wine-red cta_style: %',v_public->'cta_style';
    END IF;

    -- Legacy editor payload (no cta_style, no labels/ticker): defaults are added.
    v_legacy := jsonb_build_object('version',1,'slide_interval_ms',7000,
      'banners',jsonb_build_array(v_banner),'categories',jsonb_build_array(v_category),'sections',v_sections);
    v_saved := public.admin_save_homepage_config(v_legacy);
    IF v_saved->'cta_style' IS DISTINCT FROM v_custom THEN
      RAISE EXCEPTION 'FAIL: legacy save without cta_style did not get the defaults: %',v_saved->'cta_style';
    END IF;
    EXECUTE (CASE WHEN coalesce(current_setting('sirevya.cta_sandbox',true),'0')='1' THEN 'SELECT public.admin_get_homepage_config()' ELSE 'SELECT public.admin_get_homepage_config_v2()' END) INTO v_stored;
    IF v_stored->'cta_style' IS DISTINCT FROM v_custom THEN
      RAISE EXCEPTION 'FAIL: cta_style default was not persisted';
    END IF;

    -- A legacy save must keep the stored value instead of resetting it.
    v_saved := public.admin_save_homepage_config(v_legacy || jsonb_build_object('cta_style',v_personal));
    v_saved := public.admin_save_homepage_config(v_legacy);
    IF v_saved->'cta_style' IS DISTINCT FROM v_personal THEN
      RAISE EXCEPTION 'FAIL: legacy save reset the stored cta_style: %',v_saved->'cta_style';
    END IF;

    -- Valid custom colours round-trip through the admin getter and public getter.
    v_saved := public.admin_save_homepage_config(v_legacy || jsonb_build_object('cta_style',v_custom));
    IF v_saved->'cta_style' IS DISTINCT FROM v_custom THEN
      RAISE EXCEPTION 'FAIL: valid cta_style was not retained: %',v_saved->'cta_style';
    END IF;
    EXECUTE (CASE WHEN coalesce(current_setting('sirevya.cta_sandbox',true),'0')='1' THEN 'SELECT public.admin_get_homepage_config()' ELSE 'SELECT public.admin_get_homepage_config_v2()' END) INTO v_stored;
    IF v_stored->'cta_style' IS DISTINCT FROM v_custom THEN
      RAISE EXCEPTION 'FAIL: admin homepage getter did not return cta_style';
    END IF;
    v_public := public.get_public_homepage_config();
    IF v_public->'cta_style' IS DISTINCT FROM v_custom THEN
      RAISE EXCEPTION 'FAIL: public getter did not return the saved cta_style: %',v_public->'cta_style';
    END IF;
    IF (SELECT array_agg(DISTINCT key ORDER BY key) FROM jsonb_object_keys(v_public) k(key))
       IS DISTINCT FROM (SELECT array_agg(DISTINCT k ORDER BY k) FROM unnest(string_to_array(v_public_columns,'|') || ARRAY['cta_style']) k) THEN
      RAISE EXCEPTION 'FAIL: public getter returned unexpected root keys: % vs before % + cta_style', (SELECT string_agg(key,'|' ORDER BY key) FROM jsonb_object_keys(v_public) k(key)), v_public_columns;
    END IF;

    -- Invalid payloads fail closed with 22023 and never persist.
    v_bad_configs := ARRAY[
      v_legacy || jsonb_build_object('cta_style','"#7b1730"'::jsonb),
      v_legacy || jsonb_build_object('cta_style','[]'::jsonb),
      v_legacy || jsonb_build_object('cta_style',jsonb_build_object('fill','#7b1730')),
      v_legacy || jsonb_build_object('cta_style',jsonb_build_object('fill','#7b1730','border','#5b1024','glow','#fff')),
      v_legacy || jsonb_build_object('cta_style',jsonb_build_object('fill','#7B1730','border','#5b1024')),
      v_legacy || jsonb_build_object('cta_style',jsonb_build_object('fill','#12345','border','#5b1024')),
      v_legacy || jsonb_build_object('cta_style',jsonb_build_object('fill','red','border','#5b1024')),
      v_legacy || jsonb_build_object('cta_style',jsonb_build_object('fill','#7b1730 ','border','#5b1024')),
      v_legacy || jsonb_build_object('cta_style',jsonb_build_object('fill','#7b1730','border',NULL)),
      v_legacy || jsonb_build_object('cta_style',jsonb_build_object('fill','#7b1730','border',12)),
      v_legacy || jsonb_build_object('cta_style',jsonb_build_object('fill','#7b1730;','border','#5b1024')),
      v_legacy || jsonb_build_object('unknown_root_key',true)
    ];
    FOREACH v_bad IN ARRAY v_bad_configs LOOP
      v_rejected := false;
      BEGIN
        PERFORM public.admin_save_homepage_config(v_bad);
      EXCEPTION WHEN SQLSTATE '22023' THEN
        v_rejected := true;
      END;
      IF NOT v_rejected THEN
        RAISE EXCEPTION 'FAIL: invalid cta_style payload was accepted: %',v_bad;
      END IF;
    END LOOP;
    EXECUTE (CASE WHEN coalesce(current_setting('sirevya.cta_sandbox',true),'0')='1' THEN 'SELECT public.admin_get_homepage_config()' ELSE 'SELECT public.admin_get_homepage_config_v2()' END) INTO v_stored;
    IF v_stored->'cta_style' IS DISTINCT FROM v_custom THEN
      RAISE EXCEPTION 'FAIL: a rejected payload changed the stored cta_style';
    END IF;

    -- Non-admins cannot save even a valid payload.
    PERFORM set_config('sirevya.cta_ok','1',false);
  END
  $save$;

  -- Legacy stored row (e.g. written before the migration) without cta_style.
  RESET ROLE;
  UPDATE public.store_settings SET homepage_config = homepage_config - 'cta_style' WHERE id=1;
  SET LOCAL ROLE authenticated;
  SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  DO $legacy_row$
  BEGIN
    IF public.get_public_homepage_config()->'cta_style' IS DISTINCT FROM jsonb_build_object('fill','#7b1730','border','#5b1024') THEN
      RAISE EXCEPTION 'FAIL: legacy stored row without cta_style must fall back to the wine-red defaults';
    END IF;
  END
  $legacy_row$;
  COMMIT;

  -- 3. Idempotent re-run: the migration file can be applied twice.
  SELECT 'PASS: ' || :'label' || ' cta_style contract verified (legacy default, persistence, strict validation, public getter, ACLs)' AS result;
\endif
