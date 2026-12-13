import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const homepage = readFileSync(new URL('../storefront-homepage.js', import.meta.url), 'utf8');

assert.match(source, /class="productFavoriteButton" type="button" data-favorite-id=/,
  'Cada tarjeta del catálogo debe conservar el corazón personal.');
assert.match(source, /function toggleCatalogFavorite\(/,
  'El corazón debe permitir guardar y quitar favoritos.');
assert.match(source, /id="favoritesOnlyToggle"[^>]*onclick="toggleFavoriteFilter\(\)"/,
  'El corazón compacto del catálogo debe permitir ver solo los guardados.');
assert.match(homepage, /homepage-product-favorite/,
  'Las tarjetas editoriales de la portada también conservan su corazón.');
assert.match(homepage, /const SECTION_KEYS = new Set\(\['best_sellers', 'promotions', 'special_offers'\]\)/,
  'No se debe renderizar una sección editorial Favoritos al cargar la portada.');
assert.match(source, /class="catalogCardTitle"><div class="name">/,
  'Se conserva el nombre limpio del producto.');
assert.match(source, /money\(p\.sale_price\)/);
assert.match(source, /renderVariantOptions\(p\)/);

const paymentValues = [...source.matchAll(/name="paymentMethod" value="([^"]+)"/g)].map(match => match[1]);
assert.deepEqual(paymentValues, ['Wompi', 'Contra entrega']);
assert.match(source, /checkout\.wompi\.co\/p\//);
assert.match(source, /Elige en Wompi tarjeta, PSE, Nequi, Bancolombia/);

await import('./official_sirevya_finish_regression.mjs');

console.log('storefront_no_product_favorites_regression: PASS — hearts restored; editorial Favorites hidden by default; catalog and payment methods preserved.');
