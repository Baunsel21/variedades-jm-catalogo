import assert from 'node:assert/strict';

// Regression contract: categories leave the homepage and open their own URL-backed collection view.
import fs from 'node:fs';

const read = (path) => fs.readFileSync(path, 'utf8');
const html = read('index.html');
const router = read('sirevya-category-view-router.js');
const css = read('storefront-homepage.css');
const homepage = read('storefront-homepage.js');

assert.match(html, /sirevya-category-view-router\.js/);
assert.match(html, /storefront-homepage\.css\?v=20261210-category-route-view1/);
assert.match(router, /history\.pushState\(\{ sirevyaView: 'category', category: clean \}/);
assert.match(router, /window\.selectCategory = function \(category\)/);
assert.match(router, /setRoute\(\{ active: true, category: clean, catalog: false \}\)/);
assert.match(router, /function goHome\(\)/);
assert.match(router, /\.brandWordmark\[href="#inicio"\]/, 'The Sirevya wordmark must return to the homepage from category routes.');
assert.match(router, /function makeCategoryRouteUrl\(category\)/, 'The in-store category view must use the canonical public category path.');
assert.match(router, /history\.pushState\(\{ sirevyaView: 'category', category: clean \}, '', next\)/, 'Category navigation must update the URL without reloading the storefront document.');
assert.doesNotMatch(router, /window\.location\.assign\(categoryPath\)/, 'In-store category navigation must not force a full page reload.');
assert.match(router, /window\.addEventListener\('popstate', syncFromLocation\)/);
assert.match(homepage, /data-home-category=/);
assert.match(homepage, /function navigateToCategory\(category\)/);
assert.match(homepage, /navigateToCategory\(button\.dataset\.homeCategory\)/);
assert.match(homepage, /window\.navigateSirevyaCategory/);

assert.match(css, /body\.sirevya-category-view #storefrontHomepage/);
assert.match(css, /body\.sirevya-category-view #legacyBenefits/);
assert.match(css, /body\.sirevya-category-view #catalogo/);
assert.match(css, /body\.sirevya-category-view \.sirevya-category-route-header:not\(\[hidden\]\)/);
assert.match(css, /body\.sirevya-category-view \.catalogSearchRow\{display:block!important/);
assert.match(css, /body\.sirevya-category-view #grid/);
assert.match(css, /\.sirevya-category-route-back/);

console.log('PASS sirevya_category_route_presentation_regression: homepage categories open dedicated URL-backed catalog views; category view hides homepage content, shows a title and back action, and supports browser history.');
