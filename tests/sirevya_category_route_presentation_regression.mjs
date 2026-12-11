import assert from 'node:assert/strict';

// Regression contract: categories leave the homepage and open their own URL-backed collection view.
import fs from 'node:fs';

const read = (path) => fs.readFileSync(path, 'utf8');
const html = read('index.html');
const router = read('sirevya-category-view-router.js');
const css = read('storefront-homepage.css');
const homepage = read('storefront-homepage.js');
const catalogFilterCss = read('sirevya-catalog-filter.css');

assert.match(html, /sirevya-category-view-router\.js/);
assert.match(html, /storefront-homepage\.css\?v=20261210-category-route-view10/);
assert.match(router, /history\.pushState\(\{ sirevyaView: 'category', category: clean \}/);
assert.match(router, /window\.selectCategory = function \(category\)/);
assert.match(router, /setRoute\(\{ active: true, category: clean, catalog: false, collection: '' \}\)/);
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
assert.match(homepage, /function sectionProductIds\(section\)/,
  'Each configured Home block keeps its own complete, stock-valid selected product list.');
assert.match(homepage, /window\.navigateSirevyaCollection\(key, ids, title\)/,
  'The selected section opens its dedicated collection view.');
assert.doesNotMatch(homepage, /Mostrando la selección editorial|homepageSectionFilterStatus|Ver catálogo completo/,
  'The obsolete editorial selection banner is removed.');
assert.match(router, /params\.get\('coleccion'\)/,
  'A curated Home collection has its own URL query route and survives refresh.');
assert.match(router, /window\.navigateSirevyaCollection = navigateCollection/,
  'Homepage sections use the same route controller as categories.');
assert.match(router, /function navigateCollection\(key, productIds, title\)/,
  'Each curated section opens a URL-backed view with its own selected product IDs.');
assert.match(router, /route\.collection \? String\(window\.__SIREVYA_HOMEPAGE_SECTION_VIEW_TITLE/,
  'The section title is kept visible while its selected products are shown.');
assert.match(html, /editorialProductIds&&!editorialProductIds\.has\(String\(p\.id\?\?''\)\)\)return false/,
  'The visible product grid is filtered by the section-selected product IDs.');

assert.match(css, /body\.sirevya-category-view #storefrontHomepage/);
assert.match(css, /body\.sirevya-category-view #legacyBenefits/);
assert.match(css, /body\.sirevya-category-view #catalogo/);
assert.match(css, /body\.sirevya-category-view \.sirevya-category-route-header:not\(\[hidden\]\)/);
assert.match(css, /body\.sirevya-category-view \.catalogSearchRow\{display:block!important/);
assert.match(css, /body\.sirevya-category-view #grid/);
assert.match(css, /\.sirevya-category-route-back/);

assert.match(router, /window\.returnToCatalogHome\(event\)/, 'Wordmark click closes product detail through the existing home handler.');
assert.match(catalogFilterCss, /body\.sirevya-category-view #sirevyaCategoryRouteHeader,[\s\S]*?body\.sirevya-category-view #catalogSearchRow \{\s*display: none !important;/, 'Category header and search input are hidden.');
assert.match(html, /class="catalogCountLine"[\s\S]*?id="count"[\s\S]*?id="catalogFilterToggle"/, 'Product count and Filter remain available.');
assert.match(css, /@keyframes sirevyaCatalogSelectionReveal/,
  'Selecting a category animates the newly rendered catalog cards.');
console.log('PASS sirevya_category_route_presentation_regression: homepage categories open dedicated URL-backed catalog views; category view hides homepage content, shows a title and back action, and supports browser history.');
