import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const homepage = readFileSync(new URL('../storefront-homepage.js', import.meta.url), 'utf8');
const homepageCss = readFileSync(new URL('../storefront-homepage.css', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

for (const forbidden of [
  'productFavoriteButton',
  'favoritesOnlyToggle',
  'favoritesFilterButton',
  'toggleCatalogFavorite',
  'toggleFavoriteFilter',
  'catalogFavoritesOnly',
  'favoriteProductIds',
  'SIREVYA_CATALOG_FAVORITES_KEY',
  'sirevya_catalog_favorites_v1',
  'data-favorite-id',
]) {
  assert.equal(source.includes(forbidden), false, `La tienda pública no debe incluir ${forbidden}.`);
}
assert.doesNotMatch(source, /[♥♡]/, 'La tienda pública no debe mostrar corazones.');
assert.doesNotMatch(admin, /[♥♡]/, 'El administrador tampoco debe conservar adornos de corazones.');
assert.doesNotMatch(admin, /elige tus favoritos/i, 'El administrador no debe conservar textos que promocionen Favoritos.');
assert.doesNotMatch(source, /localStorage\.(?:getItem|setItem|removeItem)\s*\([^)]*sirevya_catalog_favorites_v1/i,
  'Los favoritos personales antiguos no se leen, guardan ni borran desde la tienda.');

for (const [file, value] of [['portada', homepage], ['estilos de portada', homepageCss]]) {
  for (const marker of ['homepage-product-favorite', 'data-favorite-id', 'toggleCatalogFavorite', 'isCatalogFavorite', '♥', '♡']) {
    assert.equal(value.includes(marker), false, `Los favoritos deben permanecer eliminados de ${file}: ${marker}`);
  }
}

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

assert.doesNotMatch(source, /catalogAvailabilityFilter|catalogProductMatchesAvailability/,
  'El filtro de disponibilidad se retiró sin reintroducir estado de catálogo.');
assert.match(source, /productIsPubliclyPurchasable\(p\)/,
  'El catálogo solo renderiza productos que se pueden comprar actualmente.');
assert.doesNotMatch(source, /blocked\?'inventoryUnavailable'/,
  'Los productos no comprables ya no se muestran como tarjetas bloqueadas.');

console.log('PASS catalog_favorites_regression: sin estado ni controles de favoritos personales; catálogo, variantes, combos, carrito y checkout conservados.');
