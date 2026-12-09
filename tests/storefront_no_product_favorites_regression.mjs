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
  assert.equal(source.includes(forbidden), false, \`La tienda oficial no debe incluir \${forbidden}.\`);
}

assert.match(source, /class="catalogCardTitle"><div class="name">\\$\\{esc\\(elegantProductTitle\\(p\\.name\\)\\)\\}<\\/div><\\/div>/);
assert.match(source, /money\\(p\\.sale_price\\)/, 'Las tarjetas deben conservar el precio.');
assert.match(source, /renderVariantOptions\\(p\\)/, 'Las tarjetas deben conservar la selección de variantes.');
assert.match(source, /\\.productReference\\{display:none!important\\}/, 'La referencia interna no debe mostrarse en la tarjeta.');

console.log('storefront_no_product_favorites_regression: PASS');
