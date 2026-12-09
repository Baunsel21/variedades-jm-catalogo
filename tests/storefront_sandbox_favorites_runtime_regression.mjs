import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sandbox = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const production = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const homepage = readFileSync(new URL('../sandbox/storefront-homepage.js', import.meta.url), 'utf8');

for (const source of [sandbox, production, homepage]) {
  assert.doesNotMatch(source, /productFavoriteButton|favoritesOnlyToggle|favoritesFilterButton|toggleCatalogFavorite|toggleFavoriteFilter|catalogFavoritesOnly|favoriteProductIds|SIREVYA_CATALOG_FAVORITES_KEY|sirevya_catalog_favorites_v1|homepage-favorite-button/i);
}
assert.doesNotMatch(sandbox, /localStorage\.clear\s*\(/, 'No se limpia el almacenamiento general.');
assert.doesNotMatch(sandbox, /localStorage\.removeItem\([^)]*sirevya_catalog_favorites_v1/, 'No se borran datos antiguos del cliente sin necesidad.');
assert.match(sandbox, /function render\(\)/, 'El catálogo comercial sigue teniendo su renderer.');
assert.match(sandbox, /renderVariantOptions\(p\)/, 'La selección de variantes sigue activa.');
assert.match(homepage, /const SECTION_KEYS = new Set\(\['best_sellers', 'promotions', 'special_offers'\]\)/, 'La portada solo muestra secciones comerciales activas.');

console.log('PASS storefront_sandbox_favorites_runtime_regression: feature de favoritos eliminada de Sandbox y Production; catálogo y variantes siguen activos.');
