import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('sandbox/index.html', 'utf8');
const finishCss = fs.readFileSync('sandbox/storefront-experience-finish.css', 'utf8');
assert.match(finishCss, /#grid \.catalogEmptyState\s*\{[\s\S]*?background: linear-gradient\(145deg, #fff, var\(--experience-blush\)\) !important;/,
  'the dedicated empty state retains the Ruby/blush visual treatment');
assert.match(finishCss, /#grid \.catalogEmptyState strong\s*\{[\s\S]*?color: var\(--experience-ruby\);/,
  'the empty-state heading uses the approved Ruby accent');
assert.match(finishCss, /#grid \.catalogFilterEmptyState \.filterClear\s*\{[^}]*min-height: 44px;[^}]*justify-self: center;/,
  'the filter-reset action has a centered, touch-sized target');
function extractFunction(name) {
  const start = html.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `the storefront must define ${name}`);
  const open = html.indexOf('{', start);
  let depth = 0;
  let end = -1;
  for (let index = open; index < html.length; index += 1) {
    if (html[index] === '{') depth += 1;
    if (html[index] === '}') {
      depth -= 1;
      if (depth === 0) { end = index + 1; break; }
    }
  }
  assert.ok(end > start, `${name} must be a closed function`);
  return html.slice(start, end);
}
const predicate = extractFunction('productMatchesCommercialFilters');
const commercialProduct = extractFunction('isCommercialCatalogProduct');
const categoryFilter = extractFunction('catalogCommercialCategoryNames');
const normalizeText = extractFunction('normalizeText');
const normalizeFloatingPromo = extractFunction('normalizeFloatingPromoCampaign');
const floatingPromoCategoriesExist = extractFunction('floatingPromoCampaignCategoriesExist');
assert.match(html, /const NON_COMMERCIAL_CATALOG_PRODUCT_CODES=new Set\(\['SBX-WOMPI-001','SBX-WOMPI-002'\]\)/,
  'only the two existing non-commercial Wompi test SKUs are reserved');
