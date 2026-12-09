import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rootHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const sandboxHtml = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const homepage = readFileSync(new URL('../sandbox/storefront-homepage.js', import.meta.url), 'utf8');
const adminEditor = readFileSync(new URL('../storefront-homepage-admin.js', import.meta.url), 'utf8');
const rubyCss = readFileSync(new URL('../sandbox/storefront-ruby.css', import.meta.url), 'utf8');
const commerceCss = readFileSync(new URL('../sandbox/storefront-commerce-unified.css', import.meta.url), 'utf8');

const removedCustomerFavorites = [
  'favoritesOnlyToggle', 'favoritesFilterButton', 'productFavoriteButton',
  'data-favorite-id', 'toggleCatalogFavorite', 'toggleFavoriteFilter',
  'catalogFavoritesOnly', 'favoriteProductIds', 'SIREVYA_CATALOG_FAVORITES_KEY',
  'sirevya_catalog_favorites_v1', 'homepage-favorite-button'
];
for (const [label, source] of [['Production', rootHtml], ['Sandbox', sandboxHtml], ['portada Sandbox', homepage]]) {
  for (const token of removedCustomerFavorites) {
    assert.equal(source.includes(token), false, `${label} no debe contener controles de favoritos: ${token}`);
  }
}
assert.doesNotMatch(sandboxHtml, /localStorage\.clear\s*\(/, 'No se borra el almacenamiento general del navegador.');
assert.doesNotMatch(sandboxHtml, /localStorage\.removeItem\([^)]*sirevya_catalog_favorites_v1/, 'No se eliminan preferencias antiguas de manera destructiva.');

assert.match(sandboxHtml, /class="catalogCardTitle"><div class="name">/, 'Las tarjetas conservan el nombre.');
assert.match(sandboxHtml, /productPublicPriceMarkup\(p\)/, 'Las tarjetas conservan el precio real.');
assert.match(sandboxHtml, /renderVariantOptions\(p\)/, 'Las tarjetas conservan las variantes.');
assert.match(sandboxHtml, /\.productReference\{display:none!important\}/, 'La referencia técnica no se muestra bajo el nombre.');
assert.doesNotMatch(sandboxHtml, /[♥♡]/, 'No quedan corazones decorativos o de favoritos en el storefront Sandbox.');
assert.doesNotMatch(rootHtml, /[♥♡]/, 'No quedan corazones decorativos en el storefront principal.');

assert.match(homepage, /const SECTION_KEYS = new Set\(\['best_sellers', 'promotions', 'special_offers'\]\)/,
  'La portada solo renderiza Más vendidos, Promociones y Ofertas especiales.');
assert.doesNotMatch(homepage, /favorite|favorit/i, 'La portada no conserva acciones ni secciones de favoritos.');

assert.match(adminEditor, /const VISIBLE_SECTION_KEYS = Object\.freeze\(\['best_sellers', 'promotions', 'special_offers'\]\)/,
  'El administrador solo ofrece tres secciones visibles.');
assert.match(adminEditor, /active: row\.key !== 'favorites' && row\.active === true/,
  'La clave heredada requerida por el RPC permanece siempre desactivada.');
assert.match(adminEditor, /state\.data\.sections\.filter\(row => VISIBLE_SECTION_KEYS\.includes\(row\.key\)\)/,
  'La sección eliminada no aparece en el editor.');
assert.match(adminEditor, /VISIBLE_SECTION_KEYS\.map\(key => \(\{ value: key, label: SECTION_LABELS\[key\] \}\)\)/,
  'Los banners no pueden enlazar a la sección eliminada.');
assert.doesNotMatch(adminEditor, /favorites:\s*['"]Favoritos['"]/,
  'El administrador no presenta Favoritos como opción visible.');

for (const css of [rubyCss, commerceCss]) {
  assert.doesNotMatch(css, /productFavoriteButton|favoritesFilterButton|homepage-favorite-button/,
    'Los estilos no conservan controles de favoritos eliminados.');
}

console.log('PASS catalog_favorites_regression: corazones, filtros y sección de favoritos retirados de catálogo, portada y administrador; compatibilidad RPC inactiva preservada.');
