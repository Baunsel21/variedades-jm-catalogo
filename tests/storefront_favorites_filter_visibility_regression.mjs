import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync('sandbox/index.html', 'utf8');
const productionHtml = readFileSync('index.html', 'utf8');
const homepage = readFileSync('sandbox/storefront-homepage.js', 'utf8');
const adminEditor = readFileSync('storefront-homepage-admin.js', 'utf8');
const experienceCss = readFileSync('sandbox/storefront-experience-finish.css', 'utf8');

for (const [label, source] of [['Production', productionHtml], ['Sandbox', html], ['portada', homepage]]) {
  assert.doesNotMatch(source, /favoritesOnlyToggle|favoritesFilterButton|productFavoriteButton|data-favorite-id|toggleCatalogFavorite|toggleFavoriteFilter|catalogFavoritesOnly|favoriteProductIds|SIREVYA_CATALOG_FAVORITES_KEY|sirevya_catalog_favorites_v1|homepage-favorite-button/i,
    `${label} no debe incluir controles personales de favoritos.`);
}
assert.match(homepage, /const SECTION_KEYS = new Set\(\['best_sellers', 'promotions', 'special_offers'\]\)/,
  'La portada solo permite las secciones comerciales aprobadas.');
assert.doesNotMatch(homepage, /favorite|favorit/i, 'La portada no conserva la sección editorial eliminada.');
assert.match(adminEditor, /const VISIBLE_SECTION_KEYS = Object\.freeze\(\['best_sellers', 'promotions', 'special_offers'\]\)/,
  'El administrador ofrece únicamente las tres secciones vigentes.');
assert.match(adminEditor, /active: row\.key !== 'favorites' && row\.active === true/,
  'La clave RPC heredada se fuerza a inactiva.');
assert.match(adminEditor, /VISIBLE_SECTION_KEYS\.includes\(row\.key\)/,
  'Los editores y las vistas previas filtran la clave deshabilitada.');
assert.doesNotMatch(experienceCss, /productFavoriteButton|homepage-favorite-button/,
  'Los estilos de la portada no conservan controles de favoritos.');
assert.match(html, /productPublicPriceMarkup\(p\)/, 'El precio real del catálogo permanece.');
assert.match(html, /renderVariantOptions\(p\)/, 'Las variantes permanecen disponibles.');

console.log('PASS storefront_favorites_filter_visibility_regression: no hay corazones, filtros ni sección Favoritos en catálogo, portada o administrador.');
