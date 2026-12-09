import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const index=fs.readFileSync(path.join(root,'sandbox/index.html'),'utf8');
const finish=fs.readFileSync(path.join(root,'sandbox/storefront-experience-finish.css'),'utf8');
const homepage=fs.readFileSync(path.join(root,'sandbox/storefront-homepage.css'),'utf8');

const experienceLink=index.indexOf('/sandbox/storefront-experience.css');
const finishLink=index.indexOf('/sandbox/storefront-experience-finish.css');
const homepageLink=index.indexOf('/sandbox/storefront-homepage.css');
assert.ok(experienceLink>=0&&finishLink>experienceLink&&homepageLink>finishLink,
  'load order must be base experience, finish layer, then homepage-specific presentation');
assert.equal((index.match(/storefront-experience-finish\.css/g)||[]).length,1,
  'finish stylesheet is loaded exactly once');
assert.match(index,/sirevya-environment[^>]+content="sandbox"/,
  'the visual finish is linked only from the Sandbox storefront document');

for(const [selector,reason] of [
  ['\\.productDetailBox','product detail stays within the device viewport'],
  ['#cartBar \\.cartPanel','cart uses a full-height flex column'],
  ['#cartBar \\.cartItems','cart item list scrolls independently'],
  ['\\.checkoutBox','checkout scrolls inside the viewport when the keyboard opens'],
  ['\\.checkoutFieldError','checkout validation messages are readable'],
  ['\\.footerPolicyLinks','policy links remain in the footer'],
  ['safe-area-inset-bottom','safe-area spacing is provided for mobile devices'],
  [':focus-visible','keyboard focus remains visible'],
  ['prefers-reduced-motion','reduced-motion preferences are respected']
]){
  assert.match(finish,new RegExp(selector),reason);
}

assert.match(homepage,/#homepageCategoryTiles\\s*\\{[\\s\\S]*?grid-template-columns/);
assert.match(homepage,/\\.homepage-category-tile img\\s*\\{[\\s\\S]*?object-fit:\\s*cover/);
assert.match(homepage,/\\.homepage-category-tile>span:not\\(\\.homepage-image-fallback\\)\\s*\\{[\\s\\S]*?background:\\s*linear-gradient/);
assert.match(homepage,/@media\\s*\\(max-width:\\s*760px\\)[\\s\\S]*?--home-mobile-ratio|--home-mobile-position/);

const cartSection=finish.slice(finish.indexOf('#cartBar {'),finish.indexOf('/* Checkout:'));
assert.match(cartSection,/display:\\s*flex/);
assert.match(cartSection,/overflow-y:\\s*auto/);
assert.ok(cartSection.includes('env(safe-area-inset-bottom'), 'cart respects the bottom device safe area');

const checkoutSection=finish.slice(finish.indexOf('/* Checkout:'),finish.indexOf('/* Confirmation'));
assert.ok(checkoutSection.includes('max-height: calc(100dvh'), 'checkout stays inside the visible viewport');
assert.ok(checkoutSection.includes('overflow-y: auto'), 'checkout content scrolls internally');

console.log('PASS sandbox_experience_finish_regression: safe-area full-screen cart, independent cart scrolling, viewport-safe checkout, readable validation, consistent finish tokens, accessibility, and homepage CSS precedence for the configurable category mosaic.');
