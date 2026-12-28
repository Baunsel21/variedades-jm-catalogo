import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
// La vista previa (dist/configurable-home-preview/) no se versiona: se construye de forma determinista.
if (!existsSync('dist/configurable-home-preview/index.html')) {
  execFileSync(process.execPath, ['scripts/build_configurable_home_preview.mjs'], { cwd: process.cwd(), stdio: 'inherit' });
}
import fs from 'node:fs';
import vm from 'node:vm';

const read = file => fs.readFileSync(file, 'utf8');
const rows = JSON.parse(read('tests/fixtures/storefront_synthetic_qa_catalog.json'));
const storageReads = [];
const requests = [];
const location = { origin: 'https://design.example', href: 'https://design.example/sandbox/diseno/' };
const window = {
  __SIREVYA_SYNTHETIC_QA: true, __SIREVYA_EDITORIAL_DESIGN: true,
  fetch: async input => {
    requests.push(String(input));
    assert.equal(String(input), '/sandbox/qa/catalog.json');
    return { ok: true, json: async () => structuredClone(rows) };
  },
  dispatchEvent() {},
  localStorage: { getItem(key) { storageReads.push(key); return null; } }
};
vm.runInNewContext(read('sandbox/_preview/preview-sdk.js'), {
  window, location, localStorage: window.localStorage, URL, Event, console
});
await window.__SIREVYA_PREVIEW_DATA_READY;
assert.deepEqual(storageReads, ['sirevya-editorial-design-homepage-v1']);
const client = window.supabase.createClient('isolated', 'no-credential');
const config = (await client.rpc('get_public_homepage_config')).data;
assert.deepEqual(Array.from(config.categories, row => row.display_name), ['CORSETS', 'LENCERÍA', 'BODYS']);
assert.equal(new Set(config.categories.map(row => row.image_url)).size, 3);
assert.ok(config.categories.every(row => row.image_url.startsWith(location.origin + '/assets/editorial/')));
assert.ok(!config.categories.some(row => row.image_url === config.banners[0].image_url));
const sections = config.sections.filter(row => row.active);
assert.deepEqual(Array.from(sections, row => row.title), ['Más vendidos', 'Promociones', 'Ofertas especiales']);
assert.ok(sections.every(row => row.product_ids.length === 2));
assert.equal(new Set(sections.flatMap(row => Array.from(row.product_ids))).size, 6);
const catalog = (await client.rpc('get_public_catalog')).data;
assert.ok(catalog.every(row => row.name.endsWith('— muestra')));
assert.deepEqual(Array.from(catalog, row => row.id), rows.map(row => row.id));
assert.equal(catalog[0].quantity, rows[0].quantity);
assert.equal(config.presentation[config.banners[0].id].mobile.aspect_ratio, 'portrait');
for (const name of ['admin_save_homepage_config', 'create_order', 'reserve_inventory']) {
  assert.equal((await client.rpc(name, {})).error.code, 'PREVIEW_WRITE_DISABLED');
}
assert.equal((await client.storage.from('x').upload('x', new Uint8Array())).error.code, 'PREVIEW_WRITE_DISABLED');
assert.equal((await client.functions.invoke('wompi-create-checkout-sandbox')).error.code, 'PREVIEW_WRITE_DISABLED');
await assert.rejects(window.fetch('https://xfrxvpzmderenmudegqt.supabase.co/rest/v1/rpc/create_order'), /externas deshabilitadas/);
assert.deepEqual(requests, ['/sandbox/qa/catalog.json']);
const prefix = 'dist/configurable-home-preview/';
const html = read(prefix + 'sandbox/diseno/index.html');
assert.match(html, /window\.__SIREVYA_SYNTHETIC_QA=true;window\.__SIREVYA_EDITORIAL_DESIGN=true;/);
assert.match(html, /VISTA DE DISEÑO · productos, precios y stock de muestra\. No es inventario real/);
assert.match(html, /href="\/sandbox\/">Ver Sandbox real conectado/);
assert.match(html, /sirevya:editorial-design:v1:wompi:/);
assert.doesNotMatch(html, /xfrxvpzmderenmudegqt|hnlbbtnfmbnbkcgegufa|src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase/);
assert.doesNotMatch(html, /sirevya:synthetic-qa:v1:|sirevya:wompi:sandbox:v2:|jm_cod_order_draft_v1/);
const connected = read(prefix + 'sandbox/index.html');
assert.doesNotMatch(connected, /__SIREVYA_EDITORIAL_DESIGN|__SIREVYA_SYNTHETIC_QA|src="\/preview-sdk.js"/);
assert.match(connected, /https:\/\/xfrxvpzmderenmudegqt\.supabase\.co/);
assert.match(connected, /class="homepage-collections-title">Nuestras Colecciones/);
for (const file of ['hero-editorial', 'collection-corsets', 'collection-lingerie', 'collection-bodys']) {
  const asset = `assets/editorial/sirevya-${file}.webp`;
  assert.ok(fs.statSync(asset).size > 10000 && fs.statSync(asset).size < 250000);
  assert.equal(Buffer.compare(fs.readFileSync(asset), fs.readFileSync(prefix + asset)), 0);
}
assert.ok(JSON.parse(read(prefix + 'manus-routes.json')).routes.some(route => route.path === '/sandbox/diseno/'));
console.log('PASS editorial design: real Sandbox renderer, four distinct optimized assets, three configured collection destinations, three sections, isolated catalog/storage, no real writes or payments.');
