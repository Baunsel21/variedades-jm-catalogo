import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const homepage = fs.readFileSync(new URL('../storefront-homepage.js', import.meta.url), 'utf8');

for (const marker of [
  'favoritesOnlyToggle',
  'favoritesFilterButton',
  'productFavoriteButton',
  'data-favorite-id',
  'toggleCatalogFavorite',
  'toggleFavoriteFilter',
]) {
  assert.equal(source.includes(marker), false, `La tienda no debe exponer controles de Favoritos personales: ${marker}`);
}

for (const marker of ['homepage-product-favorite', 'data-favorite-id', 'toggleCatalogFavorite', 'isCatalogFavorite', '♥', '♡']) {
  assert.equal(homepage.includes(marker), false, `La portada tampoco debe exponer Favoritos: ${marker}`);
}

console.log('PASS: storefront has no personal favorites controls or actions.');
