import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rootStorefront = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const sandboxStorefront = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const sandboxHomepage = readFileSync(new URL('../sandbox/storefront-homepage.js', import.meta.url), 'utf8');

const forbiddenProductFavoriteControls = [
  'productFavoriteButton',
  'favoritesOnlyToggle',
  'favoritesFilterButton',
  'toggleCatalogFavorite',
  'toggleFavoriteFilter',
  'catalogFavoritesOnly',
  'favoriteProductIds',
  'SIREVYA_CATALOG_FAVORITES_KEY',
  'data-favorite-id',
];
for (const forbidden of forbiddenProductFavoriteControls) {
  assert.equal(rootStorefront.includes(forbidden), false, `Production remains independent from personal favorites: ${forbidden}.`);
}
for (const [label, source] of [['storefront principal', rootStorefront], ['storefront comercial Sandbox', sandboxStorefront]]) {
  assert.match(source, /class="catalogCardTitle"><div class="name">/,
    `${label} debe conservar el título comercial de la tarjeta.`);
  assert.match(source, /money\(p\.sale_price\)/,
    `${label} debe mostrar el precio real del catálogo.`);
}
assert.doesNotMatch(rootStorefront, /localStorage\.clear\s*\(/,
  'Production never clears unrelated browser storage.');
assert.doesNotMatch(rootStorefront, /localStorage\.removeItem\(\s*['"]sirevya_catalog_favorites_v1['"]\s*\)/,
  'Existing browser preferences are never deleted.');

assert.match(rootStorefront, /renderVariantOptions\(p\)/);
assert.match(rootStorefront, /\.productReference\{display:none!important\}/);
assert.match(sandboxStorefront, /<meta name="sirevya-environment" content="sandbox">/);
assert.match(sandboxStorefront, /SUPABASE_URL="https:\/\/xfrxvpzmderenmudegqt\.supabase\.co"/);
assert.match(sandboxStorefront, /const SIREVYA_CATALOG_FAVORITES_KEY=`\$\{SIREVYA_BROWSER_STORAGE_NAMESPACE\}sirevya_catalog_favorites_v1`/,
  'Sandbox favorites use the environment-specific storage namespace.');
assert.match(sandboxStorefront, /class="productFavoriteButton"[^>]*data-favorite-id=/,
  'Sandbox catalog cards retain an actionable personal-favorites heart.');
assert.match(sandboxStorefront, /id="favoritesOnlyToggle"[^>]*onclick="toggleFavoriteFilter\(\)"/,
  'Sandbox retains the personal favorites filter.');
assert.match(sandboxHomepage, /class="homepage-favorite-button"[^>]*data-favorite-id=/,
  'Sandbox editorial cards retain a separate personal heart.');
assert.match(sandboxHomepage, /'favorites'/,
  'La sección editorial Favoritos debe seguir disponible y ser configurable desde administración.');

const paymentValues = [...rootStorefront.matchAll(/name="paymentMethod" value="([^"]+)"/g)].map(match => match[1]);
assert.deepEqual(paymentValues, ['Wompi', 'Contra entrega']);
assert.match(rootStorefront, /checkout\.wompi\.co\/p\//,
  'El pago en línea debe seguir redirigiendo al checkout alojado de Wompi.');
assert.match(rootStorefront, /Elige en Wompi tarjeta, PSE, Nequi, Bancolombia/,
  'La tienda debe explicar que el método se elige dentro de Wompi.');

await import('./official_sirevya_finish_regression.mjs');

console.log('PASS storefront_favorites_environment_regression: personal hearts are confined to namespaced Sandbox; Production remains untouched.');
