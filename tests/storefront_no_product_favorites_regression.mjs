import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

for (const forbidden of [
  'productFavoriteButton',
  'favoritesOnlyToggle',
  'favoritesFilterButton',
  'toggleCatalogFavorite',
  'toggleFavoriteFilter',
  'catalogFavoritesOnly',
  'favoriteProductIds',
]) {
  assert.equal(source.includes(forbidden), false);
}

assert.doesNotMatch(source, /[♥♡]/, 'La tienda pública no debe usar corazones decorativos ni controles de favoritos.');
assert.equal(source.includes('function catalogProductReferenceMarkup'), false, 'No debe existir el formateador de referencias públicas.');
assert.equal(source.includes('${catalogProductReferenceMarkup(p)}'), false, 'Las tarjetas no deben renderizar referencias técnicas.');
assert.match(source, /class="catalogCardTitle"><div class="name">/);
assert.match(source, /money\(p\.sale_price\)/);
assert.match(source, /renderVariantOptions\(p\)/);

const paymentValues = [...source.matchAll(/name="paymentMethod" value="([^"]+)"/g)].map(match => match[1]);
assert.deepEqual(paymentValues, ['Wompi', 'Contra entrega']);
assert.match(source, /checkout\.wompi\.co\/p\//);
assert.match(source, /Elige en Wompi tarjeta, PSE, Nequi, Bancolombia/);

await import('./official_sirevya_finish_regression.mjs');

console.log('storefront_no_product_favorites_regression: PASS');
