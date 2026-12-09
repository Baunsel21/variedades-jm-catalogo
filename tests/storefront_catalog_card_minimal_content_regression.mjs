import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync('sandbox/index.html', 'utf8');
const rubyCss = readFileSync('sandbox/storefront-ruby.css', 'utf8');
const cardRenderStart = html.indexOf("return `<article class=\"card");
const cardRenderEnd = html.indexOf("}).join(''):catalogEmptyStateMarkup();", cardRenderStart);
assert.ok(cardRenderStart >= 0 && cardRenderEnd > cardRenderStart, 'catalog product card renderer must be present');
const cardRender = html.slice(cardRenderStart, cardRenderEnd);
assert.doesNotMatch(cardRender, /catalogProductReferenceMarkup\(p\)|class=\\"productReference\\"/,
  'the internal product reference is not rendered in the customer-facing card at all');
assert.match(cardRender, /class=\"name\"/,
  'the product name must remain visible');
assert.doesNotMatch(cardRender, /productFavoriteButton|data-favorite-id|toggleCatalogFavorite/,
  'product cards must not expose personal favorite controls or actions');
assert.match(cardRender, /class=\"price\"/,
  'the public price must remain visible');
assert.match(cardRender, /productPublicPriceMarkup\(p\)/,
  'promotional and regular public price formatting must remain intact');
assert.match(rubyCss, /#grid\s+\.card\s+\.productReference\s*\{\s*display:\s*none\s*!important;\s*\}/,
  'internal SKU references must be hidden in the visible product card');
assert.doesNotMatch(rubyCss, /\.productFavoriteButton/,
  'the public card stylesheet has no stale personal-favorites control styling');
assert.doesNotMatch(cardRender, /data-add-to-cart|class=\"[^\"]*(?:addCart|cartAction)[^\"]*\"|onclick=\"addToCart/,
  'product cards must not expose an individual add-to-cart action');
assert.match(html, /function renderVariantOptions\(p\)[\s\S]*?return '';/,
  'variant selection must remain inside the product detail rather than adding clutter to the card');

console.log('PASS storefront_catalog_card_minimal_content_regression: card keeps name and public price; does not render SKU or personal-favorites, per-card cart or variant controls.');
