import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = process.cwd();
const adapterSource = fs.readFileSync(path.join(root, 'sandbox', 'storefront-live-catalog-adapter.js'), 'utf8');
const context = { window: {}, globalThis: {}, Object, Array, TypeError, String };
context.globalThis = context;
vm.runInNewContext(adapterSource, context, { filename: 'storefront-live-catalog-adapter.js' });
const adapter = context.window.SirevyaStorefrontLiveCatalogAdapter;
assert.ok(adapter, 'the live catalog adapter exports a public API');
assert.equal(context.window.SirevyaLiveCatalogAdapter, adapter,
  'the selected PR #171 API name stays available to existing callers');

const products = [
  {
    id: 'catalog-uuid-1', code: 'REAL-001', name: 'Blusa real', category: 'CATEGORÍA REAL',
    quantity: 7, sale_price: '88500.00', colors: ['Rojo', 'Negro'], sizes: ['S', 'M'],
    variants: [{ color: 'Rojo', size: 'S', stock: 2, image_path: 'products/a.jpg' }],
    image_url: 'products/a.jpg', description: 'Descripción íntegra', size_guide: 'Guía íntegra',
    size_guide_image: 'products/guide.jpg', promo_enabled: true, promo_price: '68500.00',
    promo_starts_at: '2026-12-01T00:00:00Z', promo_ends_at: '2026-12-31T23:59:59Z',
    server_commercial_value: { preserve: ['long', 'metadata', 'and', 'nested', 'arrays'] }
  },
  { id: 'legacy-alias-row', product_id: 'alias-id', product_code: 'ALIAS-002', product_name: 'Alias name',
    category_name: 'Alias category', stock_quantity: 3, price: 12000, image: 'alias.jpg',
    active: true, promo_price: 9000, promo_enabled: false },
  { id: 'inactive', active: false, name: 'Never public' },
  { id: 'inactive-alias', is_active: false, name: 'Never public either' }
];

const adapted = adapter.adaptRows(products);
assert.equal(adapted.length, 2, 'only rows without an explicit inactive marker are kept');
assert.equal(adapted[0].id, 'catalog-uuid-1');
assert.equal(adapted[0].code, 'REAL-001');
assert.equal(adapted[0].name, 'Blusa real');
assert.equal(adapted[0].category, 'CATEGORÍA REAL');
assert.equal(adapted[0].sale_price, '88500.00', 'numeric precision/string representation is not clamped or rounded');
assert.equal(adapted[0].promo_enabled, true);
assert.equal(adapted[0].promo_price, '68500.00', 'server promotion price remains authoritative');
assert.equal(adapted[0].promo_starts_at, '2026-12-01T00:00:00Z');
assert.equal(adapted[0].promo_ends_at, '2026-12-31T23:59:59Z');
assert.deepEqual(JSON.parse(JSON.stringify(adapted[0].variants)), [{ color: 'Rojo', size: 'S', stock: 2, image_path: 'products/a.jpg' }]);
assert.deepEqual(JSON.parse(JSON.stringify(adapted[0].server_commercial_value)), { preserve: ['long', 'metadata', 'and', 'nested', 'arrays'] });
assert.equal(adapted[1].id, 'legacy-alias-row', 'an authoritative schema field wins over an alias');
assert.equal(adapted[1].product_id, 'alias-id', 'the adapter does not discard unknown fields');
assert.equal(adapted[1].code, 'ALIAS-002');
assert.equal(adapted[1].category, 'Alias category');
assert.equal(adapted[1].sale_price, 12000);
assert.equal(adapted[1].promo_price, 9000, 'the adapter does not recompute or overwrite promotion data');
assert.equal(adapted[1].promo_enabled, false);
assert.equal(adapter.adaptProduct({ quantity: null, active: true }).quantity, null,
  'missing/null commerce data is not replaced with invented values');
assert.throws(() => adapter.adaptRows({}), /must return an array/);
assert.equal(adapter.canonicalFields.includes('promo_enabled'), true);
assert.equal(adapter.canonicalFields.includes('variants'), true);
assert.equal(adapter.normalizeProduct(products[0]).promo_price, '68500.00',
  'the PR compatibility method preserves the whole real product rather than inventing a reduced shape');
assert.equal(adapter.mapProducts(products).length, 2,
  'the PR collection method name delegates to active public rows without synthesizing product data');

console.log('PASS storefront_live_catalog_adapter_regression: schema passthrough, bounded legacy aliases, explicit inactive exclusion, untruncated fields and server promo preservation.');
