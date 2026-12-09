import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync('sandbox/index.html', 'utf8');
const productionHtml = readFileSync('index.html', 'utf8');
const homepage = readFileSync('sandbox/storefront-homepage.js', 'utf8');
const adminEditor = readFileSync('storefront-homepage-admin.js', 'utf8');
const experienceCss = readFileSync('sandbox/storefront-experience-finish.css', 'utf8');
const customerFavorites = readFileSync('sirevya-customer-favorites.js', 'utf8');
const customerFavoritesCss = readFileSync('sirevya-customer-favorites.css', 'utf8');
const officialHomepage = readFileSync('sirevya-official-homepage.js', 'utf8');

for (const [name, storefront] of [['Production storefront', productionHtml], ['Sandbox storefront', html]]) {
  assert.doesNotMatch(storefront, /favoritesOnlyToggle|favoritesFilterButton|productFavoriteButton|data-favorite-id|toggleCatalogFavorite|toggleFavoriteFilter|catalogFavoritesOnly|favoriteProductIds|SIREVYA_CATALOG_FAVORITES_KEY|sirevya_catalog_favorites_v1/,
    `${name} no longer exposes or stores customer personal favorites`);
}
assert.doesNotMatch(homepage, /data-favorite-id|homepage-favorite-button|toggleCatalogFavorite|isCatalogFavorite/,
  'dynamic editorial product cards do not duplicate personal favorite actions');
assert.match(officialHomepage, /sirevya-customer-favorites\.js/,
  'the official live storefront loads the independent personal favorites controller');
assert.match(officialHomepage, /sirevya-customer-favorites\.css/,
  'the official live storefront loads the matching heart-control styles');
const sandboxHomepage = readFileSync('sandbox/storefront-homepage.js', 'utf8');
assert.match(sandboxHomepage, /sirevya-customer-favorites\.js/,
  'the real Sandbox storefront loads the same customer favorites controller');
assert.match(sandboxHomepage, /buildTarget !== 'preview-offline'/,
  'the offline visual DEMO remains isolated from persistent customer favorites');
assert.match(customerFavorites, /sirevya_catalog_favorites_v1/,
  'personal favorites persist locally using a versioned key');
assert.match(customerFavorites, /toggleFavorite\(String\(card\.dataset\.productId \|\| ''\)\)/,
  'the product heart toggles the selected product');
assert.match(customerFavorites, /filter\.hidden = state\.ids\.size === 0/,
  'the favorites filter remains hidden until the customer saves a favorite');
assert.match(customerFavorites, /state\.filtering = state\.ids\.size > 0/,
  'the first saved favorite opens the favorites view; removing the last returns to all products');
assert.match(customerFavorites, /new MutationObserver/,
  'favorites controls are restored after dynamic catalog renders');
assert.match(customerFavoritesCss, /\.sirevya-customer-favorite/);
assert.match(customerFavoritesCss, /prefers-reduced-motion/);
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

console.log('PASS storefront_favorites_filter_visibility_regression: customer heart controls and on-demand favorites filter are loaded independently; editorial Favorites remains opt-in.');
