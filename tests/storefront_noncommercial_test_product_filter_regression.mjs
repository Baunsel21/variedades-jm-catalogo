import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('sandbox/index.html', 'utf8');
const finishCss = fs.readFileSync('sandbox/storefront-experience-finish.css', 'utf8');
assert.match(finishCss, /#grid \.catalogEmptyState\s*\{[\s\S]*?background: linear-gradient\(145deg, #fff, var\(--experience-blush\)\) !important;/,
  'the dedicated empty state retains the Ruby/blush visual treatment');
assert.match(finishCss, /#grid \.catalogEmptyState strong\s*\{[\s\S]*?color: var\(--experience-ruby\);/,
  'the empty-state heading uses the approved Ruby accent');
const start = html.indexOf('function productMatchesCommercialFilters(');
assert.notEqual(start, -1, 'the storefront must use its commercial filter predicate');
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
assert.ok(end > start, 'the commercial filter function must be closed');
const predicate = html.slice(start, end);
assert.match(html, /const NON_COMMERCIAL_CATALOG_PRODUCT_CODES=new Set\(\['SBX-WOMPI-001','SBX-WOMPI-002'\]\)/,
  'only the two existing non-commercial Wompi test SKUs are reserved');
assert.match(html, /if\(!productMatchesCommercialFilters\(p\)\)return false/,
  'the actual card renderer must apply the exclusion predicate');
assert.match(html, /:catalogEmptyStateMarkup\(\);/,
  'the actual renderer uses a dedicated empty-state decision after a successful catalog load');
assert.match(html, /\$\('error'\)\.textContent='No se pudo cargar el catálogo\. Revisa la conexión con Supabase\.'/,
  'network or catalog-load failures keep a separate visible connection error');
assert.match(html, /if\(!productos\.length\)\$\('grid'\)\.innerHTML='';/,
  'a load failure with no products clears the grid instead of showing the successful empty state');

const emptyStateStart = html.indexOf('function catalogEmptyStateMarkup()');
assert.notEqual(emptyStateStart, -1, 'the commercial catalog defines its empty-state decision');
const emptyStateOpen = html.indexOf('{', emptyStateStart);
let emptyStateDepth = 0;
let emptyStateEnd = -1;
for (let index = emptyStateOpen; index < html.length; index += 1) {
  if (html[index] === '{') emptyStateDepth += 1;
  if (html[index] === '}') {
    emptyStateDepth -= 1;
    if (emptyStateDepth === 0) { emptyStateEnd = index + 1; break; }
  }
}
assert.ok(emptyStateEnd > emptyStateStart, 'the empty-state decision must be a closed function');
const emptyState = html.slice(emptyStateStart, emptyStateEnd);

const context = vm.createContext({
  NON_COMMERCIAL_CATALOG_PRODUCT_CODES: new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002']),
  productos: [],
  catalogCommercialFilters: { featured: false, isNew: false, offers: false },
  productPromotionPrice: () => null
});
vm.runInContext(predicate, context);
vm.runInContext(emptyState, context);
assert.equal(context.productMatchesCommercialFilters({ code: 'SBX-WOMPI-001' }), false);
assert.equal(context.productMatchesCommercialFilters({ code: ' sbx-wompi-002 ' }), false,
  'test SKUs remain hidden if the catalog changes casing or adds spaces');
assert.equal(context.productMatchesCommercialFilters({ code: 'SKU-REAL-001', sale_price: 42000 }), true,
  'an ordinary catalog product still renders');
assert.equal(context.productMatchesCommercialFilters({ code: 'SKU-REAL-001', is_featured: false }), true,
  'existing unselected catalog filters remain unchanged');
context.catalogCommercialFilters.featured = true;
assert.equal(context.productMatchesCommercialFilters({ code: 'SKU-REAL-001', is_featured: false }), false,
  'the existing featured filter still applies to ordinary products');

context.productos = [];
const noProductsMarkup = context.catalogEmptyStateMarkup();
assert.match(noProductsMarkup, /class="empty catalogEmptyState" role="status" aria-live="polite"/);
assert.match(noProductsMarkup, /El catálogo comercial de Sandbox aún no tiene productos/);
assert.match(noProductsMarkup, /referencias técnicas de prueba se mantienen ocultas/);
assert.doesNotMatch(noProductsMarkup, /No se pudo cargar el catálogo|href=|<button/i,
  'a successfully loaded catalog without eligible products is informational, not a connection error or purchase action');

context.productos = [{ code: 'SBX-WOMPI-001' }, { code: ' sbx-wompi-002 ' }];
assert.match(context.catalogEmptyStateMarkup(), /catalogEmptyState/,
  'a catalog containing only the two existing non-commercial test SKUs has the same honest empty state');

context.productos = [{ code: 'SKU-REAL-001', is_featured: false }];
context.catalogCommercialFilters.featured = true;
assert.equal(context.catalogEmptyStateMarkup(), '<div class="empty">No encontramos productos con esos filtros.</div>',
  'when commercial products exist but active filters exclude them, the storefront reports no filter matches');

console.log('PASS storefront_noncommercial_test_product_filter_regression: only the two designated Wompi test SKUs are excluded, and successful empty catalogs remain distinct from filter and connection errors.');
