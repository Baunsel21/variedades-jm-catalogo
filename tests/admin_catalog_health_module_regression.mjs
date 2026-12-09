import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../admin/catalog-health-panel.js', import.meta.url), 'utf8');
const sandbox = { window: {}, Number, String, Map, Set, Object, Array, URL };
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
  },
  {
    id: '5', name: 'Producto con URL inválida', code: 'SKU-05', sale_price: 45000,
    category: 'CAMISONES', image_url: 'https://:bad/image.webp', quantity: 1
  }
];
const original = JSON.stringify(products);
const report = api.analyze(products);

assert.equal(report.total, 5);
const emptyReport = api.analyze([]);
assert.equal(emptyReport.total, 0);
assert.equal(emptyReport.healthy, 0);
assert.equal(emptyReport.healthPercent, null,
  'an empty catalog must show an unavailable score, not a misleading perfect score');
assert.equal(report.inStock, 3);
assert.equal(report.outOfStock, 1);
assert.equal(report.unknownStock, 1);
assert.equal(report.counts.invalid_price, 1);
assert.equal(report.counts.missing_image, 2);
assert.equal(report.counts.invalid_image, 1);
assert.equal(report.counts.missing_category, 1);
assert.equal(report.counts.duplicate_code, 2,
  'all records sharing a normalized duplicate SKU are flagged');
