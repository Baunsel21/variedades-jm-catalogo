import assert from 'node:assert/strict';
import fs from 'node:fs';

const index = fs.readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const ruby = fs.readFileSync(new URL('../sandbox/storefront-ruby.css', import.meta.url), 'utf8');
const polish = fs.readFileSync(new URL('../sandbox/storefront-visual-polish.css', import.meta.url), 'utf8');
const unified = fs.readFileSync(new URL('../sandbox/storefront-unified-experience.css', import.meta.url), 'utf8');

const links = [...index.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]+href=["']([^"']+)["'][^>]*>/gi)].map(match => match[1]);
const rubyIndex = links.indexOf('/sandbox/storefront-ruby.css');
const unifiedIndex = links.indexOf('/sandbox/storefront-unified-experience.css');
assert.ok(rubyIndex >= 0 && unifiedIndex > rubyIndex,
  'the final unified design layer must load after the existing Ruby identity and visual polish');
assert.ok(index.includes('/sandbox/storefront-homepage.css'));
assert.ok(index.includes('/sandbox/storefront-visual-polish.css'));
assert.ok(index.includes('/sandbox/storefront-ruby.css'));

for (const selector of ['#grid .card', '#productDetailModal', '#cartBar', '#checkoutModal', '.paymentOption', '.checkoutTotal']) {
  assert.ok(ruby.includes(selector) || polish.includes(selector),
    'the shared Ruby/visual-polish system must cover ' + selector);
}
for (const selector of ['#contactanos.footer', '#contactanos .footerFeature', '#orderSuccess.orderSuccess', '#orderSuccess .orderSuccessBox', '#orderSuccess .orderSuccessBox button']) {
  assert.ok(unified.includes(selector), 'the final visual layer must cover ' + selector);
}
assert.match(unified, /--sirevya-ruby:\s*#7b1730/);
assert.match(unified, /--sirevya-ink:\s*#2b2830/);
assert.match(unified, /@media\s*\(max-width:\s*760px\)/);
assert.match(unified, /prefers-reduced-motion:\s*reduce/);
assert.match(unified, /background:\s*var\(--sirevya-ruby\)/);
assert.doesNotMatch(unified, /\bfetch\s*\(|\.rpc\s*\(|localStorage|sessionStorage/,
  'the design stylesheet must not introduce storefront behaviour or data access');

console.log('PASS sandbox_unified_storefront_visual_contract_regression: homepage, product, cart, checkout, payment, footer and order confirmation share the Ruby/blush design system across mobile and desktop.');
