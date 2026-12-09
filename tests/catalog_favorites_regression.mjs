import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rootHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const sandboxHtml = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const homepage = readFileSync(new URL('../sandbox/storefront-homepage.js', import.meta.url), 'utf8');
const adminEditor = readFileSync(new URL('../storefront-homepage-admin.js', import.meta.url), 'utf8');

const forbidden = /favoritesOnlyToggle|favoritesFilterButton|productFavoriteButton|data-favorite-id|toggleCatalogFavorite|toggleFavoriteFilter|catalogFavoritesOnly|favoriteProductIds|SIREVYA_CATALOG_FAVORITES_KEY|sirevya_catalog_favorites_v1|homepage-favorite-button/i;
for (const [label, source] of [['Production', rootHtml], ['Sandbox', sandboxHtml], ['portada Sandbox', homepage]]) {
  assert.doesNotMatch(source, forbidden, `${label} no debe incluir controles de favoritos.`);
  assert.doesNotMatch(source, /[♥♡]/, `${label} no debe mostrar corazones.`);
}
assert.doesNotMatch(sandboxHtml, /localStorage\.clear\s*\(/);
assert.doesNotMatch(sandboxHtml, /localStorage\.removeItem\([^)]*sirevya_catalog_favorites_v1/);
assert.match(sandboxHtml, /class="catalogCardTitle"><div class="name">/);
assert.match(sandboxHtml, /productPublicPriceMarkup\(p\)/);
assert.match(sandboxHtml, /renderVariantOptions\(p\)/);
assert.match(sandboxHtml, /\.productReference\{display:none!important\}/);
assert.match(homepage, /const SECTION_KEYS = new Set\(\['best_sellers', 'promotions', 'special_offers'\]\)/);
assert.doesNotMatch(homepage, /favorite|favorit/i);
assert.match(adminEditor, /const VISIBLE_SECTION_KEYS = Object\.freeze\(\['best_sellers', 'promotions', 'special_offers'\]\)/);
assert.match(adminEditor, /active: row\.key !== 'favorites' && row\.active === true/);
assert.match(adminEditor, /VISIBLE_SECTION_KEYS\.includes\(row\.key\)/);
assert.doesNotMatch(adminEditor, /favorites:\s*['"]Favoritos['"]/);
console.log('PASS catalog_favorites_regression: hearts and Favorites section removed from catalog, homepage and admin; legacy RPC compatibility remains inactive.');
