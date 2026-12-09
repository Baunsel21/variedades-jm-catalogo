import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const editorialStorefront = readFileSync(new URL('../sandbox/storefront-homepage.js', import.meta.url), 'utf8');
const adminEditor = readFileSync(new URL('../storefront-homepage-admin.js', import.meta.url), 'utf8');
const officialHomepage = readFileSync(new URL('../sirevya-official-homepage.js', import.meta.url), 'utf8');
const customerFavorites = readFileSync(new URL('../sirevya-customer-favorites.js', import.meta.url), 'utf8');
const customerFavoritesCss = readFileSync(new URL('../sirevya-customer-favorites.css', import.meta.url), 'utf8');

for (const removed of [
  'favoritesOnlyToggle',
  'favoritesFilterButton',
  'productFavoriteButton',
  'data-favorite-id',
  'toggleCatalogFavorite',
  'toggleFavoriteFilter',
  'catalogFavoritesOnly',
  'favoriteProductIds',
  'SIREVYA_CATALOG_FAVORITES_KEY',
  'sirevya_catalog_favorites_v1',
]) {
  assert.equal(html.includes(removed), false, `La tienda raíz no expone ni consulta favoritos personales: ${removed}.`);
}
assert.doesNotMatch(html, /localStorage\.clear\s*\(/,
  'La tienda nunca limpia por completo el almacenamiento del navegador.');
assert.doesNotMatch(html, /localStorage\.removeItem\(\s*['"]sirevya_catalog_favorites_v1['"]\s*\)/,
  'La tienda no elimina preferencias personales antiguas del navegador.');

const renderStart = html.indexOf('function render(){');
const renderEnd = html.indexOf('\nfunction catalogProductSortPrice(', renderStart);
assert.ok(renderStart >= 0 && renderEnd > renderStart, 'El renderer del catálogo raíz debe existir.');
const render = html.slice(renderStart, renderEnd);
assert.match(render, /catalogProductMatchesAvailability\(p,catalogAvailabilityFilter\)/,
  'El filtro de disponibilidad y stock permanece activo.');
assert.match(render, /money\(p\.sale_price\)/,
  'La tarjeta conserva el precio comercial del catálogo.');
assert.match(render, /renderVariantOptions\(p\)/,
  'La tarjeta conserva el contrato actual de variantes.');
assert.doesNotMatch(render, /favoriteProductIds|catalogFavoritesOnly|isCatalogFavorite|toggleCatalogFavorite/,
  'La renderización no filtra ni guarda favoritos personales.');

const cardStart = render.indexOf('return `<article class="card ');
const cardEnd = render.indexOf("}).join(''):'<div class=\"empty\"", cardStart);
assert.ok(cardStart >= 0 && cardEnd > cardStart, 'La plantilla comercial de tarjeta debe estar presente.');
const card = render.slice(cardStart, cardEnd);
assert.doesNotMatch(card, /productFavoriteButton|data-favorite-id|toggleCatalogFavorite/,
  'El renderer comercial mantiene separada la lógica de favoritos, añadida por una capa independiente.');
assert.match(officialHomepage, /sirevya-customer-favorites\.js/,
  'El storefront oficial debe cargar la capa independiente de favoritos.');
assert.match(officialHomepage, /sirevya-customer-favorites\.css/,
  'El storefront oficial debe cargar los estilos de favoritos.');
assert.match(card, /class="name"/, 'El nombre del producto permanece en la tarjeta.');
assert.match(card, /class="price"/, 'El precio permanece en la tarjeta.');

assert.match(editorialStorefront, /const SECTION_KEYS = new Set\(\['best_sellers', 'promotions', 'favorites', 'special_offers'\]\)/,
  'La portada mantiene la clave editorial Favoritos.');
assert.match(editorialStorefront, /section\.active === true && SECTION_KEYS\.has\(section\.key\)/,
  'La sección editorial Favoritos solo se muestra cuando la activa el administrador.');
assert.match(adminEditor, /const SECTION_KEYS = Object\.freeze\(\['best_sellers', 'promotions', 'favorites', 'special_offers'\]\)/,
  'El editor privado conserva la configuración de Favoritos editorial.');
assert.doesNotMatch(editorialStorefront, /productFavoriteButton|data-favorite-id|toggleCatalogFavorite|isCatalogFavorite/,
  'Las tarjetas editoriales no duplican la capa personal de favoritos.');

assert.match(customerFavorites, /const STORAGE_KEY = 'sirevya_catalog_favorites_v1'/,
  'Los favoritos personales se guardan con una clave propia y versionada.');
assert.match(customerFavorites, /aria-pressed/);
assert.match(customerFavorites, /event\.stopPropagation\(\)/,
  'Tocar el corazón no debe abrir accidentalmente el detalle del producto.');
assert.match(customerFavorites, /state\.filtering = state\.ids\.size > 0/,
  'El primer corazón abre el filtro de favoritos y retirar el último devuelve el catálogo completo.');
assert.match(customerFavorites, /new MutationObserver/,
  'Los corazones deben volver a añadirse cuando el catálogo se renderiza dinámicamente.');
assert.match(customerFavorites, /if \(button\.textContent !== heart\) button\.textContent = heart/,
  'El observer no debe provocar un bucle de mutaciones al volver a sincronizar el mismo corazón.');
assert.match(customerFavorites, /window\.addEventListener\('storage'/,
  'Los favoritos deben sincronizarse entre pestañas del mismo navegador.');
assert.match(customerFavoritesCss, /\.sirevya-customer-favorite/);
assert.match(customerFavoritesCss, /prefers-reduced-motion/);

console.log('PASS catalog_favorites_regression: corazones personales independientes, filtro bajo demanda, Favoritos editorial configurable y almacenamiento heredado preservado.');
