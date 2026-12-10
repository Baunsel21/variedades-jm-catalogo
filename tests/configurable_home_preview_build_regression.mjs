import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const rows = JSON.parse(read('sandbox/_preview/catalog.json'));
assert.ok(rows.length > 12 && rows.length <= 100, 'DEMO uses a bounded public read-only snapshot, not empty placeholders');
const requests = [];
const storage = new Map();
const location = { origin: 'https://preview.example', href: 'https://preview.example/demo/' };
const window = {
  fetch: async (input) => {
    requests.push(String(input));
    assert.equal(String(input), '/preview-catalog.json');
    return { ok: true, json: async () => rows };
  },
  dispatchEvent() {},
  localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) }
};
const context = vm.createContext({ window, location, localStorage: window.localStorage, URL, Event, console, setTimeout, clearTimeout });
vm.runInContext(read('sandbox/_preview/preview-sdk.js'), context);
await window.__SIREVYA_PREVIEW_DATA_READY;
const client = window.supabase.createClient('https://xfrxvpzmderenmudegqt.supabase.co', 'public-preview');
assert.equal((await client.rpc('get_public_catalog')).data.length, rows.length);
assert.equal((await client.rpc('get_public_catalog').range(0, 9)).data.length, 10);
const config = (await client.rpc('get_public_homepage_config')).data;
assert.equal(config.version, 1);
assert.ok(config.banners[0].active && config.banners[0].image_url === '/assets/sirevya-home-hero.webp');
assert.ok(config.categories.filter(category => category.active).length >= 3);
const visible = config.sections.filter(section => section.active);
assert.deepEqual(Array.from(visible, section => section.key), ['best_sellers', 'promotions', 'special_offers']);
assert.ok(visible.every(section => section.product_ids.length > 0));
const allIds = visible.flatMap(section => Array.from(section.product_ids));
assert.equal(allIds.length, new Set(allIds).size, 'Default commercial sections do not repeat the same cards');
assert.ok(allIds.every(id => rows.find(row => row.id === id)?.image_url), 'Every default editorial card has a real image');
assert.equal(config.sections.find(section => section.key === 'favorites').active, false);
for (const rpc of ['create_contra_delivery_order_with_cedula_type', 'admin_save_homepage_config', 'record_storefront_marketing_event']) {
  assert.equal((await client.rpc(rpc, {})).error.code, 'PREVIEW_WRITE_DISABLED');
}
assert.equal((await client.storage.from('any').upload('any', new Uint8Array())).error.code, 'PREVIEW_WRITE_DISABLED');
assert.equal((await client.functions.invoke('wompi-create-checkout')).error.code, 'PREVIEW_WRITE_DISABLED');
await assert.rejects(window.fetch('https://hnlbbtnfmbnbkcgegufa.supabase.co/rest/v1/rpc/create_order'), /solicitudes externas deshabilitadas/);
assert.equal(requests.length, 1, 'Only the same-origin local static catalog was fetched');
console.log('PASS: preview-local SDK blocks RPC/Storage/Edge writes and cross-origin fetch; DEMO fixture has a nonduplicate editorial config.');

