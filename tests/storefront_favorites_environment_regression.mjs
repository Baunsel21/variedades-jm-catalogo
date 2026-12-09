import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rootStorefront = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const sandboxStorefront = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const sandboxHomepage = readFileSync(new URL('../sandbox/storefront-homepage.js', import.meta.url), 'utf8');
const adminEditor = readFileSync(new URL('../storefront-homepage-admin.js', import.meta.url), 'utf8');

const forbidden = /productFavoriteButton|favoritesOnlyToggle|favoritesFilterButton|toggleCatalogFavorite|toggleFavoriteFilter|catalogFavoritesOnly|favoriteProductIds|SIREVYA_CATALOG_FAVORITES_KEY|data-favorite-id|homepage-favorite-button/i;
assert.doesNotMatch(rootStorefront, forbidden, 'Production no expone favoritos personales.');
assert.doesNotMatch(sandboxStorefront, forbidden, 'Sandbox no expone favoritos personales.');
assert.doesNotMatch(sandboxHomepage, forbidden, 'La portada Sandbox no añade botones de favoritos.');
assert.match(adminEditor, /const VISIBLE_SECTION_KEYS = Object\.freeze\(\['best_sellers', 'promotions', 'special_offers'\]\)/);
assert.match(adminEditor, /active: row\.key !== 'favorites' && row\.active === true/);

for (const source of [rootStorefront, sandboxStorefront]) {
  assert.match(source, /renderVariantOptions\(p\)/);
}
const paymentValues = [...rootStorefront.matchAll(/name="paymentMethod" value="([^"]+)"/g)].map(match => match[1]);
assert.deepEqual(paymentValues, ['Wompi', 'Contra entrega']);
assert.match(rootStorefront, /checkout\.wompi\.co\/p\//);
assert.match(rootStorefront, /Elige en Wompi tarjeta, PSE, Nequi, Bancolombia/);

console.log('PASS storefront_favorites_environment_regression: favoritos retirados de ambos storefronts; flujos comerciales y pagos conservados.');
