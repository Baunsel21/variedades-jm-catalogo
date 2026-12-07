import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync('sandbox/index.html', 'utf8');
const rubyCss = readFileSync('sandbox/storefront-ruby.css', 'utf8');
const cardRender = html.slice(html.indexOf("return `<article class=\"card"), html.indexOf(" }).join(''):'<div class=\"empty\""));
assert.ok(cardRender, 'catalog product card renderer must be present');
assert.match(cardRender, /catalogProductReferenceMarkup\(p\)/,
  'the internal reference source remains in legacy markup and must be hidden only in the public catalog presentation');
assert.match(cardRender, /class=\"name\"/,
  'the product name must remain visible');
assert.match(cardRender, /class=\"productFavoriteButton\"/,
  'the favorite heart must remain available on each product card');
assert.match(cardRender, /class=\"price\"/,
  'the public price must remain visible');
assert.match(cardRender, /productPublicPriceMarkup\(p\)/,
  'promotional and regular public price formatting must remain intact');
assert.match(rubyCss, /#grid\s+\.card\s+\.productReference\s*\{\s*display:\s*none\s*!important;\s*\}/,
  'internal SKU references must be hidden in the visible product card');
assert.match(rubyCss, /\.productFavoriteButton\[aria-pressed=\"true\"\]/,
  'saved favorites must retain their selected visual state');
assert.doesNotMatch(cardRender, /data-add-to-cart|class=\"[^\"]*(?:addCart|cartAction)[^\"]*\"|onclick=\"addToCart/,
  'product cards must not expose an individual add-to-cart action');
assert.match(html, /function renderVariantOptions\(p\)[\s\S]*?return '';/,
  'variant selection must remain inside the product detail rather than adding clutter to the card');

console.log('PASS storefront_catalog_card_minimal_content_regression: card keeps name, public price and favorite heart; hides SKU and has no per-card cart/variant controls.');
