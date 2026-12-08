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
assert.equal(adapter.formatCOP(null), 'Consultar');
assert.equal(adapter.safeImage('//evil.test/a.png'), '');
assert.equal(adapter.safeImage('javascript:alert(1)'), '');
assert.equal(adapter.safeImage('data:image/svg+xml;base64,PHN2Zz4='), '');
assert.equal(adapter.safeImage('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
console.log('PASS: live catalog mapping, safe images, COP filters and stock/favorites predicates');
