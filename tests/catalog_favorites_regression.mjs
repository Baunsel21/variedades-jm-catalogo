import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const sandboxHtml = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const editorialStorefront = readFileSync(new URL('../sandbox/storefront-homepage.js', import.meta.url), 'utf8');
const adminEditor = readFileSync(new URL('../storefront-homepage-admin.js', import.meta.url), 'utf8');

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
assert.doesNotMatch(card, /productFavoriteButton|data-favorite-id|toggleCatalogFavorite|aria-label="(?:Añadir|Quitar).*favoritos/i,
  'La tarjeta comercial no contiene botón ni acción de favoritos personales.');
assert.doesNotMatch(card, /[♥♡]/, 'La tarjeta comercial no muestra símbolos de corazón.');
assert.match(card, /class="name"/, 'El nombre del producto permanece en la tarjeta.');
assert.match(card, /class="price"/, 'El precio permanece en la tarjeta.');

assert.match(sandboxHtml, /class="productFavoriteButton"[^>]*data-favorite-id=[\s\S]*?toggleCatalogFavorite\(event,this\)/,
  'Las tarjetas del storefront Sandbox permiten guardar o quitar favoritos personales.');
assert.match(sandboxHtml, /const SIREVYA_CATALOG_FAVORITES_KEY=`\$\{SIREVYA_BROWSER_STORAGE_NAMESPACE\}sirevya_catalog_favorites_v1`/,
  'La lista personal se conserva en el almacenamiento namespaced de Sandbox.');
assert.match(editorialStorefront, /const favorite = typeof isCatalogFavorite === 'function'/,
  'Las tarjetas editoriales pueden marcar favoritos personales sin determinar la composición de la sección.');
assert.match(editorialStorefront, /class="homepage-favorite-button"[^>]*data-favorite-id=/,
  'Los productos de la portada Sandbox conservan su acción personal de favoritos.');
assert.match(editorialStorefront, /const SECTION_KEYS = new Set\(\['best_sellers', 'promotions', 'favorites', 'special_offers'\]\)/,
  'La portada mantiene la clave editorial Favoritos.');
assert.match(editorialStorefront, /section\.active === true && SECTION_KEYS\.has\(section\.key\)/,
  'La sección editorial Favoritos solo se muestra cuando la activa el administrador.');
assert.match(adminEditor, /const SECTION_KEYS = Object\.freeze\(\['best_sellers', 'promotions', 'favorites', 'special_offers'\]\)/,
  'El editor privado conserva la configuración de Favoritos editorial.');
const sectionProductsStart = editorialStorefront.indexOf('function sectionProducts(section)');
const sectionProductsEnd = editorialStorefront.indexOf('\n  function productCardData(', sectionProductsStart);
assert.ok(sectionProductsStart >= 0 && sectionProductsEnd > sectionProductsStart);
assert.doesNotMatch(editorialStorefront.slice(sectionProductsStart, sectionProductsEnd), /favoriteProductIds|isCatalogFavorite|catalogFavoritesOnly/,
  'La selección editorial de productos no depende de la lista personal del comprador.');

console.log('PASS catalog_favorites_regression: Production remains heart-free; Sandbox personal hearts and editorial Favorites are separate; old browser data is not deleted.');
