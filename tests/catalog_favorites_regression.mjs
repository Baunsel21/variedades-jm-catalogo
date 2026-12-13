import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const homepage = readFileSync(new URL('../storefront-homepage.js', import.meta.url), 'utf8');
const homepageCss = readFileSync(new URL('../storefront-homepage.css', import.meta.url), 'utf8');

for (const marker of [
  'productFavoriteButton',
  'favoritesOnlyToggle',
  'data-favorite-id',
  'toggleCatalogFavorite',
  'toggleFavoriteFilter',
  'catalogFavoritesOnly',
  'favoriteProductIds',
  'SIREVYA_CATALOG_FAVORITES_KEY',
  'sirevya_catalog_favorites_v1',
]) {
  assert.ok(source.includes(marker), `La tienda debe conservar el control personal de favoritos: ${marker}`);
}
assert.match(source, /localStorage\.getItem\(SIREVYA_CATALOG_FAVORITES_KEY\)/);
assert.match(source, /localStorage\.setItem\(SIREVYA_CATALOG_FAVORITES_KEY/);
assert.match(source, /if\(catalogFavoritesOnly&&!favoriteProductIds\.has\(String\(p\.id\)\)\)return false/);
assert.match(source, /class="productFavoriteButton" type="button" data-favorite-id=/);

const filterButton = source.match(/<button id="favoritesOnlyToggle"[^>]*>([\s\S]*?)<\/button>/)?.[1] || '';
assert.ok(filterButton, 'Debe existir un acceso compacto para filtrar los productos guardados.');
assert.doesNotMatch(filterButton, /Favoritos/i, 'El acceso usa solo el corazón, sin una etiqueta visible.');

assert.match(homepage, /const SECTION_KEYS = new Set\(\['best_sellers', 'promotions', 'special_offers'\]\)/);
assert.doesNotMatch(homepage, /SECTION_KEYS = new Set\([^)]*favorites/i,
  'La sección editorial Favoritos no se muestra al cargar la portada.');
assert.match(homepage, /homepage-product-favorite/);
assert.match(homepage, /data-favorite-id=/);
assert.match(homepage, /favorite\s*:\s*favorite|stock, favorite/);
assert.match(homepageCss, /\.homepage-product-favorite\[aria-pressed="true"\]/);

assert.match(source, /catalogProductMatchesAvailability\(p,catalogAvailabilityFilter\)/,
  'El filtro de disponibilidad sigue conectado al catálogo.');
assert.match(source, /money\(p\.sale_price\)/, 'Las tarjetas conservan su precio público.');
assert.match(source, /renderVariantOptions\(p\)/, 'Las variantes continúan disponibles.');
assert.match(source, /renderStorefrontComboCatalog\(\)/, 'El catálogo de combos continúa disponible.');
assert.match(source, /renderCart\(\)/, 'El carrito sigue conectado al render del catálogo.');

for (const [name, entry] of [
  ['checkout', 'function getCheckoutItems()'],
  ['carrito', 'function addToCart(p,event)'],
  ['envíos', 'function updateShipping('],
  ['Wompi', 'function sendCart('],
]) {
  assert.ok(source.includes(entry), `Se conserva el punto de entrada de ${name}.`);
}

console.log('PASS catalog_favorites_regression: product hearts and personal filter work by browser storage; editorial Favorites stays hidden by default; catalog and checkout preserved.');
