import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync('sandbox/index.html', 'utf8');
const productionHtml = readFileSync('index.html', 'utf8');
const homepage = readFileSync('sandbox/storefront-homepage.js', 'utf8');
const adminEditor = readFileSync('storefront-homepage-admin.js', 'utf8');
const experienceCss = readFileSync('sandbox/storefront-experience-finish.css', 'utf8');

for (const [name, storefront] of [['Production storefront', productionHtml], ['Sandbox storefront', html]]) {
  assert.doesNotMatch(storefront, /favoritesOnlyToggle|favoritesFilterButton|productFavoriteButton|data-favorite-id|toggleCatalogFavorite|toggleFavoriteFilter|catalogFavoritesOnly|favoriteProductIds|SIREVYA_CATALOG_FAVORITES_KEY|sirevya_catalog_favorites_v1/,
    `${name} no longer exposes or stores customer personal favorites`);
}
assert.doesNotMatch(homepage, /data-favorite-id|homepage-favorite-button|toggleCatalogFavorite|isCatalogFavorite/,
  'dynamic editorial product cards no longer expose personal favorite actions');
assert.match(homepage, /const SECTION_KEYS = new Set\(\['best_sellers', 'promotions', 'favorites', 'special_offers'\]\)/,
  'the administrator-configurable editorial Favorites key remains supported');
assert.match(homepage, /section\.active === true && SECTION_KEYS\.has\(section\.key\)/,
  'the editorial Favorites section remains opt-in');
assert.match(homepage, /for \(const id of section\.product_ids\)/,
  'editorial membership still comes only from administrator-selected products');
assert.match(adminEditor, /const SECTION_KEYS = Object\.freeze\(\['best_sellers', 'promotions', 'favorites', 'special_offers'\]\)/,
  'the private editor retains the Favorites section configuration');
assert.doesNotMatch(experienceCss, /#homepage-section-favorites[^{}]*\{[^}]*display:\s*none/i,
  'the customer-side presentation does not hide an explicitly configured editorial Favorites section');
assert.match(html, /productPublicPriceMarkup\(p\)/,
  'clean catalog cards continue to use the real public price helper');
assert.match(html, /renderVariantOptions\(p\)/,
  'catalog cards retain their existing variant selection controls');

console.log('PASS storefront_favorites_filter_visibility_regression: personal favorite controls removed; administrator-configured editorial Favorites retained.');
