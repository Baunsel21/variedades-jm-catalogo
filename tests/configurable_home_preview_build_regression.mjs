import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const rows = JSON.parse(read('sandbox/_preview/catalog.json'));
assert.ok(rows.length > 12 && rows.length <= 100, 'Preview uses a bounded public read-only snapshot, not empty placeholders');
const requests = [];
const storage = new Map();
const location = { origin: 'https://preview.example', href: 'https://preview.example/' };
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
await assert.rejects(window.fetch('https://hnlbbtnfmbnbnbkcgegufa.supabase.co/rest/v1/rpc/create_order'), /solicitudes externas deshabilitadas/);
assert.equal(requests.length, 1, 'Only the local static catalog was fetched');
console.log('PASS: preview-local RPC/Storage/Edge writes and cross-origin fetch are blocked; complete editorial config with nonduplicate products.');

const built = path.join(root, 'dist', 'configurable-home-preview');
assert.ok(fs.existsSync(path.join(built, 'index.html')), 'Run configurable preview build before this test');
const html = fs.readFileSync(path.join(built, 'index.html'), 'utf8');
assert.match(html, /sirevya-build-target" content="preview-local/);
assert.match(html, /id="storefrontHomepage"/);
assert.match(html, /id="homepageEditorialSections"/);
assert.match(html, /preview-sdk\.js/);
assert.doesNotMatch(html, /pub_prod_|hnlbbtnfmbnbkcgegufa\.supabase\.co/);
assert.match(html, /Vista previa local: no se inicia ningún pago/);
assert.match(html, /async function payWithWompi\([^)]*\)\{\s*if\(typeof showToast==="function"\)showToast\("Vista previa local: no se inicia ningún pago\."\);return false;/);
assert.match(html, /async function saveContraEntregaOrder\([^)]*\)\{\s*if\(typeof showToast==="function"\)showToast\("Vista previa local: no se crea ningún pedido\."\);return false;/);
assert.match(html, /Vista previa local: no se crea ningún pedido/);
assert.match(html, /async function confirmCheckout\(\)\{\s*if\(typeof showToast==="function"\)showToast\("Vista previa local: no se crea ningún pedido\."\);return false;/);
const review = fs.readFileSync(path.join(built, 'preview-review.js'), 'utf8');
assert.match(review, /Compras deshabilitadas en esta revisión/);
assert.match(review, /new MutationObserver\(protectCheckout\)/);
assert.ok(!fs.existsSync(path.join(built, 'admin.html')));
assert.ok(!fs.existsSync(path.join(built, 'sandbox', 'admin.html')));
assert.match(html, /editorialIds\.includes\(String\(p\.id\?\?''\)\)/, 'Generated main renderer consumes editorial selection');
assert.match(html, /href="\/sandbox\/">Sandbox conectado/);
const sandboxHtml = fs.readFileSync(path.join(built, 'sandbox', 'index.html'), 'utf8');
assert.match(sandboxHtml, /xfrxvpzmderenmudegqt\.supabase\.co/);
assert.match(sandboxHtml, /sirevya-build-target" content="review-sandbox-readonly/);
assert.match(sandboxHtml, /async function payWithWompi\([^)]*\)\{\s*if\(typeof showToast==="function"\)showToast\("Revisión Sandbox: compras y pedidos deshabilitados\."\);return false;/);
assert.match(sandboxHtml, /async function confirmCheckout\(\)\{\s*if\(typeof showToast==="function"\)showToast\("Revisión Sandbox: compras y pedidos deshabilitados\."\);return false;/);
assert.match(sandboxHtml, /async function saveContraEntregaOrder\([^)]*\)\{\s*if\(typeof showToast==="function"\)showToast\("Revisión Sandbox: compras y pedidos deshabilitados\."\);return false;/);
assert.match(sandboxHtml, /src="\/preview-review\.js"/);
assert.ok(fs.existsSync(path.join(built, 'sandbox', 'manifest.webmanifest')));
assert.match(fs.readFileSync(path.join(built, 'live', 'index.html'), 'utf8'), /url=\/sandbox\//);
assert.ok(JSON.parse(fs.readFileSync(path.join(built, 'manus-routes.json'), 'utf8')).routes.some(route => route.path === '/sandbox/'));
const refs = [...html.matchAll(/(?:src|href)="(\/[^"#?]+)(?:\?[^"#]*)?"/g)].map(match => match[1]);
for (const reference of refs.filter(value => /\.(?:js|css|webp|png|html)$/.test(value))) {
  assert.ok(fs.existsSync(path.join(built, reference)), 'Missing local asset: ' + reference);
}
const receipt = JSON.parse(fs.readFileSync(path.join(built, 'build-receipt.json'), 'utf8'));
assert.equal(receipt.noProductionWrite, true);
assert.equal(receipt.sourceMainSha, 'd53a27a679da1cff0dd041455e01ac954bb878c6');
assert.equal(receipt.snapshotCount, rows.length);
execFileSync('git', ['diff', '--exit-code', 'origin/main', '--', 'index.html', 'admin.html', 'sirevya-official-homepage.js', 'sirevya-official-finish.css', 'supabase', 'infra'], { cwd: root, stdio: 'pipe' });
console.log('PASS: generated main visual shell has every local asset, no Production admin/payment key, and existing Production tracked sources are unchanged.');
