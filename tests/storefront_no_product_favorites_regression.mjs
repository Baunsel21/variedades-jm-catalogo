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

console.log('storefront_no_product_favorites_regression: PASS');
