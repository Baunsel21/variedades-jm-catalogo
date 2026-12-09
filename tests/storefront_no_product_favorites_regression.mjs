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

assert.match(source, /class="catalogCardTitle"><div class="name">/);
assert.match(source, /money\(p\.sale_price\)/);
assert.match(source, /renderVariantOptions\(p\)/);
assert.match(source, /\.productReference\{display:none!important\}/);

const paymentValues = [...source.matchAll(/name="paymentMethod" value="([^"]+)"/g)].map(match => match[1]);
assert.deepEqual(paymentValues, ['Wompi', 'Contra entrega']);
assert.match(source, /checkout\.wompi\.co\/p\//, 'El pago en línea debe seguir redirigiendo al checkout alojado de Wompi.');
assert.match(source, /Elige en Wompi tarjeta, PSE, Nequi, Bancolombia/, 'La tienda debe explicar que el método se elige dentro de Wompi.');

await import('./official_sirevya_finish_regression.mjs');

console.log('storefront_no_product_favorites_regression: PASS');
