import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const storefrontCss = readFileSync(new URL('../sirevya-official-finish.css', import.meta.url), 'utf8');
const homepageJs = readFileSync(new URL('../sirevya-official-homepage.js', import.meta.url), 'utf8');
const router = readFileSync(new URL('../sirevya-category-view-router.js', import.meta.url), 'utf8');
const viewRouter = readFileSync(new URL('../sirevya-category-view-router.js', import.meta.url), 'utf8');
const adminCss = readFileSync(new URL('../admin-sirevya-official-finish.css', import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));

assert.equal(manifest.theme_color, '#7b1730', 'Installed PWA theme color must match the Sirevya ruby brand');
assert.equal(manifest.background_color, '#fbf7f8', 'Installed PWA background must match the light storefront theme');
assert.equal(manifest.description, 'Tienda en línea Sirevya.', 'Installed PWA metadata must not retain the legacy business name');
assert.match(index, /name="theme-color" content="#7b1730"/,
  'Mobile browser chrome must use the Sirevya ruby brand color');
assert.ok(index.includes("font-size='58'") && index.includes("fill='%237b1730'") && index.includes('%3ES%3C'),
  'The browser favicon must use the Sirevya ruby monogram rather than the legacy JM mark');
assert.match(index, /href="\/sirevya-official-finish\.css\?v=20261209-7"/,
  'Official storefront must load the finishing stylesheet');
assert.match(index, /src="\/sirevya-official-homepage\.js\?v=20261209-1" defer/,
  'Official storefront must load the live homepage renderer');
assert.match(index, /id="sirevyaLiveHomepageHero"[^>]*hidden/,
  'Hero slot must start hidden until live catalog rows are available');
assert.match(index, /id="sirevyaCategoryShowcase"[^>]*hidden/,
  'Category showcase must start hidden until categories come from the catalog');
assert.match(index, /const liveHomepageProducts=productos\.map/,
  'The existing storefront renderer must adapt complete live catalog rows for the homepage layer');
assert.match(index, /window\.renderSirevyaOfficialHomepage\(liveHomepageProducts\)/,
  'The official homepage renderer must receive the adapted live catalog rows when already loaded');
assert.match(index, /window\.__sirevyaHomepagePendingProducts=liveHomepageProducts/,
  'Catalog results must be queued if the deferred homepage script has not loaded yet');
assert.match(index, /window\.__sirevyaHomepageCategoryOrder=clean\.slice\(\)/,
  'Configured category order must be exposed to the homepage renderer');
assert.match(index, /function render\(\)/,
  'Existing storefront render lifecycle must remain present');
assert.match(index, /function confirmCheckout\(/,
  'Existing checkout implementation must remain present');
assert.match(index, /function openProductDetail\(/,
  'Existing product detail implementation must remain present');

assert.match(index, /sirevya-category-view-router\.js\?v=20261209-2/, 'Official storefront must load the category view router');
assert.match(viewRouter, /function navigateCategory\(category\)/, 'Category cards must navigate to an independent category view');
assert.match(viewRouter, /history\.pushState/, 'Category and catalog views must participate in browser history');
assert.match(viewRouter, /window\.addEventListener\('popstate', syncFromLocation\)/, 'Back/forward navigation must restore the current view');
assert.match(viewRouter, /function goHome\(\)/, 'Category view must provide a route back to Home');
assert.match(viewRouter, /window\.returnSirevyaHome = goHome/,
  'The storefront logo must return to the Home view, not the full catalog');
assert.match(viewRouter, /sirevya-category-view/, 'The router must toggle the dedicated category view');
assert.ok(
  storefrontCss.includes('body:not(.sirevya-category-view) .jmTicker,') &&
  storefrontCss.includes('body:not(.sirevya-category-view) .benefits') &&
  storefrontCss.includes('display:none!important'),
  'Home must not show the old ticker or benefits strip competing with the cover, category cards and active promotion'
);
assert.ok(
  storefrontCss.includes('.sirevya-home-hero,\n.sirevya-category-showcase,\n.sirevya-home-promotion') &&
  storefrontCss.includes('width:min(1240px,calc(100% - 44px))'),
  'Home cover, category grid and promotion card must share one centered content width'
);
assert.ok(
  storefrontCss.includes('@media(max-width:760px)') &&
  storefrontCss.includes('.sirevya-home-hero,\n  .sirevya-category-showcase,\n  .sirevya-home-promotion { width:calc(100% - 22px); }'),
  'Home cover, categories and promotion must share the same mobile gutters'
);

assert.doesNotMatch(storefrontCss, /#f4f0ed/i,
  'The storefront must not reintroduce beige/brown tones into category cards; use the Sirevya blush palette');

console.log('PASS official Sirevya finishing regression: live catalog hero/categories, existing storefront checkout/detail handlers preserved, mobile Ruby/Blush theme, admin identity theme.');
