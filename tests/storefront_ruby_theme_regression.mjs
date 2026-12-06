import assert from 'node:assert/strict';
import fs from 'node:fs';

const htmlPath = new URL('../sandbox/index.html', import.meta.url);
const cssPath = new URL('../sandbox/storefront-ruby.css', import.meta.url);
const html = fs.readFileSync(htmlPath, 'utf8');
const css = fs.readFileSync(cssPath, 'utf8');

assert.match(
  html,
  /<link[^>]+href=["']\/sandbox\/storefront-ruby\.css["'][^>]*>/i,
  'the Sandbox page must link the Ruby stylesheet'
);
assert.ok(fs.existsSync(cssPath), 'the linked Ruby stylesheet must exist in the repository');

for (const [token, value] of [
  ['--sirevya-ruby', '#7b1730'],
  ['--sirevya-ruby-deep', '#5b1024'],
  ['--sirevya-surface', '#ffffff'],
  ['--sirevya-soft', '#fbf5f6']
]) {
  assert.match(css, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ':\\s*' + value, 'i'),
    token + ' must retain the approved boutique palette');
}

const rules = [...css.matchAll(/([^{}]+)\\{([^{}]*)\\}/g)]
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
  rule.selector.includes('.orderSuccessBox button')
);
assert.ok(primaryRule, 'all primary purchase/conversion actions must share one rule');
assert.match(primaryRule.body, /background:\\s*var\\(--sirevya-ruby\\)\\s*!important/i);
assert.match(primaryRule.body, /color:\\s*#ffffff\\s*!important/i);
assert.match(primaryRule.body, /background-image:\\s*none\\s*!important/i);

assert.match(css, /\.categoryButtons \.categoryBtn[\\s\\S]*?background:\\s*#ffffff\\s*!important/i,
  'top navigation categories stay white');
assert.match(css, /\.categoryButtons \.categoryBtn\.active::after[\\s\\S]*?background:\\s*var\\(--sirevya-ruby\\)\\s*!important/i,
  'active top navigation category uses a ruby underline');
assert.match(css, /\.waHelpFloat[\\s\\S]*?background:\\s*transparent\\s*!important/i,
  'WhatsApp wrapper remains transparent');
assert.match(css, /\.waHelpIcon[\\s\\S]*?color:\\s*#25d366\\s*!important/i,
  'WhatsApp icon retains its recognizable green');
assert.match(css, /prefers-reduced-motion:\\s*reduce/i,
  'the stylesheet respects reduced-motion preferences');

console.log('PASS: Ruby stylesheet is linked, present, and enforces a consistent primary action palette.');
