import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const editor = readFileSync(new URL('../admin/_assets/_storefront-homepage-admin.js', import.meta.url), 'utf8');
const renderer = readFileSync(new URL('../storefront-homepage.js', import.meta.url), 'utf8');
const storefrontCss = readFileSync(new URL('../storefront-homepage.css', import.meta.url), 'utf8');
const editorCss = readFileSync(new URL('../admin/_assets/_storefront-homepage-admin.css', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../supabase/migrations/20261210190000_homepage_discounts_block.sql', import.meta.url), 'utf8');

assert.match(editor, /SECTION_KEYS = \['best_sellers', 'promotions', 'discounts', 'special_offers'\]/,
  'The homepage editor must expose Discounts as a first-class commercial block.');
assert.match(editor, /discounts: 'Descuentos'/,
  'The administrator must see the Spanish Discounts label.');
assert.match(editor, /function comparePricesControl\(row, index\)/,
  'The administrator must have a per-product previous-price control.');
assert.match(editor, /Precio anterior \(tachado\) por producto/);
assert.match(editor, /precio vigente: \$\{moneyForEditor\(currentPrice\)\}/,
  'The editor must show the real current catalog price beside the editable comparison price.');
assert.match(editor, /compare_prices:\$\{productId\}/,
  'Each comparison price must be attached to its product id.');
assert.match(editor, /previousPrice|originalPrice/);
assert.match(editor, /originalPrice <= currentPrice/,
  'The administrator must reject a previous price that is not above the current product price.');
assert.match(editor, /compare_prices: comparePrices/,
  'The saved homepage payload must persist each configured comparison price.');
assert.doesNotMatch(editor, /SECTION_KEYS = \[[^\]]*'favorites'/,
  'The homepage editor must not expose a Favorites section.');

assert.match(renderer, /SECTION_KEYS = new Set\(\['best_sellers', 'promotions', 'discounts', 'special_offers'\]\)/);
assert.match(renderer, /section\.key === 'discounts'/);
assert.match(renderer, /previousPrice <= currentPrice\) continue/,
  'Discount products without a valid previous price must not render.');
assert.match(renderer, /<del class="commercialOldPrice">/,
  'The Discounts block must render the previous price with strike-through styling.');
assert.match(renderer, /<strong class="commercialPromoPrice">/,
  'The Discounts block must emphasize the actual current sale price.');
assert.match(renderer, /commercialDiscountPercent/,
  'The Discounts block must calculate and display the discount percentage.');

// Exercise the real formatter, not just its source shape.
const formatterStart = renderer.indexOf('  function editorialProductPriceMarkup(product, section) {');
const formatterEnd = renderer.indexOf('  function sectionCardMarkup(product, section) {', formatterStart);
assert.ok(formatterStart >= 0 && formatterEnd > formatterStart, 'The homepage discount price formatter must be extractable.');
const formatterSource = renderer.slice(formatterStart, formatterEnd);
const formatterContext = {
  html: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'),
  money: value => '
assert.match(storefrontCss, /#homepage-section-discounts \.commercialOldPrice/);
assert.match(storefrontCss, /#homepage-section-discounts \.commercialPromoPrice/);
assert.match(storefrontCss, /#homepage-section-discounts \.commercialDiscountPercent/);
assert.match(editorCss, /discount-prices-editor/,
  'The admin previous-price inputs must have a responsive layout.');

assert.match(migration, /'key', 'discounts'/,
  'The empty legacy Favorites slot must be repurposed as Discounts.');
assert.match(migration, /'title', 'Descuentos'/);
assert.match(migration, /'compare_prices', '\{\}'::jsonb| 'compare_prices', '\{\}'::jsonb/,
  'The new block must initialize its comparison-price map empty, not fabricate discounts.');
assert.match(migration, /CREATE OR REPLACE FUNCTION public\.admin_save_homepage_config\(p_config jsonb\)/);
assert.match(migration, /STOREFRONT_HOMEPAGE_DISCOUNT_COMPARE_PRICE_INVALID/);
assert.match(migration, /p\.sale_price < \(v_subitem\.value#>>'\{\}'\)::numeric/,
  'Database validation must require the crossed-out price to exceed the real catalog price.');
assert.match(migration, /public\.is_store_admin\(\)/,
  'Only the authorized store administrator may save the discount metadata.');
assert.doesNotMatch(migration, /UPDATE public\.(products|orders|web_orders)|online_payments_enabled|wompi|telegram/i,
  'The discount migration must not change product prices, inventory, orders, payment settings, Wompi or Telegram.');

console.log('PASS: editable Discounts block, validated previous prices, real catalog current prices, crossed-out price and payment/order isolation.');
 + Number(value).toLocaleString('en-US')
};
runInNewContext(formatterSource + '\\nglobalThis.formatPrice = editorialProductPriceMarkup;', formatterContext);
const discountedProduct = { id: '00000000-0000-4000-8000-000000000007', sale_price: 75000 };
const discountSection = { key: 'discounts', compare_prices: { [discountedProduct.id]: 100000 } };
assert.equal(
  formatterContext.formatPrice(discountedProduct, discountSection),
  '<del class="commercialOldPrice">$100,000</del><strong class="commercialPromoPrice">$75,000</strong><span class="commercialDiscountPercent">25% DTO.</span>',
  'The real homepage formatter must display the old price, current price and calculated discount.'
);
assert.equal(
  formatterContext.formatPrice({ ...discountedProduct, sale_price: 100000 }, discountSection),
  '',
  'An equal previous/current price must never be presented as a discount.'
);
assert.equal(
  formatterContext.formatPrice({ ...discountedProduct, sale_price: 110000 }, discountSection),
  '',
  'A previous price below the current catalog price must never be presented as a discount.'
);
assert.match(storefrontCss, /#homepage-section-discounts \.commercialOldPrice/);
assert.match(storefrontCss, /#homepage-section-discounts \.commercialPromoPrice/);
assert.match(storefrontCss, /#homepage-section-discounts \.commercialDiscountPercent/);
assert.match(editorCss, /discount-prices-editor/,
  'The admin previous-price inputs must have a responsive layout.');

assert.match(migration, /'key', 'discounts'/,
  'The empty legacy Favorites slot must be repurposed as Discounts.');
assert.match(migration, /'title', 'Descuentos'/);
assert.match(migration, /'compare_prices', '\{\}'::jsonb| 'compare_prices', '\{\}'::jsonb/,
  'The new block must initialize its comparison-price map empty, not fabricate discounts.');
assert.match(migration, /CREATE OR REPLACE FUNCTION public\.admin_save_homepage_config\(p_config jsonb\)/);
assert.match(migration, /STOREFRONT_HOMEPAGE_DISCOUNT_COMPARE_PRICE_INVALID/);
assert.match(migration, /p\.sale_price < \(v_subitem\.value#>>'\{\}'\)::numeric/,
  'Database validation must require the crossed-out price to exceed the real catalog price.');
assert.match(migration, /public\.is_store_admin\(\)/,
  'Only the authorized store administrator may save the discount metadata.');
assert.doesNotMatch(migration, /UPDATE public\.(products|orders|web_orders)|online_payments_enabled|wompi|telegram/i,
  'The discount migration must not change product prices, inventory, orders, payment settings, Wompi or Telegram.');

console.log('PASS: editable Discounts block, validated previous prices, real catalog current prices, crossed-out price and payment/order isolation.');
