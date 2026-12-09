import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rootStorefront = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const sandboxStorefront = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const sandboxHomepage = readFileSync(new URL('../sandbox/storefront-homepage.js', import.meta.url), 'utf8');
const adminEditor = readFileSync(new URL('../storefront-homepage-admin.js', import.meta.url), 'utf8');

const removed = /productFavoriteButton|favoritesOnlyToggle|favoritesFilterButton|toggleCatalogFavorite|toggleFavoriteFilter|catalogFavoritesOnly|favoriteProductIds|SIREVYA_CATALOG_FAVORITES_KEY|data-favorite-id|sirevya_catalog_favorites_v1|homepage-favorite-button/i;
for (const [label, source] of [['storefront principal', rootStorefront], ['storefront Sandbox', sandboxStorefront], ['portada Sandbox', sandboxHomepage]]) {
  assert.doesNotMatch(source, removed, `${label} no debe incluir controles de favoritos.`);
  assert.doesNotMatch(source, /[♥♡]/, `${label} no debe mostrar corazones.`);
}
for (const source of [rootStorefront, sandboxStorefront]) {
  assert.match(source, /class="catalogCardTitle"><div class="name">/);
  assert.match(source, /renderVariantOptions\(p\)/);
  assert.match(source, /\.productReference\{display:none!important\}/);
}
assert.match(rootStorefront, /money\(p\.sale_price\)/);
assert.match(sandboxStorefront, /productPublicPriceMarkup\(p\)/);
assert.match(sandboxHomepage, /const SECTION_KEYS = new Set\(\['best_sellers', 'promotions', 'special_offers'\]\)/);
assert.match(adminEditor, /const VISIBLE_SECTION_KEYS = Object\.freeze\(\['best_sellers', 'promotions', 'special_offers'\]\)/);
assert.match(adminEditor, /active: row\.key !== 'favorites' && row\.active === true/);
assert.doesNotMatch(adminEditor, /favorites:\s*['"]Favoritos['"]/);

const paymentValues = [...rootStorefront.matchAll(/name="paymentMethod" value="([^"]+)"/g)].map(match => match[1]);
assert.deepEqual(paymentValues, ['Wompi', 'Contra entrega']);
assert.match(rootStorefront, /checkout\.wompi\.co\/p\//);
assert.match(rootStorefront, /Elige en Wompi tarjeta, PSE, Nequi, Bancolombia/);
await import('./official_sirevya_finish_regression.mjs');

console.log('storefront_no_product_favorites_regression: PASS — no hearts or Favorites section; catalog and payment flows retained.');
