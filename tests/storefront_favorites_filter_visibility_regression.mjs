import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sandbox = readFileSync('sandbox/index.html', 'utf8');
const production = readFileSync('index.html', 'utf8');
const homepage = readFileSync('sandbox/storefront-homepage.js', 'utf8');
const admin = readFileSync('storefront-homepage-admin.js', 'utf8');
const css = readFileSync('sandbox/storefront-experience-finish.css', 'utf8');

const removed = /favoritesOnlyToggle|favoritesFilterButton|productFavoriteButton|data-favorite-id|toggleCatalogFavorite|toggleFavoriteFilter|catalogFavoritesOnly|favoriteProductIds|SIREVYA_CATALOG_FAVORITES_KEY|sirevya_catalog_favorites_v1|homepage-favorite-button/i;
for (const [label, source] of [['Production', production], ['Sandbox', sandbox], ['homepage', homepage]]) {
  assert.doesNotMatch(source, removed, `${label} no debe incluir controles de favoritos.`);
  assert.doesNotMatch(source, /[♥♡]/, `${label} no debe mostrar corazones.`);
}
assert.match(homepage, /const SECTION_KEYS = new Set\(\['best_sellers', 'promotions', 'special_offers'\]\)/);
assert.doesNotMatch(homepage, /favorite|favorit/i);
assert.match(admin, /const VISIBLE_SECTION_KEYS = Object\.freeze\(\['best_sellers', 'promotions', 'special_offers'\]\)/);
assert.match(admin, /active: row\.key !== 'favorites' && row\.active === true/);
assert.match(admin, /VISIBLE_SECTION_KEYS\.includes\(row\.key\)/);
assert.doesNotMatch(admin, /favorites:\s*['"]Favoritos['"]/);
assert.doesNotMatch(css, /productFavoriteButton|homepage-favorite-button|favoritesFilterButton/);
assert.match(sandbox, /productPublicPriceMarkup\(p\)/);
assert.match(sandbox, /renderVariantOptions\(p\)/);
console.log('PASS storefront_favorites_filter_visibility_regression: no hearts, personal favorites or editorial Favorites in storefront/admin UI.');
