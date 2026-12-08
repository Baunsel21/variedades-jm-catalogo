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
const emptyReport = api.analyze([]);
assert.equal(emptyReport.total, 0);
assert.equal(emptyReport.healthy, 0);
assert.equal(emptyReport.healthPercent, null,
  'an empty catalog must show an unavailable score, not a misleading perfect score');
assert.equal(report.inStock, 2);
assert.equal(report.outOfStock, 1);
assert.equal(report.unknownStock, 1);
assert.equal(report.counts.invalid_price, 1);
assert.equal(report.counts.missing_image, 2);
assert.equal(report.counts.missing_category, 1);
assert.equal(report.counts.duplicate_code, 2,
  'all records sharing a normalized duplicate SKU are flagged');
assert.equal(report.needsReview, 4,
  'every product in a duplicate-SKU group is flagged for review');
assert.equal(report.healthy, 0);
assert.equal(report.healthPercent, 0);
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

const stringImageAdapter = api.analyze([{ id: 'y', name: 'Bodys', code: 'B-1', sale_price: 35000, category: 'BODYS' }], {
  getImageUrls: () => '/media/bodys.webp',
  getStock: () => 1
});
assert.equal(stringImageAdapter.healthy, 1,
  'a single image URL supplied by the host adapter is accepted');

// Image references are classified statically; the analyzer must not probe remote URLs.
const imageReferenceAudit = api.analyze([
  { id: 'img-1', name: 'Foto HTTPS', code: 'IMG-1', sale_price: 10000, category: 'CORSET', image_url: 'https://cdn.example.test/corset.webp', quantity: 1 },
  { id: 'img-2', name: 'Foto HTTP', code: 'IMG-2', sale_price: 10000, category: 'CORSET', image_url: 'http://cdn.example.test/corset.webp', quantity: 1 },
  { id: 'img-3', name: 'Foto script', code: 'IMG-3', sale_price: 10000, category: 'CORSET', image_url: 'javascript:alert(1)', quantity: 1 },
  { id: 'img-4', name: 'Foto relativa', code: 'IMG-4', sale_price: 10000, category: 'CORSET', image_url: '/media/corset.webp', quantity: 1 },
  { id: 'img-5', name: 'Foto data', code: 'IMG-5', sale_price: 10000, category: 'CORSET', image_url: 'data:image/webp;base64,UklGRg==', quantity: 1 },
  { id: 'img-6', name: 'Foto protocolo relativo', code: 'IMG-6', sale_price: 10000, category: 'CORSET', image_url: '//cdn.example.test/corset.webp', quantity: 1 }
]);
assert.equal(imageReferenceAudit.counts.invalid_image, 3,
  'HTTP, script and protocol-relative image references must be flagged; HTTPS and local/data image references remain accepted');
assert.equal(imageReferenceAudit.counts.missing_image, 0,
  'an unsafe image reference is distinct from a missing image');
assert.equal(imageReferenceAudit.issues.filter(issue => issue.code === 'invalid_image').length, 3);
assert.ok(api.issueMeta.invalid_image,
  'the image link issue is available to the read-only issue filter');
assert.ok(source.includes("['Enlace de foto por revisar', report.counts.invalid_image]"),
  'the health overview shows the new invalid-image metric');

const malformed = api.analyze([{ id: 'z' }], {
  getName: () => { throw new Error('bad product name'); },
  getCode: () => { throw new Error('bad product code'); },
  getPrice: () => { throw new Error('bad price'); },
  getCategory: () => { throw new Error('bad category'); },
  getImageUrls: () => { throw new Error('bad media'); },
  getStock: () => { throw new Error('bad stock'); }
});
assert.equal(malformed.total, 1,
  'one malformed product must not abort the whole audit');
assert.equal(malformed.counts.missing_name, 1);
assert.equal(malformed.counts.missing_code, 1);
assert.equal(malformed.counts.invalid_price, 1);
assert.equal(malformed.counts.missing_category, 1);
assert.equal(malformed.counts.missing_image, 1);
assert.equal(malformed.unknownStock, 1);

assert.doesNotMatch(source, /\bfetch\s*\(|\.rpc\s*\(|localStorage|sessionStorage|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM/i,
  'the catalog health module must remain read-only and must not call backend or browser storage APIs');
assert.match(source, /Revisión de calidad de solo lectura/);
assert.ok(source.includes("['Nombre pendiente', report.counts.missing_name]"),
  'the admin summary must surface products with missing names without opening the issue filter');
assert.ok(source.includes("['Referencia pendiente', report.counts.missing_code]"),
  'the admin summary must surface products without SKU/reference');

assert.match(source, /onOpenProduct/,
  'the host admin explicitly supplies its existing product-editor action');
console.log('PASS admin_catalog_health_module_regression: catalog quality issues, duplicate SKU detection, stock trust handling, adapters, immutability and read-only contract.');
