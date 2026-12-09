import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync('sandbox/index.html', 'utf8');
const productionHtml = readFileSync('index.html', 'utf8');
const homepage = readFileSync('sandbox/storefront-homepage.js', 'utf8');
const adminEditor = readFileSync('storefront-homepage-admin.js', 'utf8');
const experienceCss = readFileSync('sandbox/storefront-experience-finish.css', 'utf8');

assert.doesNotMatch(productionHtml, /favoritesOnlyToggle|favoritesFilterButton|productFavoriteButton|data-favorite-id|toggleCatalogFavorite|toggleFavoriteFilter|catalogFavoritesOnly|favoriteProductIds|SIREVYA_CATALOG_FAVORITES_KEY|sirevya_catalog_favorites_v1/,
  'Production does not expose or store the Sandbox personal favorites feature');
assert.match(html, /class="productFavoriteButton"[^>]*data-favorite-id=[\s\S]*?toggleCatalogFavorite\(event,this\)/,
  'the Sandbox catalog connects its heart to the personal favorites handler');
assert.match(html, /id="favoritesOnlyToggle"[^>]*onclick="toggleFavoriteFilter\(\)"/,
  'the Sandbox catalog retains its favorites-only filter');
assert.match(homepage, /class="homepage-favorite-button"[^>]*data-favorite-id=[\s\S]*?toggleCatalogFavorite\(event,this\)/,
  'Sandbox editorial product cards connect a shopper heart without changing editorial selection');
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

console.log('PASS storefront_favorites_filter_visibility_regression: Sandbox personal favorites and administrator-configured editorial Favorites remain separate; Production has no personal-favorites controls.');