assert.equal((html.match(/catalogCommercialCategoryNames\(\[\.\.\.new Set\(/g) || []).length, 6,
  'initial, refreshed and promotional category sets all pass through the commercial-category filter');
assert.equal((html.match(/new Set\(productos\.map\(p=>String\(p\.category\|\|''\)\.trim\(\)\)\.filter\(Boolean\)\)/g) || []).length, 4,
  'the build still recognizes all four catalog-derived category sets');
assert.equal((html.match(/new Set\(\(Array\.isArray\(productos\)\?productos:\[\]\)\.map\(item=>String\(item\?\.category\|\|''\)\.trim\(\)\)\.filter\(Boolean\)\)/g) || []).length, 2,
  'the build still recognizes both promotional category sets');
assert.match(html, /if\(!productMatchesCommercialFilters\(p\)\)return false/,
  'the actual card renderer must apply the exclusion predicate');
assert.match(html, /:catalogEmptyStateMarkup\(\);/,
  'the actual renderer uses a dedicated empty-state decision after a successful catalog load');
assert.match(html, /\$\('error'\)\.textContent='No se pudo cargar el catálogo\. Revisa la conexión con Supabase\.'/,
  'network or catalog-load failures keep a separate visible connection error');
assert.match(html, /if\(!productos\.length\)\$\('grid'\)\.innerHTML='';/,
  'a load failure with no products clears the grid instead of showing the successful empty state');

const emptyState = extractFunction('catalogEmptyStateMarkup');
const clearFilters = extractFunction('clearCatalogFilters');
assert.match(clearFilters, /selectedCatalogColors\.clear\(\)[\s\S]*selectedCatalogSizes\.clear\(\)/,
  'the clear action resets selected color and size filters');
assert.match(clearFilters, /catalogAvailabilityFilter='available'/,
  'the clear action restores the default availability filter');
assert.doesNotMatch(clearFilters, /\b(?:fetch|XMLHttpRequest|sendBeacon|\.rpc\s*\(|\.from\s*\()/,
  'clearing filters only resets local UI state and does not call a remote service');

const context = vm.createContext({
  NON_COMMERCIAL_CATALOG_PRODUCT_CODES: new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002']),
  productos: [],
  catalogCommercialFilters: { featured: false, isNew: false, offers: false },
  productPromotionPrice: () => null
});
vm.runInContext(commercialProduct, context);
vm.runInContext(predicate, context);
vm.runInContext(emptyState, context);
assert.equal(context.productMatchesCommercialFilters({ code: 'SBX-WOMPI-001' }), false);
assert.equal(context.productMatchesCommercialFilters({ code: ' sbx-wompi-002 ' }), false,
  'test SKUs remain hidden if the catalog changes casing or adds spaces');
assert.equal(context.productMatchesCommercialFilters({ product_code: 'SBX-WOMPI-001' }), false,
  'the product_code compatibility alias cannot bypass the commercial exclusion');
assert.equal(context.productMatchesCommercialFilters({ sku: ' SBX-WOMPI-002 ' }), false,
  'the sku compatibility alias cannot bypass the commercial exclusion');
assert.equal(context.productMatchesCommercialFilters({ code: ' ', product_code: 'SBX-WOMPI-001' }), false,
  'a blank canonical code cannot hide a non-commercial product_code alias');
assert.equal(context.productMatchesCommercialFilters({ code: 'SKU-REAL-001', sku: 'SBX-WOMPI-002' }), false,
  'a non-commercial SKU in any identifier keeps the product excluded');
assert.equal(context.productMatchesCommercialFilters({ code: 'SKU-REAL-001', sale_price: 42000 }), true,
  'an ordinary catalog product still renders');
assert.equal(context.productMatchesCommercialFilters({ code: 'SKU-REAL-001', is_featured: false }), true,
  'existing unselected catalog filters remain unchanged');
context.catalogCommercialFilters.featured = true;
assert.equal(context.productMatchesCommercialFilters({ code: 'SKU-REAL-001', is_featured: false }), false,
  'the existing featured filter still applies to ordinary products');

const categoryContext = vm.createContext({
  NON_COMMERCIAL_CATALOG_PRODUCT_CODES: new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002']),
  productos: [
    { code: 'SKU-REAL-001', category: 'Corsets' },
    { product_code: 'SBX-WOMPI-001', category: 'Sandbox' },
    { sku: ' sbx-wompi-002 ', category: 'Sandbox' },
    { code: 'SKU-REAL-002', category: 'Lencería' },
    { product_code: 'SBX-WOMPI-001', category: 'Corsets' }
  ]
});
vm.runInContext(normalizeText, categoryContext);
vm.runInContext(commercialProduct, categoryContext);
vm.runInContext(categoryFilter, categoryContext);
assert.deepEqual(Array.from(categoryContext.catalogCommercialCategoryNames(['Corsets', 'Sandbox', 'Lencería', 'Sin productos'])),
  ['Corsets', 'Lencería'],
  'a category supported only by test SKUs is hidden, while categories also supported by commercial products remain');
const promoContext = vm.createContext({
  NON_COMMERCIAL_CATALOG_PRODUCT_CODES: new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002']),
  FLOATING_PROMO_KEYS: ['best_selling', 'trending', 'top_product'],
  catalogInitialLoadComplete: true,
  productos: categoryContext.productos
});
vm.runInContext(normalizeText, promoContext);
vm.runInContext(commercialProduct, promoContext);
vm.runInContext(categoryFilter, promoContext);
vm.runInContext(normalizeFloatingPromo, promoContext);
vm.runInContext(floatingPromoCategoriesExist, promoContext);
function promoPayload(targetCategory) {
  return {
    success: true,
    campaign: {
      enabled: true, interval_seconds: 60, visible_seconds: 5, campaign_version: '1',
      buttons: ['best_selling', 'trending', 'top_product'].map((key, index) => ({
        key, label: key, icon: '★', target_category: targetCategory, sort_order: index + 1,
        appearance: 'gold', background_color: '#7b1730', text_color: '#ffffff', accent_color: '#d7b779'
      }))
    }
  };
}
assert.equal(promoContext.normalizeFloatingPromoCampaign(promoPayload('Sandbox')), null,
  'the actual campaign normalizer rejects a target supported only by non-commercial test SKUs');
const validPromo = promoContext.normalizeFloatingPromoCampaign(promoPayload('Corsets'));
assert.ok(validPromo, 'a category supported by a commercial product remains valid for a floating promotion');
assert.equal(promoContext.floatingPromoCampaignCategoriesExist(validPromo), true,
  'the post-normalization category check accepts a valid commercial category');

context.productos = [];
const noProductsMarkup = context.catalogEmptyStateMarkup();
assert.match(noProductsMarkup, /class="empty catalogEmptyState" role="status" aria-live="polite"/);
assert.match(noProductsMarkup, /El catálogo comercial de Sandbox aún no tiene productos/);
assert.match(noProductsMarkup, /referencias técnicas de prueba se mantienen ocultas/);
assert.doesNotMatch(noProductsMarkup, /No se pudo cargar el catálogo|href=|<button/i,
  'a successfully loaded catalog without eligible products is informational, not a connection error or purchase action');

context.productos = [{ product_code: 'SBX-WOMPI-001' }, { sku: ' sbx-wompi-002 ' }];
assert.match(context.catalogEmptyStateMarkup(), /catalogEmptyState/,
  'a catalog containing test SKUs through product_code and sku still uses the honest commercial empty state');

context.productos = [{ code: 'SKU-REAL-001', is_featured: false }];
context.catalogCommercialFilters.featured = true;
const noFilterMatchesMarkup = context.catalogEmptyStateMarkup();
assert.match(noFilterMatchesMarkup, /class="empty catalogFilterEmptyState" role="status" aria-live="polite"/);
assert.match(noFilterMatchesMarkup, /No encontramos productos con esos filtros/);
assert.match(noFilterMatchesMarkup, /onclick="clearCatalogFilters\(\)"[^>]*>Limpiar filtros/,
  'when commercial products exist but active filters exclude them, an accessible action calls the existing filter reset');

const resetElements = {
  category: { value: 'Corsets' },
  filterCategory: { value: 'Corsets' },
  sort: { value: 'price_asc' },
  catalogAvailabilityFilter: { value: 'sold_out' },
  search: { value: 'body' }
};
let resetRenderCalls = 0;
let resetRange;
let favoriteControlUpdates = 0;
const resetContext = vm.createContext({
  $: id => resetElements[id] || null,
  catalogAvailabilityFilter: 'sold_out',
  catalogFavoritesOnly: true,
  favoriteProductIds: new Set(['kept-favorite']),
  catalogCommercialFilters: { featured: true, isNew: true, offers: true },
  selectedCatalogColors: new Set(['rojo']),
  selectedCatalogColorNames: new Set(['Rojo']),
  selectedCatalogSizes: new Set(['m']),
  selectedCatalogSizeNames: new Set(['M']),
  window: { __sirevyaPriceFilterIntegration: { mounted: { setRange: value => { resetRange = value; } } } },
  updateFavoriteControls() { favoriteControlUpdates += 1; },
  updateCategoryButtons() {},
  render() { resetRenderCalls += 1; },
  toggleFilterPanel(value) { assert.equal(value, false); },
  toggleColorFilterOptions(value) { assert.equal(value, false); },
  toggleSizeFilterOptions(value) { assert.equal(value, false); }
});
vm.runInContext(clearFilters, resetContext);
resetContext.clearCatalogFilters();
assert.equal(resetElements.category.value, '');
assert.equal(resetElements.filterCategory.value, '');
assert.equal(resetElements.sort.value, 'recent');
assert.equal(resetElements.catalogAvailabilityFilter.value, 'available');
assert.equal(resetElements.search.value, '');
assert.equal(resetContext.catalogAvailabilityFilter, 'available');
assert.equal(resetContext.catalogFavoritesOnly, false);
assert.equal(favoriteControlUpdates, 1, 'reset synchronizes the personal-favorites control once');
assert.deepEqual([...resetContext.favoriteProductIds], ['kept-favorite'], 'reset clears the filter, not saved favorites');
assert.deepEqual({ ...resetContext.catalogCommercialFilters }, { featured: false, isNew: false, offers: false });
assert.equal(resetContext.selectedCatalogColors.size, 0);
assert.equal(resetContext.selectedCatalogColorNames.size, 0);
assert.equal(resetContext.selectedCatalogSizes.size, 0);
assert.equal(resetContext.selectedCatalogSizeNames.size, 0);
assert.equal(Object.keys(resetRange).length, 0);
assert.equal(resetRenderCalls, 1);

console.log('PASS storefront_noncommercial_test_product_filter_regression: commercial empty/filter states, commercial categories and promo SKU exclusion, reset action, and connection-error separation.');
