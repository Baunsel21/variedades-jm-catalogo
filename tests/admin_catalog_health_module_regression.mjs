import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../admin/catalog-health-panel.js', import.meta.url), 'utf8');
const sandbox = { window: {}, Number, String, Map, Set, Object, Array };
vm.runInNewContext(source, sandbox);
const api = sandbox.window.SirevyaCatalogHealth;
assert.ok(api && typeof api.analyze === 'function', 'the standalone read-only catalog audit API is exposed');

const products = [
  {
    id: '1', name: 'Corset clásico', code: 'COR-01', sale_price: 50000,
    category: 'CORSET', image_url: '/media/corset.webp', quantity: 7
  },
  {
    id: '2', name: 'Body sin ficha', code: 'BODY-02', sale_price: 0,
    category: '', image_url: '', quantity: 0
  },
  {
    id: '3', name: 'Cinturilla', code: 'COR-01', sale_price: 69000,
    category: 'CINTURILLA', images: ['https://cdn.example.test/cinturilla.webp'],
    variants: [{ stock: 2 }]
  },
  {
    id: '4', name: 'Producto sin medios', code: 'SKU-04', sale_price: 45000,
    category: 'CAMISONES', stock_metadata_available: true,
    stock_reliable: false, available_stock: null
  }
];
const original = JSON.stringify(products);
const report = api.analyze(products);

assert.equal(report.total, 4);
assert.equal(report.inStock, 2);
assert.equal(report.outOfStock, 1);
assert.equal(report.unknownStock, 1);
assert.equal(report.counts.invalid_price, 1);
assert.equal(report.counts.missing_image, 2);
assert.equal(report.counts.missing_category, 1);
assert.equal(report.counts.duplicate_code, 2,
  'all records sharing a normalized duplicate SKU are flagged');
assert.equal(report.needsReview, 3,
  'records with at least one issue are counted once in the review total');
assert.equal(report.healthy, 1);
assert.equal(report.healthPercent, 25);
assert.equal(JSON.stringify(products), original,
  'the audit must never mutate product rows');

const custom = api.analyze([{ id: 'x', title: 'Item', key: 'K1', amount: 12000, category_id: 7 }], {
  getName: product => product.title,
  getCode: product => product.key,
  getPrice: product => product.amount,
  getCategory: product => product.category_id,
  getImageUrls: () => ['/image.webp'],
  getStock: () => 3
});
assert.equal(custom.healthy, 1, 'data-shape adapters allow safe integration with the existing administrator model');

assert.doesNotMatch(source, /\bfetch\s*\(|\.rpc\s*\(|localStorage|sessionStorage|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM/i,
  'the catalog health module must remain read-only and must not call backend or browser storage APIs');
assert.match(source, /Revisión de calidad de solo lectura/);
assert.match(source, /onOpenProduct/,
  'the host admin explicitly supplies its existing product-editor action');
console.log('PASS admin_catalog_health_module_regression: catalog quality issues, duplicate SKU detection, stock trust handling, adapters, immutability and read-only contract.');
