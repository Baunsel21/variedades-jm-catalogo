import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
// La vista previa (dist/configurable-home-preview/) no se versiona: se construye de forma determinista.
if (!existsSync('dist/configurable-home-preview/index.html')) {
  execFileSync(process.execPath, ['scripts/build_configurable_home_preview.mjs'], { cwd: process.cwd(), stdio: 'inherit' });
}
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = process.cwd();
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const rows = JSON.parse(read('tests/fixtures/storefront_synthetic_qa_catalog.json'));
assert.equal(rows.length, 6);
assert.ok(rows.every(row => row.name.startsWith('PRUEBA — ') && row.category.startsWith('PRUEBA ')));
assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
const first = rows[0];
assert.equal(first.quantity, first.variants.reduce((sum, variant) => sum + variant.stock, 0));
assert.equal(first.variants.find(row => row.color === 'Rojo' && row.size === 'S').stock, 2);
assert.equal(first.variants.find(row => row.color === 'Rojo' && row.size === 'M').stock, 1);
assert.equal(first.variants.find(row => row.color === 'Negro' && row.size === 'S').stock, 0);
assert.equal(first.variants.find(row => row.color === 'Negro' && row.size === 'M').stock, 3);
assert.equal(first.image_paths.length, 3);
const requests = [];
const storageReads = [];
const window = {
  __SIREVYA_SYNTHETIC_QA: true,
  fetch: async input => {
    requests.push(String(input));
    assert.equal(String(input), '/sandbox/qa/catalog.json');
    return { ok: true, json: async () => structuredClone(rows) };
  },
  dispatchEvent() {},
  localStorage: { getItem: key => { storageReads.push(key); return null; } }
};
const location = { origin: 'https://qa.example', href: 'https://qa.example/sandbox/qa/' };
const context = vm.createContext({ window, location, localStorage: window.localStorage, URL, Event, console });
vm.runInContext(read('sandbox/_preview/preview-sdk.js'), context);
await window.__SIREVYA_PREVIEW_DATA_READY;
assert.deepEqual(storageReads, ['sirevya-synthetic-qa-homepage-v1'], 'QA cannot read or overwrite the DEMO draft');
const client = window.supabase.createClient('fixture-only', 'no-credentials');
const catalog = (await client.rpc('get_public_catalog')).data;
assert.equal(catalog.length, 6);
assert.ok(catalog.every(row => row.image_url.startsWith(location.origin + '/')));
assert.ok(catalog[0].variants.filter(row => row.image_path).every(row => row.image_path.startsWith(location.origin + '/')));
const attrs = (await client.rpc('get_public_product_commercial_attributes')).data;
assert.equal(attrs[0].available_stock, 6);
assert.equal(attrs[0].stock_reliable, true);
assert.equal(attrs[0].available_variants.find(row => row.color === 'Negro' && row.size === 'S').available_stock, 0);
const photos = (await client.rpc('get_public_catalog_multifotos')).data;
assert.equal(photos[0].image_paths.length, 3);
const config = (await client.rpc('get_public_homepage_config')).data;
const sections = config.sections.filter(row => row.active);
assert.deepEqual(Array.from(sections, row => row.key), ['best_sellers', 'promotions', 'special_offers']);
assert.ok(sections.every(row => row.product_ids.length === 2));
assert.equal(new Set(sections.flatMap(row => Array.from(row.product_ids))).size, 6);
for (const name of ['admin_save_homepage_config', 'reserve_inventory', 'create_order', 'record_storefront_marketing_event']) {
  assert.equal((await client.rpc(name, {})).error.code, 'PREVIEW_WRITE_DISABLED');
}
assert.equal((await client.functions.invoke('wompi-create-checkout-sandbox')).error.code, 'PREVIEW_WRITE_DISABLED');
assert.equal((await client.storage.from('test').upload('no-upload', new Uint8Array())).error.code, 'PREVIEW_WRITE_DISABLED');
await assert.rejects(window.fetch('https://xfrxvpzmderenmudegqt.supabase.co/rest/v1/rpc/create_order'), /externas deshabilitadas/);
assert.equal(requests.length, 1);

const built = 'dist/configurable-home-preview/';
const qa = read(built + 'sandbox/qa/index.html');
const connected = read(built + 'sandbox/index.html');
assert.match(qa, /PRUEBA SINTÉTICA AISLADA/);
assert.match(qa, /window\.__SIREVYA_SYNTHETIC_QA=true;/);
assert.match(qa, /<script src="\/preview-sdk\.js"><\/script>/);
assert.doesNotMatch(qa, /src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase/);
assert.doesNotMatch(qa, /https:\/\/hnlbbtnfmbnbkcgegufa\.supabase\.co|const\s+WOMPI_PUBLIC_KEY\s*=\s*["']pub_prod_/);
assert.doesNotMatch(qa, /xfrxvpzmderenmudegqt\.supabase\.co|xfrxvpzmderenmudegqt/);
assert.match(qa, /const SUPABASE_URL="https:\/\/synthetic\.invalid"/);
assert.match(qa, /const SUPABASE_KEY="synthetic-no-credential"/);
assert.match(qa, /const WOMPI_STORAGE_PREFIX='sirevya:synthetic-qa:v1:wompi:';/);
assert.match(qa, /const COD_ORDER_DRAFT_KEY='sirevya:synthetic-qa:v1:cod_order_draft';/);
assert.doesNotMatch(qa, /sirevya:wompi:sandbox:v2:|jm_cod_order_draft_v1|sirevya_marketing_session_key/);
assert.match(qa, /id="catalogFilterToggle"/);
assert.match(qa, /class="brand brandWordmark"[^>]*onclick="return returnToCatalogHome\(event\)"/);
assert.match(qa, /function returnToCatalogHome\(event\)[\s\S]*?window\.returnSirevyaHome\(\)/);
assert.match(connected, /const WOMPI_STORAGE_PREFIX='sirevya:wompi:sandbox:v2:';/,
  'Connected Sandbox keeps its own unchanged storage namespace');
assert.doesNotMatch(connected, /__SIREVYA_SYNTHETIC_QA|src="\/preview-sdk\.js"/);
assert.match(connected, /src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase/);
assert.deepEqual(JSON.parse(read(built + 'sandbox/qa/catalog.json')), rows);
assert.ok(JSON.parse(read(built + 'manus-routes.json')).routes.some(route => route.path === '/sandbox/qa/'));
for (const name of ['confirmCheckout', 'payWithWompi', 'saveContraEntregaOrder']) {
  assert.match(qa, new RegExp(`async function ${name}\\([^)]*\\)\\{\\s*if\\(typeof showToast===\"function\"\\)showToast\\(\"Revisión Sandbox: compras y pedidos deshabilitados\\.\"\\);return false;`));
}
for (const match of qa.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
  if (match[2].trim() && !/application\/ld\+json/.test(match[1])) new vm.Script(match[2]);
}
console.log('PASS synthetic QA: crossed SKU stock and photos; three nonduplicate commercial sections; same-origin fixture only; RPC/Storage/Edge writes blocked; actual Sandbox HTML, no real catalog mutation.');
