import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync('sandbox/index.html', 'utf8');
const rubyCss = readFileSync('sandbox/storefront-ruby.css', 'utf8');
const cardRenderStart = html.indexOf("return `<article class=\"card");
const cardRenderEnd = html.indexOf("}).join(''):catalogEmptyStateMarkup();", cardRenderStart);
const cardRender = html.slice(cardRenderStart, cardRenderEnd);
assert.ok(cardRender, 'catalog product card renderer must be present');
assert.match(cardRender, /catalogProductReferenceMarkup\(p\)/,
  'the internal reference source remains in legacy markup and must be hidden only in the public catalog presentation');
assert.match(cardRender, /class="name"/,
  'the product name must remain visible');
assert.match(cardRender, /class="productFavoriteButton"[^>]*data-favorite-id=[\s\S]*?toggleCatalogFavorite\(event,this\)/,
  'Sandbox product cards expose an actionable personal-favorites heart.');
assert.match(cardRender, /class="price"/,
  'the public price must remain visible');
assert.match(cardRender, /productPublicPriceMarkup\(p\)/,
  'promotional and regular public price formatting must remain intact');
assert.match(rubyCss, /#grid\s+\.card\s+\.productReference\s*\{\s*display:\s*none\s*!important;\s*\}/,
  'internal SKU references must be hidden in the visible product card');
assert.match(rubyCss, /\.productFavoriteButton[\s\S]*?color: var\(--sirevya-ruby\)/,
  'the Sandbox heart follows the approved Ruby theme.');
assert.doesNotMatch(cardRender, /data-add-to-cart|class=\"[^\"]*(?:addCart|cartAction)[^\"]*\"|onclick=\"addToCart/,
  'product cards must not expose an individual add-to-cart action');
assert.match(html, /function renderVariantOptions\(p\)[\s\S]*?return '';/,
  'variant selection must remain inside the product detail rather than adding clutter to the card');

console.log('PASS storefront_catalog_card_minimal_content_regression: card keeps name, public price and a heart; hides SKU and has no per-card cart or variant controls.');