const built = path.join(root, 'dist', 'configurable-home-preview');
const file = relative => path.join(built, relative);
assert.ok(fs.existsSync(file('index.html')), 'Run configurable preview build before this test');
const html = fs.readFileSync(file('demo/index.html'), 'utf8');
assert.match(html, /sirevya-build-target" content="preview-local/);
assert.match(html, /sirevya-preview-build" content="true/);
assert.match(html, /id="storefrontHomepage"/);
assert.match(html, /id="homepageEditorialSections"/);
assert.match(html, /preview-sdk\.js/);
assert.match(html, /src="\/sirevya-category-view-router\.js/);
assert.doesNotMatch(html, /pub_prod_|hnlbbtnfmbnbkcgegufa\.supabase\.co|cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/);
assert.match(html, /<title>Sirevya · DEMO local<\/title>/);
assert.match(html, /DEMO LOCAL · catálogo estático de muestra; no es el Sandbox real/);
assert.match(html, /async function payWithWompi\([^)]*\)\{\s*if\(typeof showToast==="function"\)showToast\("Vista previa local: no se inicia ningún pago\."\);return false;/);
assert.match(html, /async function saveContraEntregaOrder\([^)]*\)\{\s*if\(typeof showToast==="function"\)showToast\("Vista previa local: no se crea ningún pedido\."\);return false;/);
assert.match(html, /async function confirmCheckout\(\)\{\s*if\(typeof showToast==="function"\)showToast\("Vista previa local: no se crea ningún pedido\."\);return false;/);
const review = fs.readFileSync(file('preview-review.js'), 'utf8');
assert.match(review, /Compras deshabilitadas en esta revisión/);
assert.match(review, /new MutationObserver\(protectCheckout\)/);
assert.ok(!fs.existsSync(file('admin.html')));
assert.ok(!fs.existsSync(file('sandbox/admin.html')));
assert.match(html, /editorialIds\.includes\(String\(p\.id\?\?''\)\)/, 'Generated DEMO renderer consumes editorial selection');
assert.match(html, /href="\/">Abrir Sandbox real/);
assert.match(html, /href="\/sandbox\/_admin\.html\?preview=local">Editor · borrador local/);
assert.match(html, /<link rel="canonical" href="https:\/\/sirevya\.com\.co\/demo\/">/);
assert.doesNotMatch(html, /<link rel="canonical"[^>]*sirevya\.com\.co\/(?:"|sandbox\/)/);

const routes = JSON.parse(fs.readFileSync(file('manus-routes.json'), 'utf8')).routes;
assert.ok(routes.some(route => route.path === '/demo/'), 'DEMO has an explicit route-manifest entry');
const editorJs = fs.readFileSync(file('sandbox/_assets/_storefront-homepage-admin.js'), 'utf8');
assert.ok(editorJs.includes("previewFrame.src = '/demo/?preview=local'"), 'The built private editor local iframe points to DEMO, not connected root');
assert.ok(editorJs.includes("const previewUrl = '/sandbox/?editor-preview=1'"), 'Authenticated connected editor mode remains on the real Sandbox route');
assert.ok(editorJs.includes('previewFrame.src = previewUrl'), 'Connected Sandbox iframe uses its canonical URL only when needed');
assert.ok(editorJs.includes("previewFrame.getAttribute('src') !== previewUrl"), 'Sandbox auth refreshes must not reload the connected iframe');
assert.ok(fs.existsSync(file('sandbox/storefront-homepage.js')));
assert.ok(fs.existsSync(file('sandbox/storefront-homepage.css')));
assert.ok(fs.existsSync(file('sandbox/storefront-experience.css')), 'Sandbox-only experience CSS is copied');
assert.ok(fs.existsSync(file('sandbox/manifest.webmanifest')));
assert.match(fs.readFileSync(file('live/index.html'), 'utf8'), /url=\/sandbox\//);

function assertLocalAssetReferences(page, label) {
  const refs = [...page.matchAll(/(?:src|href)="(\/(?!\/)[^"?#]+)(?:[?#][^\"]*)?"/g)]
    .map(match => match[1])
    .filter(reference => /\.(?:js|css|webp|png|json|html|webmanifest)$/i.test(reference));
  for (const reference of refs) assert.ok(fs.existsSync(file(reference)), `${label}: missing local asset ${reference}`);
}
assertLocalAssetReferences(html, '/demo/');
const connectedRoot = fs.readFileSync(file('index.html'), 'utf8');
assertLocalAssetReferences(connectedRoot, '/');
const connectedStore = fs.readFileSync(file('sandbox/index.html'), 'utf8');
assert.match(connectedStore, /sirevya-build-target" content="review-sandbox-readonly/);
assert.match(connectedStore, /const WOMPI_PUBLIC_KEY="pub_test_preview_disabled"/);
assert.match(connectedStore, /if\(!isWompiSandboxEnvironmentSafe\(\).*?review-sandbox-readonly/);
assert.match(connectedStore, /async function confirmCheckout\(\)\{\s*if\(typeof showToast==="function"\)showToast\("Revisión Sandbox: compras y pedidos deshabilitados\."\);return false;/);
assert.match(connectedStore, /async function payWithWompi\([^)]*\)\{\s*if\(typeof showToast==="function"\)showToast\("Revisión Sandbox: compras y pedidos deshabilitados\."\);return false;/);
for (const [label, page] of [['DEMO', html], ['Sandbox', connectedStore]]) {
  let inlineIndex = 0;
  for (const match of page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!match[2].trim() || /type=["']application\/ld\+json["']/i.test(match[1])) continue;
    assert.doesNotThrow(() => new vm.Script(match[2]), `${label} inline script ${inlineIndex} must parse`);
    inlineIndex += 1;
  }
}

const receipt = JSON.parse(fs.readFileSync(file('build-receipt.json'), 'utf8'));
const originMain = execFileSync('git', ['rev-parse', 'origin/main'], { cwd: root, encoding: 'utf8' }).trim();
assert.equal(receipt.noProductionWrite, true);
assert.equal(receipt.sourceMainSha, originMain, 'Receipt records the current origin/main ref dynamically');
assert.equal(receipt.mode, 'connected-sandbox-review-with-local-demo');
assert.equal(receipt.snapshotCount, rows.length);
const sourceMainHtml = read('index.html');
assert.equal(receipt.mainHtmlSha256, createHash('sha256').update(sourceMainHtml).digest('hex'),
  'The build receipt must hash the current official storefront source, including approved homepage assets');
const baselineRouter = execFileSync('git', ['show', 'origin/main:sirevya-category-view-router.js'], { cwd: root, encoding: 'utf8' });
const productionRouter = read('sirevya-category-view-router.js');
assert.match(productionRouter, /catalogPanel\.hidden = true/,
  'Production router must prevent the obsolete category panel from flashing beneath the editorial homepage');
assert.equal(fs.readFileSync(file('sirevya-category-view-router.js'), 'utf8'), baselineRouter,
  'The isolated DEMO must retain the stable #227 category router from the current main baseline');
// The preview builder writes only under dist; it must not mutate tracked source files.
execFileSync('git', ['diff', '--exit-code', 'HEAD', '--', 'index.html', 'admin.html', 'sirevya-official-homepage.js', 'sirevya-official-finish.css', 'sirevya-category-view-router.js', 'supabase', 'infra'], { cwd: root, stdio: 'pipe' });
console.log('PASS: isolated /demo/ retains preview-local static SDK and stable #227 router; Production router fix remains isolated.');
