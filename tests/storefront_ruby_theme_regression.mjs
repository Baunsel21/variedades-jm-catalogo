import assert from 'node:assert/strict';
import fs from 'node:fs';

const htmlPath = new URL('../sandbox/index.html', import.meta.url);
const cssPath = new URL('../sandbox/storefront-ruby.css', import.meta.url);
const html = fs.readFileSync(htmlPath, 'utf8');
const css = fs.readFileSync(cssPath, 'utf8');
const visualPolishPath = new URL('../sandbox/storefront-visual-polish.css', import.meta.url);
const visualPolish = fs.readFileSync(visualPolishPath, 'utf8');

assert.match(
  html,
  /<link[^>]+href=["']\/sandbox\/storefront-ruby\.css["'][^>]*>/i,
  'the Sandbox page must link the Ruby stylesheet'
);
assert.ok(fs.existsSync(cssPath), 'the linked Ruby stylesheet must exist in the repository');

const visualPolishIndex = html.indexOf('href="/sandbox/storefront-visual-polish.css"');
const rubyStylesheetIndex = html.indexOf('href="/sandbox/storefront-ruby.css"');
assert.ok(visualPolishIndex >= 0 && rubyStylesheetIndex > visualPolishIndex,
  'the Ruby theme must load after legacy visual styles so it can resolve older color rules');
const lastInlineStyleClose = html.lastIndexOf('</style>', rubyStylesheetIndex);
assert.ok(lastInlineStyleClose >= 0 && rubyStylesheetIndex > lastInlineStyleClose,
  'the Ruby theme must load after every inline legacy stylesheet so its button palette wins the cascade');
assert.ok(html.includes("!['gold','solid','outline'].includes(button?.appearance)"),
  'legacy floating-promotion button appearances remain supported and are styled by the common Ruby override');
let braceDepth = 0;
for (const char of css) {
  if (char === '{') braceDepth += 1;
  else if (char === '}') braceDepth -= 1;
  assert.ok(braceDepth >= 0, 'Ruby stylesheet must not close a block before it opens');
}
assert.equal(braceDepth, 0, 'Ruby stylesheet must have balanced CSS blocks');

/* Guard every local CSS/JS file referenced by the page, not only the Ruby theme. */
const localAssets = [...html.matchAll(/<(?:link|script)\b[^>]*>/gi)]
  .map(match => match[0])
  .map(tag => {
    const isScript = /^<script\b/i.test(tag);
    const rel = (tag.match(/\brel=["']([^"']+)["']/i) || [])[1] || '';
    const attr = isScript ? 'src' : (rel.toLowerCase().split(/\s+/).includes('stylesheet') ? 'href' : '');
    const resourceMatch = attr ? tag.match(/\b(?:src|href)=["']([^"']+)["']/i) : null;
    return resourceMatch ? resourceMatch[1] : '';
  })
  .filter(url => url && !/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(url) && !/^data:/i.test(url))
  .map(url => decodeURIComponent(url.split(/[?#]/)[0]).replace(/^\/+/, ''));

for (const asset of localAssets) {
  assert.ok(fs.existsSync(new URL('../' + asset, import.meta.url)), 'missing local page asset: ' + asset);
}

for (const [token, value] of [
  ['--sirevya-ruby', '#7b1730'],
  ['--sirevya-ruby-deep', '#5b1024'],
  ['--sirevya-ink', '#2b2830'],
  ['--sirevya-surface', '#ffffff'],
  ['--sirevya-soft', '#fbf5f6'],
  ['--red', 'var(--sirevya-ruby)'],
  ['--gold', 'var(--sirevya-ruby)'],
  ['--text', 'var(--sirevya-ink)'],
  ['--bg', '#ffffff'],
  ['--surface', '#ffffff'],
  ['--surface2', 'var(--sirevya-soft)'],
  ['--muted', 'var(--sirevya-muted)'],
  ['--border', 'var(--sirevya-line)']
]) {
  assert.ok(css.includes(token + ': ' + value + ';'), token + ' must retain the approved boutique palette');
}

for (const selector of [
  'body',
  '.brand',
  '.categoryTitle',
  '.productsHeading h2',
  '#grid .card .name',
  '.detailHeaderWordmark strong'
]) {
  assert.ok(css.includes(selector), 'neutral charcoal typography must cover: ' + selector);
}
assert.ok(css.includes('color: var(--sirevya-ink) !important;'),
  'general text and product names must use neutral charcoal instead of warm brown');

for (const obsoleteWarmTone of [
  '#786e67', '#302720', '#554944', '#554b46', '#342c29', '#342c27',
  '#594c48', '#6f625c', '#5b504b', '#8a8581', '#f7eeee', '#fffdf9',
  '#fffdfb', '#f0e7e4', '#e9ded9', '#e5d9d4', '#e4d9d4', '#ebe1dc',
  '#ead9dd', '#e6d9d5', '#eadfda', '#efe4df'
]) {
  assert.equal(visualPolish.toLowerCase().includes(obsoleteWarmTone), false,
    'legacy visual polish must not reintroduce the rejected brown/beige tone: ' + obsoleteWarmTone);
}
assert.ok(visualPolish.includes('--sirevya-muted: #716c73;'),
  'complementary legacy polish must use the approved neutral secondary text tone');
assert.ok(visualPolish.includes('--sirevya-ink: #2b2830;'),
  'complementary legacy polish must use neutral charcoal ink');


/* Contact and privacy dialogs retain the clean white/charcoal visual contract. */
for (const selector of ['.contactBox', '.privacyBox', '.privacyHead', '.contactTitle', '.privacyTitle']) {
  assert.ok(css.includes(selector), 'clean modal theme must cover: ' + selector);
}
assert.ok(css.includes('background: #ffffff !important;'));
assert.ok(css.includes('color: var(--sirevya-ink) !important;'));
assert.ok(css.includes('border-color: var(--sirevya-line) !important;'));

/* Legacy mobile/detail/checkout text and form surfaces remain neutral, not warm brown. */
for (const selector of [
  '.mainNav a',
  '.brandName',
  '#productDetailModal .detailName',
  '#productDetailModal .detailRelatedName',
  '#productDetailModal .detailSectionHeading h3',
  '#productDetailModal .detailAccordion summary',
  '.detailShippingHeadline b',
  '.checkoutBox',
  '.checkoutTitle',
  '.checkoutTotal',
  '.paymentOption',
  '.toast',
  '.detailComboCopy p',
  '.checkoutGrid input',
  '.checkoutCouponRow input'
]) {
  assert.ok(css.includes(selector), 'neutral storefront surface must cover: ' + selector);
}
assert.ok(css.includes('background: #ffffff !important;'));
assert.ok(css.includes('border-color: var(--sirevya-line) !important;'));
assert.ok(css.includes('color: var(--sirevya-muted) !important;'));

const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map(match => ({ selector: match[1].trim(), body: match[2] }));
const primaryRule = rules.find(rule =>
  rule.selector.includes('.homepage-cta') &&
  rule.selector.includes('#checkoutModal .checkoutConfirm') &&
  rule.selector.includes('#cartBar .cartActions .cartSend') &&
  rule.selector.includes('#productDetailModal .detailPurchaseActions .detailAdd') &&
  rule.selector.includes('#productDetailModal .detailPurchaseActions .detailBuyNow') &&
  rule.selector.includes('.detailComboButton') &&
  rule.selector.includes('.storefrontComboCatalogAction') &&
  rule.selector.includes('.sirevyaPromoCta') &&
  rule.selector.includes('.checkoutCouponRow button:not([data-coupon-action="remove"])') &&
  rule.selector.includes('.orderSuccessBox button') &&
  rule.selector.includes('.floatingPromoAction')
);
assert.ok(primaryRule, 'all primary purchase/conversion actions must share one rule');
assert.ok(primaryRule.body.includes('background: var(--sirevya-ruby) !important;'));
assert.ok(primaryRule.body.includes('color: #ffffff !important;'));
assert.ok(primaryRule.body.includes('background-image: none !important;'));
const secondaryRule = rules.find(rule => rule.selector.includes('.floatingPromoClose') && !rule.selector.includes(':focus-visible'));
assert.ok(secondaryRule, 'floating promotion close control must remain a secondary control');
assert.ok(secondaryRule.body.includes('background: #ffffff !important;'));
assert.ok(secondaryRule.body.includes('color: var(--sirevya-ruby) !important;'));
for (const selector of [
  '#cartBar .cartClose',
  '#headerSearchBtn',
  '.cartTop',
  '.detailHeaderBack',
  '.detailHeaderMenu',
  '.detailHeaderCart',
  '#mobileMenu .mobileMenuHead > button',
  '.detailClose',
  '.galleryClose',
  '.contactClose',
  '.privacyClose',
  '#checkoutModal .checkoutCouponTrigger',
  '#productDetailModal .detailShare',
  '#productDetailModal .detailPersonalizedLink'
]) {
  assert.ok(secondaryRule.selector.includes(selector), 'secondary control must keep the white/ruby treatment: ' + selector);
}
const closeFocusRule = rules.find(rule => rule.selector.includes('.floatingPromoClose:focus-visible'));
assert.ok(closeFocusRule, 'floating promotion close control must retain a visible keyboard focus state');
assert.ok(closeFocusRule.body.includes('outline: 3px solid #c77b91 !important;'));

assert.ok(css.includes('.categoryButtons .categoryBtn.active::after,'));
assert.ok(css.includes('.categoryTitle::before,'));
assert.ok(css.includes('.productsHeading .star,'));
assert.ok(css.includes('.detailComboImage,'));
assert.ok(css.includes('.detailComboCopy strong'));
assert.ok(css.includes('.categoryButtons .categoryBtn:focus-visible'));
assert.ok(css.includes('outline: 2px solid #c77b91 !important;'),
  'category keyboard focus must use the ruby accessibility ring rather than the legacy gold outline');
assert.ok(css.includes('background: #ffffff !important;'));
assert.ok(css.includes('background: var(--sirevya-ruby) !important;'));
assert.ok(css.includes('.waHelpFloat {'));
assert.ok(css.includes('background: transparent !important;'));
assert.ok(css.includes('.waHelpIcon {'));
assert.ok(css.includes('color: #25d366 !important;'));
assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));

/* Product cards remain clean, with the public price and no personal-favorites control or cart CTA. */
const cardTemplateStart = html.indexOf('return `<article class="card ');
const cardTemplateEnd = html.indexOf("}).join(''):catalogEmptyStateMarkup();", cardTemplateStart);
assert.ok(cardTemplateStart >= 0 && cardTemplateEnd > cardTemplateStart, 'catalog card template must be present');
const cardTemplate = html.slice(cardTemplateStart, cardTemplateEnd);
assert.doesNotMatch(cardTemplate, /productFavoriteButton|data-favorite-id|toggleCatalogFavorite/, 'catalog product cards have no personal-favorites button or action');
assert.equal((cardTemplate.match(/<button\b/gi) || []).length, 0, 'catalog product cards remain free of per-card action buttons');
assert.ok(cardTemplate.includes('class="price"'), 'catalog product card retains its price');
assert.ok(cardTemplate.includes('catalogProductReferenceMarkup(p)'), 'internal reference source is known and tested');
assert.ok(!/class="[^"]*(?:cart|buy|addToCart)[^"]*"/i.test(cardTemplate), 'catalog cards must not add a cart/purchase action button');
assert.ok(css.includes('#grid .card .productReference {\n  display: none !important;\n}'),
  'internal product references stay hidden on catalog cards only');

/* Keep the mobile drawer limited to navigation and expose filters from the catalog itself. */
assert.ok(html.includes('id="mobileMenuCategories"'), 'the category list remains present in the Sandbox drawer');
const mobileCategoryRenderer = html.slice(html.indexOf('box.innerHTML=cats.map'), html.indexOf('box.onclick=event=>', html.indexOf('box.innerHTML=cats.map')));
assert.match(mobileCategoryRenderer, /data-mobile-category="\$\{esc\(c\)\}"/,
  'mobile drawer categories must keep safely escaped category values');
assert.doesNotMatch(mobileCategoryRenderer, /[✦★☆⭐]/,
  'mobile drawer category names must not have decorative stars or icons');
assert.match(css, /#mobileMenu \.mobileMenuCategories button\s*\{[^}]*font-size: 16px !important;[^}]*font-weight: 600 !important;/,
  'mobile category labels must remain comfortably readable with a consistent font size');
assert.ok(html.includes('class="iconBtn cartTop"'), 'the cart remains available from the main header after removing its drawer entry');
assert.ok(!html.includes('class="mobileMenuCart"'), 'the mobile drawer must not reintroduce a cart shortcut; the header cart remains available');
assert.ok(html.includes('<button id="catalogFilterToggle" class="catalogFilterToggle" type="button" aria-expanded="false" aria-controls="filterPanel"'), 'a visible catalog-level filter button replaces the drawer filter section');
assert.ok(html.includes('<div id="filterPanel" class="filterPanel" hidden>'), 'the full filter panel starts collapsed outside mobile navigation');
const mobileMenuStart = html.indexOf('<div id="mobileMenu"');
const mainStart = html.indexOf('<main id="inicio"', mobileMenuStart);
assert.ok(mobileMenuStart >= 0 && mainStart > mobileMenuStart, 'mobile menu and catalog have clear DOM boundaries');
const mobileMenuMarkup = html.slice(mobileMenuStart, mainStart);
assert.ok(!mobileMenuMarkup.includes('id="filterPanel"'), 'filter controls do not occupy the mobile navigation drawer');
assert.ok(!mobileMenuMarkup.includes('id="filterCategory"'), 'category filter select is not hidden in the drawer');
for (const selector of [
  '#mobileMenu .mobileMenuPanel > a',
  '#mobileMenu .mobileMenuPanel > .mobileMenuCart',
  '#mobileMenu .mobileMenuPanel > .mobileMenuCart + .mobileMenuLabel'
]) {
  assert.ok(css.includes(selector), 'mobile drawer cleanup rule is required: ' + selector);
}
assert.ok(html.includes('.catalogFilterToggle:focus-visible') || css.includes('.catalogFilterToggle:focus-visible'), 'the catalog-level filter control has a visible keyboard focus state');
assert.ok(!css.includes('#mobileMenu .mobileMenuPanel > .mobileMenuFilterSection'), 'the old drawer filter section is not hidden as a substitute for a real catalog control');
assert.ok(!css.includes('#mobileMenu .mobileMenuPanel > #filterPanel'), 'the filter panel is no longer styled as a drawer child');
assert.ok(css.includes('display: none !important;'), 'only excluded navigation/cart entries are hidden without changing handlers');

console.log('PASS: local page assets and Ruby action palette are protected.');

/* The page shell must be white as well as its individual cards. */
for (const selector of [
  'html,',
  'body',
  '.top {',
  '.benefits {',
  '.categoryPanel {',
  '.categoryTitle::before',
  '.categoryButtons .categoryBtn',
  '.toolbar .search',
  '#mobileMenu .mobileMenuPanel'
]) {
  assert.ok(css.includes(selector), 'white Ruby boutique shell must cover: ' + selector);
}
assert.match(css, /background: #ffffff !important;/,
  'the legacy dark body/header surfaces must be explicitly neutralized');
assert.match(css, /categoryTitle::before\s*\{\s*content: none !important;/,
  'the old category crown/star decoration must be removed');
assert.match(css, /\.top\s*\{[^}]*background: rgba\(255, 255, 255, \.97\) !important;/,
  'the legacy dark header must become a white boutique header');
