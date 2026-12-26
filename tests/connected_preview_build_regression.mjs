import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const protectedPaths = ['admin.html', 'index.html', 'sirevya-category-view-router.js', 'supabase', 'infra'];
const protectedStatus = () => execFileSync('git', ['status', '--porcelain', '--untracked-files=all', '--', ...protectedPaths], { cwd: root, encoding: 'utf8' });
const protectedStatusBeforeBuild = protectedStatus();
execFileSync(process.execPath, ['scripts/build_configurable_home_preview.mjs'], { cwd: root, encoding: 'utf8' });
assert.equal(protectedStatus(), protectedStatusBeforeBuild, 'El builder del preview no muta fuentes admin/Production/database/infra existentes antes de las comprobaciones.');
const built = path.join(root, 'dist', 'configurable-home-preview');
const artifact = file => path.join(built, file);
const rootHtml = fs.readFileSync(artifact('index.html'), 'utf8');
const sandboxHtml = fs.readFileSync(artifact('sandbox/index.html'), 'utf8');
const demoHtml = fs.readFileSync(artifact('demo/index.html'), 'utf8');
const demoInfoPages = ['condiciones-compra.html', 'envios-entregas.html', 'informacion-pagos.html', 'cuidado-prendas.html'];

assert.match(rootHtml, /http-equiv="refresh" content="0;url=\/sandbox\/diseno\/"/, 'the preview root opens the clearly marked isolated design composition');
assert.match(rootHtml, /href="\/sandbox\/">Abrir la tienda Sandbox conectada/);
const routePairs = [['/sandbox/', sandboxHtml]];
for (const [route, html] of routePairs) {
  assert.match(html, /<meta name="sirevya-environment" content="sandbox">/);
  assert.match(html, /<meta name="sirevya-build-target" content="review-sandbox-readonly">/);
  assert.match(html, /https:\/\/xfrxvpzmderenmudegqt\.supabase\.co/, `${route} remains connected to the actual Sandbox project`);
  assert.doesNotMatch(html, /https:\/\/hnlbbtnfmbnbkcgegufa\.supabase\.co|const\s+WOMPI_PUBLIC_KEY\s*=\s*["']pub_prod_/);
  assert.doesNotMatch(html, /src="\/preview-sdk\.js"/, 'connected Sandbox must not use the local preview SDK shim');
  assert.match(html, /src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@/);
  assert.ok(html.includes('src="/sandbox/storefront-homepage.js'),
    'The real Sandbox renderer must load from its canonical path, with or without a cache-busting query.');
  assert.ok(html.includes('href="/sandbox/storefront-experience.css?v=20261213-catalog-fallback1"'), "Sandbox-only experience styling is cache-busted");
  assert.match(html, /sirevya-build-target" content="review-sandbox-readonly/);
  assert.match(html, /REVISIÓN · Sandbox real conectado · 2 productos actuales/);
  assert.match(html, /Contenido en revisión; no se declara una versión terminada/);
  assert.match(html, /href="\/sandbox\/_admin\.html">Abrir editor Sandbox/);
  assert.match(html, /href="\/demo\/">Ver DEMO local \(separada\)/);
  assert.match(html, /href="https:\/\/sirevya\.com\.co\/demo\/"/);
  assert.match(html, /src="\/preview-review\.js"/);
  assert.doesNotMatch(html, /<link rel="canonical"[^>]*sirevya\.com\.co\/(?:"|sandbox\/)/);
  for (const name of ['confirmCheckout', 'payWithWompi', 'saveContraEntregaOrder']) {
    assert.match(html, new RegExp(`async function ${name}\\([^)]*\\)\\{\\s*if\\(typeof showToast==="function"\\)showToast\\("Revisión Sandbox: compras y pedidos deshabilitados\\."\\);return false;`), `${route} blocks ${name} even when showToast is optional`);
  }
}

assert.match(demoHtml, /<meta name="sirevya-build-target" content="preview-local">/);
assert.match(demoHtml, /<title>Sirevya · DEMO local<\/title>/);
assert.match(demoHtml, /DEMO LOCAL · catálogo estático de muestra; no es el Sandbox real/);
assert.match(demoHtml, /src="\/preview-sdk\.js"/);
assert.match(demoHtml, /src="\/preview-review\.js"/);
assert.match(demoHtml, /src="\/sirevya-category-view-router\.js/);
assert.doesNotMatch(demoHtml, /pub_prod_|hnlbbtnfmbnbkcgegufa\.supabase\.co|cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/);
assert.match(demoHtml, /href="https:\/\/sirevya\.com\.co\/demo\/"/);
assert.match(demoHtml, /href="\/">Abrir Sandbox real/);

const routes = JSON.parse(fs.readFileSync(artifact('manus-routes.json'), 'utf8')).routes;
for (const route of ['/', '/sandbox/', '/demo/', '/live/', '/sandbox/_admin.html']) {
  assert.ok(routes.some(item => item.path === route), `Missing route manifest entry ${route}`);
}
for (const file of demoInfoPages) assert.ok(routes.some(item => item.path === `/${file}`), `Missing route manifest entry /${file}`);
assert.match(fs.readFileSync(artifact('live/index.html'), 'utf8'), /url=\/sandbox\//, '/live/ redirects to /sandbox/');
const editorJs = fs.readFileSync(artifact('sandbox/_assets/_storefront-homepage-admin.js'), 'utf8');
assert.ok(editorJs.includes("previewFrame.src = '/demo/?preview=local'"), 'Only the built private editor local iframe points at /demo/');
assert.ok(editorJs.includes("const previewUrl = '/sandbox/?editor-preview=1'") && editorJs.includes('previewFrame.src = previewUrl'), 'Connected editor mode stays on the real Sandbox route');
assert.ok(fs.existsSync(artifact('sandbox/_admin.html')), 'The private Sandbox editor is available');
assert.ok(!fs.existsSync(artifact('admin.html')), 'Production admin must never be copied');
assert.ok(!fs.existsSync(artifact('sandbox/admin.html')), 'Production admin must never be copied under Sandbox');
for (const file of ['sandbox/storefront-homepage.js', 'sandbox/storefront-homepage.css', 'sandbox/storefront-experience.css']) {
  assert.equal(fs.readFileSync(artifact(file), 'utf8'), read(file), `${file} is copied from the real Sandbox source`);
}
assert.equal(fs.readFileSync(artifact('preview-sdk.js'), 'utf8'), read('sandbox/_preview/preview-sdk.js'));

function assertLocalAssetReferences(html, route) {
  const refs = [...html.matchAll(/(?:src|href)="(\/(?!\/)[^"?#]+)(?:[?#][^\"]*)?"/g)]
    .map(match => match[1])
    .filter(reference => /\.(?:js|css|webp|png|json|html|webmanifest)$/i.test(reference));
  for (const reference of refs) assert.ok(fs.existsSync(artifact(reference)), `${route}: missing local asset ${reference}`);
}
assert.match(rootHtml, /url=\/sandbox\/diseno\//);
assertLocalAssetReferences(sandboxHtml, '/sandbox/');
assertLocalAssetReferences(demoHtml, '/demo/');
for (const file of demoInfoPages) {
  const content = fs.readFileSync(artifact(file), 'utf8');
  assert.equal(content, read(file), `${file} is copied with its actual informational/SEO content`);
  assertLocalAssetReferences(content, `/demo/${file}`);
}

const receipt = JSON.parse(fs.readFileSync(artifact('build-receipt.json'), 'utf8'));
const sourceMainSha = execFileSync('git', ['rev-parse', 'origin/main'], { cwd: root, encoding: 'utf8' }).trim();
assert.equal(receipt.sourceMainSha, sourceMainSha, 'The source receipt follows current origin/main dynamically');
assert.equal(receipt.noProductionWrite, true);
assert.equal(receipt.mode, 'connected-sandbox-review-with-local-demo');
const productionRouterSource = read('sirevya-category-view-router.js');
assert.match(productionRouterSource, /catalogPanel\.hidden = true/,
  'Production router must prevent the obsolete category panel from flashing beneath the editorial homepage.');
const routerSource = execFileSync('git', ['show', 'origin/main:sirevya-category-view-router.js'], { cwd: root, encoding: 'utf8' });
assert.equal(fs.readFileSync(artifact('sirevya-category-view-router.js'), 'utf8'), routerSource,
  'The isolated /demo/ retains the stable #227 router from the current main baseline.');
// These Production assets are already integrated in main. Verify their live
// contracts directly; the protected-source diff is compared around a fresh
// isolated build above. Do not compare them to an older origin/main snapshot.
assert.match(read('admin.html'), /href="\/admin-homepage\.html"/, 'The Production homepage editor link is integrated');
const homepageMigration = 'supabase/migrations/20261210120000_production_configurable_storefront_homepage.sql';
assert.ok(fs.existsSync(path.join(root, homepageMigration)), 'The approved additive Production homepage migration is integrated');
const migrationSource = read(homepageMigration);
assert.match(migrationSource, /CREATE OR REPLACE FUNCTION public\.get_public_homepage_config/i);
assert.match(migrationSource, /CREATE OR REPLACE FUNCTION public\.admin_save_homepage_config/i);
assert.match(migrationSource, /auth\.uid\(\)[\s\S]*?public\.is_store_admin\(\)/i, 'homepage writes remain restricted to store admins');
assert.match(read('index.html'), /sirevya-official-finish\.css\?v=20261218-monochrome-product-detail2/);
const productionIndex = read('index.html');
assert.match(productionIndex, /storefront-homepage\.js\?v=20261224-collection-availability1/,
  'The official storefront loads the original Manus editorial renderer.');
assert.match(productionIndex, /storefront-homepage\.css\?v=[a-zA-Z0-9-]+/,
  'The official storefront loads a cache-versioned editorial stylesheet used by the renderer.');
assert.doesNotMatch(productionIndex, /sirevya-official-homepage\.js\?v=/,
  'The superseded compact renderer must not own the official homepage.');
for (const id of ['storefrontHomepage', 'homepageBannerRegion', 'homepageFeaturedCategories', 'homepageEditorialSections']) {
  assert.match(productionIndex, new RegExp('id="' + id + '"'), `The official editorial homepage includes ${id}.`);
}
assert.match(productionIndex, /catalogInitialLoadComplete=true;[\s\S]{0,120}window\.refreshStorefrontHomepage\?\.\(\);/,
  'The editorial renderer refreshes after the real catalog has loaded.');
console.log('PASS: / opens the isolated design; real Sandbox stays connected at /sandbox/; /demo/ remains separate; no Production source/admin mutation.');
