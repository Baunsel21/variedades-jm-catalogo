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
assert.match(html, /storefront-homepage\.css\?v=[a-zA-Z0-9-]+/);
assert.match(router, /history\.pushState\(\{ sirevyaView: 'category', category: clean \}/);
assert.match(router, /function categoryFromPathSlug\(slug\)/,
  'A refreshed category URL must resolve its slug without depending on history.state.');
assert.match(router, /const pathCategory = !!pathMatch/,
  'Canonical category paths remain active after a full document reload.');
assert.doesNotMatch(router, /&& state\?\.sirevyaView === 'category'/,
  'Category recognition must not require transient history state.');
assert.ok(router.includes("document.querySelectorAll('.categoryBtn,[data-home-category]')"),
  'Reloaded routes resolve the exact category label from the storefront category controls.');
assert.match(router, /new MutationObserver/,
  'A category route refresh also resolves when catalog labels load asynchronously.');
assert.match(html, /sirevya-category-route-bootstrap/,
  'A static category URL refresh is handed off to the live storefront app before the category router initializes.');
assert.match(html, /__sirevya_category_path/,
  'The bootstrap restores the canonical category slug without leaving the shopper at the home route.');
assert.match(html, /20261218-category-spa-handoff1/,
  'The category router cache key changes with the refreshed route handoff implementation.');
assert.match(router, /function returnSirevyaCategory\(category\)/,
  'Product Back from a direct category product link returns to the same category path.');
assert.match(router, /window\.getSirevyaCurrentCategory = function/,
  'The live category router exposes its resolved category to direct-product Back handling.');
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
assert.match(css, /body\.sirevya-category-view \.catalogSearchRow\{display:block!important/);
assert.match(css, /body\.sirevya-category-view #grid/);
assert.match(catalogFilterCss, /body\.sirevya-category-view #sirevyaCategoryRouteHeader,[\s\S]*?body\.sirevya-category-view #catalogSearchRow \{\s*display: none !important;/,
  'The category view removes the redundant title/back banner and keeps the compact catalog controls.');
const goldCss = read('sirevya-gold-redesign.css');
assert.ok(html.includes('/sirevya-gold-redesign.css?v=20261229-black-product-prices-gold-shipping1'),
  'The mobile edge-to-edge refinement must use a fresh stylesheet cache key.');
assert.ok(goldCss.includes('html body.sirevya-category-view main#inicio.wrap > #grid.grid'),
  'The mobile category override must target the actual product grid on category routes.');
assert.ok(goldCss.includes('width: calc(100% - 10px) !important;') && goldCss.includes('margin-left: auto !important;') && goldCss.includes('margin-right: auto !important;'),
  'Mobile category cards must keep a slim, even outer gutter instead of touching the viewport edges.');
assert.ok(goldCss.includes('html body #seasonalPromoOverlay #seasonalPromoCta.sirevyaPromoCta') && goldCss.includes('border: 1px solid var(--sirevya-home-cta-border, #5b1024) !important;') && goldCss.includes('border-radius: 999px !important;') && goldCss.includes('background: var(--sirevya-home-cta-fill, #7b1730) !important;') && goldCss.includes('color: #fff !important;'),
  'The «Ver catálogo» CTA must share the wine-red homepage CTA style (fill #7b1730, border #5b1024, white text).');
assert.ok(html.includes('id="seasonalPromoCta" class="sirevyaPromoCta" href="#catalogo" onclick="return handleSeasonalPromoAction(event)"'),
  'The visual CTA update must preserve its existing destination and click handler.');
const finishCss = read('sirevya-official-finish.css');
assert.match(finishCss, /#grid \.card \.photo img \{[\s\S]*?object-fit:cover!important;[\s\S]*?object-position:50% 28%!important;/,
  'Category card images use one fixed, upper-biased full-card crop in both navigation paths.');
assert.match(finishCss, /#grid \.card\.is-visible \.photo img \{ animation:none!important; \}/,
  'Category images do not zoom into a different apparent position after reload.');
assert.match(router, /function runRequestedCategoryAction\(route\)/);
assert.match(router, /window\.toggleFilterPanel\?\.\(true\)/,
  'The Filter action from a refreshed SEO landing opens the live category filter.');

assert.match(router, /window\.returnToCatalogHome\(event\)/, 'Wordmark click closes product detail through the existing home handler.');
assert.match(catalogFilterCss, /body\.sirevya-category-view #sirevyaCategoryRouteHeader,[\s\S]*?body\.sirevya-category-view #catalogSearchRow \{\s*display: none !important;/, 'Category header and search input are hidden.');
assert.match(html, /class="catalogCountLine"[\s\S]*?id="count"[\s\S]*?id="catalogFilterToggle"/, 'Product count and Filter remain available.');
assert.match(css, /@keyframes sirevyaCatalogPhotoReveal/,
  'Selecting a category animates the newly rendered catalog cards.');
console.log('PASS sirevya_category_route_presentation_regression: dedicated category routes keep the storefront header and compact filter, hide redundant title copy, fill product images, and preserve browser history.');
