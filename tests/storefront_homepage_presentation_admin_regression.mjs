import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const html = fs.readFileSync('sandbox/_admin.html', 'utf8');
const js = fs.readFileSync('sandbox/_assets/_storefront-homepage-admin.js', 'utf8');
const css = fs.readFileSync('sandbox/_assets/_storefront-homepage-admin.css', 'utf8');
const migration = fs.readFileSync('supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261209203000_sandbox_homepage_presentation.sql', 'utf8');
const baseMigration = fs.readFileSync('supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261209090000_sandbox_homepage_favorites_order_compat.sql', 'utf8');
new vm.Script(js);
assert.match(html, /sirevya-build-target" content="preview-local/);
assert.match(html, /SANDBOX CONECTADO/);
assert.match(js, /normalizePresentation/);
assert.match(js, /aspect_ratio/);
assert.match(js, /object_fit/);
assert.match(js, /object_position/);
assert.match(js, /mobile_image_url/);
assert.match(js, /SIREVYA_HOME_PREVIEW_CONFIG/);
assert.match(js, /window\.location\.origin/);
assert.match(js, /state\.localMode \|\| !state\.loaded/);
assert.match(js, /window\.localStorage\.setItem\(LOCAL_STORAGE_KEY/);
assert.match(js, /if \(!uploaded \|\| uploaded\.error\)/);
assert.match(js, /blob\.type !== 'image\/webp'/);
assert.match(js, /epoch !== state\.sessionEpoch/);

// Static guards complement the real PostgreSQL scratch test below.
assert.match(migration, /NOT IN \(5,6\)/, 'migration must accept the five-key root and an optional sixth presentation key');
assert.match(migration, /jsonb_object_keys\(CASE WHEN jsonb_typeof\(p_config\)='object' THEN p_config ELSE '\{\}'::jsonb END\)/, 'root must reject any sixth key other than presentation');
assert.match(migration, /p_config \? 'presentation'/);
assert.match(migration, /STOREFRONT_HOMEPAGE_PRESENTATION_INVALID/);
assert.match(migration, /NOT IN \(14,16\)/, 'both image-only and video-banner field counts must remain valid');
assert.match(migration, /media_type/);
assert.match(migration, /video_url/);
assert.match(migration, /STOREFRONT_HOMEPAGE_BANNER_PRODUCT_REFERENCE_INVALID/);
assert.match(migration, /STOREFRONT_HOMEPAGE_BANNER_CATEGORY_REFERENCE_INVALID/);
assert.match(migration, /public\.is_store_admin\(\)/);
assert.match(migration, /auth\.uid\(\)/);
assert.match(migration, /STOREFRONT_HOMEPAGE_SECTION_ORDER_OR_FAVORITES_ROW_INVALID/);
assert.match(migration, /sort_order' ~ '\^\(0\|1\|2\|3\)\$'/, 'legacy four-section sort orders 0..3 must be supported');
assert.match(migration, /sort_order' ~ '\^\(0\|1\|2\)\$'/, 'favorites-compatible commercial orders 0..2 must be supported');
assert.match(migration, /sort_order' IS DISTINCT FROM '99'/, 'compatibility favorites row must stay at 99');
assert.match(migration, /jsonb_typeof\(d\.cfg->'aspect_ratio'\) IS DISTINCT FROM 'string'/, 'missing/null presentation fields must fail closed');
assert.match(migration, /jsonb_typeof\(d\.cfg->'object_fit'\) IS DISTINCT FROM 'string'/);
assert.match(migration, /jsonb_typeof\(d\.cfg->'object_position'\) IS DISTINCT FROM 'string'/);
assert.match(migration, /jsonb_object_agg\(m\.key,m\.value\)/, 'public getter must return presentation keyed by banner UUID');
assert.match(migration, /b\.value->'active'='true'::jsonb\)\),\s*'\{\}'::jsonb\)/, 'public presentation must include active banners only');
assert.match(migration, /jsonb_build_object\('link_category_name',c\.name\)/, 'public banner category enrichment must remain intact');
assert.match(migration, /jsonb_build_object\('category_name',c\.name\)/, 'public category enrichment must remain intact');
assert.match(migration, /No existing rows or historical image assets are rewritten/);
assert.doesNotMatch(migration, /^\s*(?:GRANT|REVOKE)\b/im, 'function replacement must not change RPC ACLs');
assert.match(baseMigration, /NOT IN \(14,16\)/, 'the referenced compatibility base must retain both banner payload shapes');
assert.match(css, /#store-preview/);

function run(program, args, options = {}) {
  try {
    return execFileSync(program, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...options,
    });
  } catch (error) {
    const stderr = error.stderr?.toString?.() ?? '';
    const stdout = error.stdout?.toString?.() ?? '';
    throw new Error(`${program} ${args.join(' ')} failed\n${stderr}\n${stdout}`, { cause: error });
  }
}

function runLocalPostgresScratch() {
  let bindir;
  try {
    bindir = run('pg_config', ['--bindir']).trim();
  } catch {
    console.log('NOTE: PostgreSQL scratch skipped; pg_config unavailable.');
    return;
  }
  const major = run('pg_config', ['--version']).match(/PostgreSQL (\d+)/)?.[1];
  if (major !== '17') {
    console.log(`NOTE: PostgreSQL scratch skipped; local PostgreSQL 17 required (found ${major ?? 'unknown'}).`);
    return;
  }
  for (const bin of ['initdb', 'pg_ctl', 'postgres']) {
    if (!fs.existsSync(path.join(bindir, bin))) {
      console.log(`NOTE: PostgreSQL scratch skipped; ${bin} unavailable.`);
      return;
    }
  }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'storefront-presentation-scratch.'));
  const data = path.join(root, 'data');
  const socket = path.join(root, 'socket');
  fs.mkdirSync(socket);
  const user = process.env.USER || run('id', ['-un']).trim();
  const port = run('python3', ['-c', "import socket\ns=socket.socket(); s.bind(('127.0.0.1',0)); print(s.getsockname()[1]); s.close()"] ).trim();
  const env = { ...process.env };
  for (const key of ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'PGSERVICE', 'PGSERVICEFILE', 'PGOPTIONS']) delete env[key];
  env.PGHOST = socket;
  env.PGPORT = port;
  env.PGUSER = user;
  let started = false;
  const psql = (args) => run('psql', ['-X', '-v', 'ON_ERROR_STOP=1', ...args], { env });
  try {
    run(path.join(bindir, 'initdb'), ['-D', data, '--no-locale', '--auth-local=trust', '--auth-host=reject', `--username=${user}`], { env });
    run(path.join(bindir, 'pg_ctl'), ['-D', data, '-o', `-F -h '' -k ${socket} -p ${port}`, '-l', path.join(root, 'postgres.log'), '-w', 'start'], { env });
    started = true;
    psql(['-d', 'postgres', '-f', 'tests/fixtures/storefront_homepage_scratch_setup.sql']);
    psql(['-d', 'postgres', '-f', 'supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261204210357_sandbox_configurable_storefront_homepage.sql']);
    psql(['-d', 'postgres', '-f', 'supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261205033753_sandbox_homepage_video_section_order_20261204.sql']);

    const aclQuery = `SELECT string_agg(p.oid::regprocedure::text||':'||p.proowner::text||':'||p.prosecdef::text||':'||coalesce(array_to_string(p.proconfig,','),'')||':'||coalesce(p.proacl::text,'<default>'),'|' ORDER BY p.oid::regprocedure::text) FROM pg_catalog.pg_proc p WHERE p.oid IN ('public.admin_save_homepage_config(jsonb)'::regprocedure,'public.get_public_homepage_config()'::regprocedure)`;
    const aclBefore = psql(['-A', '-t', '-d', 'postgres', '-c', aclQuery]).trim();
    psql(['-d', 'postgres', '-f', 'supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261209203000_sandbox_homepage_presentation.sql']);
    const aclAfter = psql(['-A', '-t', '-d', 'postgres', '-c', aclQuery]).trim();
    assert.equal(aclAfter, aclBefore, 'CREATE OR REPLACE must preserve function owner, SECURITY DEFINER settings, and existing ACLs');

    psql(['-d', 'postgres', '-c', "INSERT INTO public.categories(id,name) VALUES (41,'Scratch category')"]);
    const adminTests = String.raw`
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
DO $scratch_admin$
DECLARE
  v_id text := '11111111-1111-4111-8111-111111111111';
  v_video_id text := '22222222-2222-4222-8222-222222222222';
  v_inactive_id text := '33333333-3333-4333-8333-333333333333';
  v_unknown_id text := '44444444-4444-4444-8444-444444444444';
  v_banner jsonb;
  v_video jsonb;
  v_inactive jsonb;
  v_category jsonb := jsonb_build_object('category_id','41','display_name','Category','image_url','https://images.example/category.webp','alt_text','Category','is_featured',true,'sort_order',0,'active',true);
  v_legacy_sections jsonb := jsonb_build_array(
    jsonb_build_object('key','best_sellers','title','Best sellers','active',true,'product_limit',8,'show_view_more',true,'sort_order',0,'layout','rail','product_ids','[]'::jsonb),
    jsonb_build_object('key','promotions','title','Promotions','active',false,'product_limit',8,'show_view_more',true,'sort_order',1,'layout','grid','product_ids','[]'::jsonb),
    jsonb_build_object('key','favorites','title','Favorites','active',false,'product_limit',8,'show_view_more',true,'sort_order',2,'layout','rail','product_ids','[]'::jsonb),
    jsonb_build_object('key','special_offers','title','Special offers','active',false,'product_limit',8,'show_view_more',true,'sort_order',3,'layout','grid','product_ids','[]'::jsonb));
  v_compat_sections jsonb := jsonb_build_array(
    jsonb_build_object('key','best_sellers','title','Best sellers','active',true,'product_limit',8,'show_view_more',true,'sort_order',0,'layout','rail','product_ids','[]'::jsonb),
    jsonb_build_object('key','promotions','title','Promotions','active',false,'product_limit',8,'show_view_more',true,'sort_order',1,'layout','grid','product_ids','[]'::jsonb),
    jsonb_build_object('key','favorites','title','Favorites','active',false,'product_limit',8,'show_view_more',false,'sort_order',99,'layout','rail','product_ids','[]'::jsonb),
    jsonb_build_object('key','special_offers','title','Special offers','active',false,'product_limit',8,'show_view_more',true,'sort_order',2,'layout','grid','product_ids','[]'::jsonb));
  v_presentation jsonb;
  v_legacy jsonb;
  v_config jsonb;
  v_bad jsonb;
  v_bad_configs jsonb[];
  v_rejected boolean;
  v_saved jsonb;
  v_admin_config jsonb;
BEGIN
  v_banner := jsonb_build_object(
    'id',v_id,'title','Summer','subtitle','','image_url','https://images.example/summer.webp','mobile_image_url','',
    'alt_text','Summer banner','button_label','','link_type','category','link_product_id',NULL,
    'link_category_id','41','link_section_key',NULL,'external_url','','sort_order',0,'active',true);
  v_video := (v_banner || jsonb_build_object('id',v_video_id,'title','Video','link_type','none','link_category_id',NULL,
                                              'media_type','video','video_url','https://media.example/campaign.mp4'));
  v_inactive := v_banner || jsonb_build_object('id',v_inactive_id,'title','Inactive','link_type','none',
                                                'link_category_id',NULL,'sort_order',2,'active',false);

  -- Legacy five-key payload, 14-field banners, four sections sorted 0..3.
  v_legacy := jsonb_build_object('version',1,'slide_interval_ms',7000,
    'banners',jsonb_build_array(v_banner),'categories',jsonb_build_array(v_category),'sections',v_legacy_sections);
  IF public.admin_save_homepage_config(v_legacy) IS DISTINCT FROM v_legacy THEN
    RAISE EXCEPTION 'TEST FAILED: legacy image/four-section payload was not retained';
  END IF;

  v_presentation := jsonb_build_object(
    v_id,jsonb_build_object(
      'desktop',jsonb_build_object('aspect_ratio','wide','object_fit','cover','object_position','50% 0%'),
      'mobile',jsonb_build_object('aspect_ratio','portrait','object_fit','contain','object_position','0% 100%')),
    v_video_id,jsonb_build_object(
      'desktop',jsonb_build_object('aspect_ratio','landscape','object_fit','cover','object_position','50% 50%'),
      'mobile',jsonb_build_object('aspect_ratio','square','object_fit','contain','object_position','100% 100%')),
    v_inactive_id,jsonb_build_object(
      'desktop',jsonb_build_object('aspect_ratio','tall','object_fit','cover','object_position','0% 100%'),
      'mobile',jsonb_build_object('aspect_ratio','wide','object_fit','contain','object_position','100% 0%')));
  v_config := jsonb_build_object('version',1,'slide_interval_ms',7000,
    'banners',jsonb_build_array(v_banner,v_video,v_inactive),
    'categories',jsonb_build_array(v_category),'sections',v_compat_sections,'presentation',v_presentation);
  v_saved := public.admin_save_homepage_config(v_config);
  IF v_saved IS DISTINCT FROM v_config THEN
    RAISE EXCEPTION 'TEST FAILED: save return differed from the 16-field video/presentation payload: %',v_saved;
  END IF;
  v_admin_config := public.admin_get_homepage_config();
  IF v_admin_config IS DISTINCT FROM v_config THEN
    RAISE EXCEPTION 'TEST FAILED: administrator getter differed from the 16-field video/presentation payload: %',v_admin_config;
  END IF;

  v_bad_configs := ARRAY[
    v_config || jsonb_build_object('unknown_root_key',true),
    jsonb_set(v_config,'{presentation}','null'::jsonb),
    jsonb_set(v_config,ARRAY['presentation',v_id,'desktop'],(v_presentation->v_id->'desktop')-'aspect_ratio'),
    jsonb_set(v_config,ARRAY['presentation',v_id,'desktop','aspect_ratio'],'null'::jsonb),
    jsonb_set(v_config,ARRAY['presentation',v_id,'desktop','object_fit'],'null'::jsonb),
    jsonb_set(v_config,ARRAY['presentation',v_id,'desktop','object_position'],'null'::jsonb),
    jsonb_set(v_config,ARRAY['presentation',v_id,'desktop','aspect_ratio'],'"ultrawide"'::jsonb),
    jsonb_set(v_config,ARRAY['presentation',v_id,'desktop','object_position'],'"50% 101%"'::jsonb),
    jsonb_set(v_config,ARRAY['presentation',v_id,'desktop','unexpected'],'"x"'::jsonb,true),
    jsonb_set(v_config,ARRAY['presentation',v_id,'tablet'],v_presentation->v_id->'desktop',true),
    jsonb_set(v_config,ARRAY['presentation',v_id],(v_presentation->v_id)-'mobile'),
    jsonb_set(v_config,'{presentation}',(v_presentation||jsonb_build_object(v_unknown_id,v_presentation->v_id)),true),
    jsonb_set(v_config,'{banners,1}',(v_config->'banners'->1)-'video_url'),
    jsonb_set(v_config,'{banners,1,video_url}','null'::jsonb)
  ];
  FOREACH v_bad IN ARRAY v_bad_configs LOOP
    v_rejected := false;
    BEGIN
      PERFORM public.admin_save_homepage_config(v_bad);
    EXCEPTION WHEN SQLSTATE '22023' THEN
      v_rejected := true;
    END;
    IF NOT v_rejected THEN RAISE EXCEPTION 'TEST FAILED: invalid presentation/banner payload was accepted: %',v_bad; END IF;
  END LOOP;

  v_bad := jsonb_set(v_legacy,'{sections,1,sort_order}','0'::jsonb);
  v_rejected := false;
  BEGIN PERFORM public.admin_save_homepage_config(v_bad);
  EXCEPTION WHEN SQLSTATE '22023' THEN v_rejected := true; END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'TEST FAILED: duplicate legacy sort order was accepted'; END IF;

  v_bad := jsonb_set(v_config,'{sections,2,active}','true'::jsonb);
  v_rejected := false;
  BEGIN PERFORM public.admin_save_homepage_config(v_bad);
  EXCEPTION WHEN SQLSTATE '22023' THEN v_rejected := true; END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'TEST FAILED: active favorites-99 row was accepted'; END IF;

  v_bad := jsonb_set(v_config,'{sections,0,sort_order}','3'::jsonb);
  v_rejected := false;
  BEGIN PERFORM public.admin_save_homepage_config(v_bad);
  EXCEPTION WHEN SQLSTATE '22023' THEN v_rejected := true; END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'TEST FAILED: mixed/incompatible section order was accepted'; END IF;

  -- A valid legacy layout also remains accepted after a presentation save.
  v_bad := jsonb_set(v_config,'{sections}',v_legacy_sections);
  v_bad := v_bad - 'presentation';
  IF public.admin_save_homepage_config(v_bad) IS DISTINCT FROM v_bad THEN
    RAISE EXCEPTION 'TEST FAILED: legacy 0..3 ordering stopped being accepted';
  END IF;
  PERFORM public.admin_save_homepage_config(v_config);
END
$scratch_admin$;
COMMIT;
`;
    psql(['-d', 'postgres', '-c', adminTests]);

    const publicTests = String.raw`
BEGIN;
SET LOCAL ROLE anon;
SET LOCAL request.jwt.claim.sub='';
DO $scratch_public$
DECLARE v_public jsonb := public.get_public_homepage_config();
BEGIN
  IF jsonb_array_length(v_public->'banners')<>2
     OR (SELECT count(*) FROM jsonb_object_keys(v_public->'presentation'))<>2
     OR NOT (v_public->'presentation' ? '11111111-1111-4111-8111-111111111111')
     OR NOT (v_public->'presentation' ? '22222222-2222-4222-8222-222222222222')
     OR (v_public->'presentation' ? '33333333-3333-4333-8333-333333333333')
     OR jsonb_array_length(v_public->'categories')<>1
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_public->'banners') b(value)
                    WHERE b.value->>'id'='11111111-1111-4111-8111-111111111111'
                      AND b.value->>'link_category_name'='Scratch category')
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_public->'categories') c(value)
                    WHERE c.value->>'category_name'='Scratch category')
     OR jsonb_array_length(v_public->'sections')<>1
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_public->'sections') s(value) WHERE s.value->>'key'='favorites') THEN
    RAISE EXCEPTION 'TEST FAILED: public getter did not filter active-banner presentation or preserve category/section enrichment: %',v_public;
  END IF;
END
$scratch_public$;
COMMIT;
`;
    psql(['-d', 'postgres', '-c', publicTests]);
    console.log('PASS: disposable PostgreSQL 17 scratch applied the previous base/video contract and new migration; exercised 14/16-field banners, optional presentation fail-closed validation, both section-order modes, unchanged RPC ACL/security attributes, active-only public presentation, and category enrichment.');
  } finally {
    if (started) {
      try { run(path.join(bindir, 'pg_ctl'), ['-D', data, '-m', 'fast', '-w', 'stop'], { env }); } catch {}
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
}

runLocalPostgresScratch();
console.log('PASS storefront_homepage_presentation_admin_regression: optional presentation contract, independent desktop/mobile controls, connected-only postMessage, local-only localStorage, upload/session guards, preserved video/ordering/ACL contract, and active-only public response.');
console.log('NOTE: renderer integration is unavailable within the assigned file scope; this test confirms message emission only, not storefront application of the draft.');
