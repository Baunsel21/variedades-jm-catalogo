import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const homepage = readFileSync(new URL('../storefront-homepage.js', import.meta.url), 'utf8');

for (const forbidden of [
  'productFavoriteButton',
  'favoritesOnlyToggle',
  'favoritesFilterButton',
  'toggleCatalogFavorite',
  'toggleFavoriteFilter',
  'catalogFavoritesOnly',
  'favoriteProductIds',
  'SIREVYA_CATALOG_FAVORITES_KEY',
  'sirevya_catalog_favorites_v1',
  'data-favorite-id',
]) {
  assert.equal(source.includes(forbidden), false);
}
assert.doesNotMatch(source, /[♥♡]/, 'La tienda pública no debe mostrar corazones.');
assert.doesNotMatch(source, /localStorage\.(?:getItem|setItem|removeItem)\s*\([^)]*sirevya_catalog_favorites_v1/i,
  'La tienda no debe leer, guardar ni borrar favoritos personales antiguos.');

for (const marker of ['homepage-product-favorite', 'data-favorite-id', 'toggleCatalogFavorite', 'isCatalogFavorite', '♥', '♡']) {
  assert.equal(homepage.includes(marker), false, `La portada no debe exponer Favoritos: ${marker}`);
}

assert.equal(source.includes('function catalogProductReferenceMarkup'), false, 'No debe existir el formateador de referencias públicas.');
assert.equal(source.includes('${catalogProductReferenceMarkup(p)}'), false, 'Las tarjetas no deben renderizar referencias técnicas.');
assert.match(source, /class="catalogCardTitle"><div class="name">/);
assert.match(source, /money\(p\.sale_price\)/);
assert.match(source, /renderVariantOptions\(p\)/);

const paymentValues = [...source.matchAll(/name="paymentMethod" value="([^"]+)"/g)].map(match => match[1]);
assert.deepEqual(paymentValues, ['Wompi', 'Contra entrega']);
assert.match(source, /checkout\.wompi\.co\/p\//);
assert.match(source, /<b>Pago en línea con Wompi<\/b>/);
assert.doesNotMatch(source, /<b>Pago PSE<\/b>/);
assert.match(source, /<b>Pago contraentrega<\/b>/);

await import('./official_sirevya_finish_regression.mjs');

console.log('storefront_no_product_favorites_regression: PASS — sin corazones personales; catálogo y métodos de pago existentes conservados.');
