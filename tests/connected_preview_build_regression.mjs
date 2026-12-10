import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const built = path.join(root, 'dist', 'configurable-home-preview');
const artifact = file => path.join(built, file);
const rootHtml = fs.readFileSync(artifact('index.html'), 'utf8');
const sandboxHtml = fs.readFileSync(artifact('sandbox/index.html'), 'utf8');
const demoHtml = fs.readFileSync(artifact('demo/index.html'), 'utf8');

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
  assert.match(html, /href="\/sandbox\/storefront-homepage\.css"/);
  assert.match(html, /href="\/sandbox\/storefront-experience\.css"/, 'Sandbox-only experience styling is used');
  assert.match(html, /src="\/sandbox\/storefront-homepage\.js"/);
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
assert.match(fs.readFileSync(artifact('live/index.html'), 'utf8'), /url=\/sandbox\//, '/live/ redirects to /sandbox/');
const editorJs = fs.readFileSync(artifact('sandbox/_assets/_storefront-homepage-admin.js'), 'utf8');
assert.ok(editorJs.includes("previewFrame.src = '/demo/?preview=local'"), 'Only the built private editor local iframe points at /demo/');
assert.ok(editorJs.includes("previewFrame.src = '/sandbox/?editor-preview=1'"), 'Connected editor mode stays on the real Sandbox route');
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

const receipt = JSON.parse(fs.readFileSync(artifact('build-receipt.json'), 'utf8'));
const sourceMainSha = execFileSync('git', ['rev-parse', 'origin/main'], { cwd: root, encoding: 'utf8' }).trim();
assert.equal(receipt.sourceMainSha, sourceMainSha, 'The source receipt follows current origin/main dynamically');
assert.equal(receipt.noProductionWrite, true);
assert.equal(receipt.mode, 'connected-sandbox-review-with-local-demo');
const baselineRouter = execFileSync('git', ['show', 'origin/main:sirevya-category-view-router.js'], { cwd: root, encoding: 'utf8' });
assert.equal(read('sirevya-category-view-router.js'), baselineRouter, 'The #227 router in the working tree remains identical to origin/main');
assert.equal(fs.readFileSync(artifact('sirevya-category-view-router.js'), 'utf8'), baselineRouter, 'The #227 router is shipped intact for /demo/');
// The connected preview builder remains read-only and isolated. Production now
// intentionally imports the approved Manus editorial storefront, so allow only that
// root presentation, its static Pages assets, and the conditional homepage seed.
const allowedChanges = new Set([
  'index.html',
  'storefront-homepage.js',
  'storefront-homepage.css',
  'scripts/generate_product_seo.mjs',
  '.github/workflows/seo-pages.yml',
  'supabase/migrations/20261210160000_production_editorial_homepage_defaults.sql',
  'tests/connected_preview_build_regression.mjs',
  'tests/seo_prerender_regression.mjs',
  'tests/production_editorial_homepage_regression.mjs',
]);
const changedFiles = execFileSync('git', ['diff', '--name-only', 'origin/main'], { cwd: root, encoding: 'utf8' })
  .trim().split('\\n').filter(Boolean);
assert.deepEqual(changedFiles.filter(file => !allowedChanges.has(file)), [],
  'The editorial promotion may change only the approved homepage, assets, conditional seed and tests.');
execFileSync('git', ['diff', '--exit-code', 'origin/main', '--', 'admin.html', 'admin-homepage.html', 'admin/_assets', 'sirevya-category-view-router.js', 'infra'], { cwd: root, stdio: 'pipe' });
const databaseChanges = execFileSync('git', ['diff', '--name-only', 'origin/main', '--', 'supabase', 'infra'], { cwd: root, encoding: 'utf8' }).trim().split('\\n').filter(Boolean);
assert.deepEqual(databaseChanges, ['supabase/migrations/20261210160000_production_editorial_homepage_defaults.sql'],
  'Only the conditional editorial homepage data seed may change under supabase.');
const officialIndex = read('index.html');
assert.match(officialIndex, /<meta name="sirevya-environment" content="production">/);
assert.match(officialIndex, /storefront-homepage\\.css\\?v=20261210-editorial1/);
assert.match(officialIndex, /storefront-homepage\\.js\\?v=20261210-editorial1/);
assert.match(officialIndex, /id="storefrontHomepage"/);
assert.match(read('storefront-homepage.js'), /get_public_homepage_config/);
console.log('PASS: isolated Sandbox preview remains read-only; only the approved Manus editorial homepage is integrated into Production.');
