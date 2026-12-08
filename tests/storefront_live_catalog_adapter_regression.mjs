'use strict';
import assert from 'node:assert/strict';
import '../sandbox/storefront-live-catalog-adapter.js';
const adapter = globalThis.SirevyaLiveCatalogAdapter;
const source = [
 { id: 7, name: 'Corset Rubí', category: { name: 'Corsets' }, price: 65000, sale_price: 50000, image_url: 'https://cdn.example.test/corset.webp', quantity: 3 },
 { id: 8, product_name: 'Body Encaje', category_name: 'Bodys', price: '50000', image_path: '/assets/body.webp', stock: 0 },
 { id: 9, title: 'Producto sin foto', category_id: 'Ofertas', price: 0, image_url: 'javascript:alert(1)' },
 null
];
const mapped = adapter.mapProducts(source);
assert.equal(mapped.length, 3);
assert.equal(mapped[0].price, 50000);
assert.equal(mapped[0].regularPrice, 65000);
assert.equal(mapped[0].isOnSale, true);
assert.equal(mapped[0].image, 'https://cdn.example.test/corset.webp');
assert.equal(mapped[1].image, '/assets/body.webp');
assert.equal(mapped[2].image, '');
assert.equal(mapped[2].price, 0);
assert.equal(adapter.filterProducts(mapped, { category: 'Corsets' }).length, 1);
assert.equal(adapter.filterProducts(mapped, { query: 'encaje', minPrice: 40000, maxPrice: 60000 }).length, 1);
assert.equal(adapter.filterProducts(mapped, { favoritesOnly: true, favorites: ['7'] }).length, 1);
assert.equal(adapter.filterProducts(mapped, { inStockOnly: true }).length, 1);
assert.equal(adapter.formatCOP(50000), '$50.000');
assert.equal(adapter.normalizeProduct({ id: 'decimal-1', name: 'Decimal', price: '50000.00' }).price, 50000,
  'decimal monetary strings must not be misread as thousands separators');
assert.equal(adapter.normalizeProduct({ id: 'locale-1', name: 'Locale', price: '$50.000' }).price, 50000,
  'Colombian thousands separators and currency symbols must be normalized');
assert.equal(adapter.normalizeProduct({ id: 'locale-2', name: 'Locale decimal', price: '50.000,00' }).price, 50000,
  'mixed locale separators must be parsed without changing the amount');
assert.equal(adapter.formatCOP(null), 'Consultar');
assert.equal(adapter.safeImage('//evil.test/a.png'), '');
assert.equal(adapter.safeImage('https://user:pass@cdn.example.test/image.webp'), '',
  'HTTPS URLs with embedded credentials must be rejected');
assert.equal(adapter.safeImage('https://'), '',
  'malformed HTTPS URLs must be rejected');
assert.equal(adapter.safeImage('../images/product.webp'), '../images/product.webp',
  'relative local asset paths remain supported');
assert.equal(adapter.safeImage('javascript:alert(1)'), '');
assert.equal(adapter.safeImage('data:image/svg+xml;base64,PHN2Zz4='), '');
assert.equal(adapter.safeImage('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
console.log('PASS: live catalog mapping, safe images, COP filters and stock/favorites predicates');
