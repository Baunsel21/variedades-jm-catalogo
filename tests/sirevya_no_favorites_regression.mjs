import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const homepage = fs.readFileSync(new URL('../storefront-homepage.js', import.meta.url), 'utf8');

for (const marker of [
  'favoritesOnlyToggle',
  'productFavoriteButton',
  'data-favorite-id',
  'toggleCatalogFavorite',
  'toggleFavoriteFilter',
  'favoriteProductIds',
]) {
  assert.ok(source.includes(marker), `Falta el comportamiento solicitado de favoritos: ${marker}`);
}
assert.match(homepage, /homepage-product-favorite/);
assert.match(homepage, /const SECTION_KEYS = new Set\(\['best_sellers', 'promotions', 'special_offers'\]\)/);
const filterButton = source.match(/<button id="favoritesOnlyToggle"[^>]*>([\s\S]*?)<\/button>/)?.[1] || '';
assert.ok(filterButton);
assert.doesNotMatch(filterButton, /Favoritos/i, 'No se muestra una etiqueta textual permanente.');

console.log('PASS: product favorite hearts are available; the editorial Favorites section remains hidden until requested.');