assert.equal(report.needsReview, 5,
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

const unsafeImageReferences = [
  'https://:bad/image.webp',
  'https://cdn.example.test:99999/image.webp',
  'https://cdn.example.test:abc/image.webp',
  'https://user:pass@cdn.example.test/image.webp',
  'https://cdn.example.test\\@evil.test/image.webp',
  'https://cdn.example.test/ image.webp',
  '//cdn.example.test/image.webp',
  'http://cdn.example.test/image.webp',
  'javascript:alert(1)',
  'data:image/webp;base64,',
  'data:image/png;base64,%%%',
  'data:image/png;base64,aGVsbG8=',
  'data:image/jpeg;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII='
];
for (const imageUrl of unsafeImageReferences) {
  const result = api.analyze([{
    id: 'unsafe', name: 'Imagen de prueba', code: 'SAFE-1', sale_price: 1,
    category: 'TEST', image_url: imageUrl, quantity: 1
  }]);
  assert.equal(result.counts.invalid_image, 1, 'unsafe image reference is rejected: ' + imageUrl);
}

const safeImageReferences = [
  '/media/corset.webp',
  'assets/photo.webp',
  'https://cdn.example.test/corset.webp',
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII='
];
for (const imageUrl of safeImageReferences) {
  const result = api.analyze([{
    id: 'safe', name: 'Imagen de prueba', code: 'SAFE-2', sale_price: 1,
    category: 'TEST', image_url: imageUrl, quantity: 1
  }]);
  assert.equal(result.counts.invalid_image, 0, 'valid image reference remains accepted: ' + imageUrl);
}

const imageAliasFallback = api.analyze([{
  id: 'fallback', name: 'Producto con alias de galería', code: 'IMG-01',
  sale_price: 25000, category: 'TEST',
  images: [{ url: '', image_path: '/media/fallback.webp' }]
}]);
assert.equal(imageAliasFallback.counts.missing_image, 0,
  'an empty first image alias must not hide a valid fallback image_path');

const malformedStructuredImage = api.analyze([{
  id: 'malformed-json', name: 'Producto con metadatos rotos', code: 'IMG-02',
  sale_price: 25000, category: 'TEST', images: '["/media/broken.webp"'
}]);
assert.equal(malformedStructuredImage.counts.invalid_image, 1,
  'malformed JSON-like image metadata must not be accepted as a valid relative image path');

const cyclicGallery = [];
cyclicGallery.push(cyclicGallery);
const cyclicImageReport = api.analyze([{
  id: 'cyclic', name: 'Producto con galería cíclica', code: 'IMG-03',
  sale_price: 25000, category: 'TEST', images: cyclicGallery
}]);
assert.equal(cyclicImageReport.counts.missing_image, 1,
  'cyclic image metadata must not recurse indefinitely or abort the catalog audit');

const coercedNumericTypes = api.analyze([
  { id: 'bool-price', name: 'Precio booleano', code: 'NUM-01', sale_price: true,
    category: 'TEST', image_url: '/media/a.webp', quantity: 1 },
  { id: 'array-price', name: 'Precio arreglo', code: 'NUM-02', sale_price: [50000],
    category: 'TEST', image_url: '/media/b.webp', quantity: 1 },
  { id: 'object-price', name: 'Precio objeto', code: 'NUM-03', sale_price: { amount: 50000 },
    category: 'TEST', image_url: '/media/c.webp', quantity: 1 },
  { id: 'bool-stock', name: 'Stock booleano', code: 'NUM-04', sale_price: 50000,
    category: 'TEST', image_url: '/media/d.webp', quantity: true },
  { id: 'bool-variant', name: 'Variante con stock booleano', code: 'NUM-05', sale_price: 50000,
    category: 'TEST', image_url: '/media/e.webp', variants: [{ stock: true }] },
  { id: 'numeric-string', name: 'Cadena numérica válida', code: 'NUM-06', sale_price: '50000',
    category: 'TEST', image_url: '/media/f.webp', quantity: '4' }
]);
assert.equal(coercedNumericTypes.counts.invalid_price, 3,
  'boolean, array and object prices must not be implicitly converted to valid COP values');
assert.equal(coercedNumericTypes.unknownStock, 2,
  'boolean product or variant stock must be treated as unknown, not as one unit');
assert.equal(coercedNumericTypes.inStock, 4,
  'only the four products with trustworthy integer stock count as in stock');
assert.equal(coercedNumericTypes.healthy, 3,
  'a numeric-string COP price and integer stock remain valid');

const variantIntegrity = api.analyze([{
  id: 'variant-integrity', name: 'Corset con variantes por revisar', code: 'VAR-01',
  sale_price: 50000, category: 'Corsets', image_url: '/media/variant.webp',
  variants: [
    { color: 'Azul petróleo', size: 'M', stock: 2, color_hex: '#2468AC' },
    { color: 'AZUL PETROLEO', size: ' M ', stock: 0, color_hex: 'rgb(20,30,40)' }
  ]
}]);
assert.equal(variantIntegrity.counts.duplicate_variant, 1,
  'variant keys that differ only by accents, case or surrounding whitespace are flagged');
assert.equal(variantIntegrity.counts.invalid_variant_hex, 1,
  'a non-HEX color value stored on a variant is flagged');
const duplicateVariantIssue = variantIntegrity.issues.find(issue => issue.code === 'duplicate_variant');
const invalidHexIssue = variantIntegrity.issues.find(issue => issue.code === 'invalid_variant_hex');
assert.ok(duplicateVariantIssue?.detail.includes('AZUL PETROLEO / M (filas 1 y 2)'),
  'duplicate-variant findings identify the exact color, size and source rows');
assert.ok(invalidHexIssue?.detail.includes('AZUL PETROLEO / M · HEX: rgb(20,30,40)'),
  'invalid-HEX findings identify the exact variant and stored malformed value');

const validVariants = api.analyze([{
  id: 'variant-valid', name: 'Corset con variantes válidas', code: 'VAR-02',
  sale_price: 50000, category: 'Corsets', image_url: '/media/variant-valid.webp',
  variants: [
    { color: 'Azul petróleo', size: 'M', stock: 2, color_hex: '#2468ac' },
    { color: 'Azul petróleo', size: 'L', stock: 1, color_hex: '' }
  ]
}]);
assert.equal(validVariants.counts.duplicate_variant, 0,
  'different sizes of the same color are not mistaken for duplicate variants');
assert.equal(validVariants.counts.invalid_variant_hex, 0,
  'an optional empty HEX value does not count as malformed');

const brokenVariantRow = {};
Object.defineProperty(brokenVariantRow, 'color', {
  get() { throw new Error('malformed color getter'); }
});
const malformedVariantMetadata = api.analyze([{
  id: 'bad-variant-row', name: 'Corset con variante ilegible', code: 'VAR-BAD-01',
  sale_price: 50000, category: 'Corsets', image_url: '/media/valid.webp',
  variants: [brokenVariantRow, { color: 'Menta', size: 'M', stock: 1, color_hex: '#12aa88' }]
}]);
assert.equal(malformedVariantMetadata.total, 1,
  'malformed variant metadata must not abort the whole product audit');
assert.equal(malformedVariantMetadata.counts.malformed_variant_metadata, 1,
  'a throwing variant field getter is reported as unreadable metadata');
assert.equal(malformedVariantMetadata.unknownStock, 1,
  'stock is not trusted when a variant row cannot be fully inspected');
const throwingVariantsList = {
  id: 'bad-variants-list', name: 'Producto con lista ilegible', code: 'VAR-BAD-02',
  sale_price: 50000, category: 'Corsets', image_url: '/media/valid.webp',
  get variants() { throw new Error('broken variants getter'); }
};
const malformedVariantsListReport = api.analyze([throwingVariantsList]);
assert.equal(malformedVariantsListReport.counts.malformed_variant_metadata, 1,
  'a throwing variants property getter is reported instead of crashing the audit');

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

const throwingIdentity = {
  get id() { throw new Error('broken identity getter'); },
  get product_id() { throw new Error('broken fallback identity getter'); },
  name: '',
  code: '',
  sale_price: 12000,
  category: 'TEST',
  image_url: '/media/valid.webp',
  quantity: 1
};
const identityReport = api.analyze([throwingIdentity]);
assert.equal(identityReport.total, 1,
  'a product with throwing identity getters must not abort the entire catalog audit');
assert.equal(identityReport.counts.missing_name, 1);
assert.equal(identityReport.counts.missing_code, 1);
assert.equal(identityReport.issues[0].productId, '',
  'a broken product identity is represented as unavailable rather than throwing');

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
