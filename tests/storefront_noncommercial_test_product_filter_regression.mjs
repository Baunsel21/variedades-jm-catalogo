import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('sandbox/index.html', 'utf8');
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

const context = vm.createContext({
  NON_COMMERCIAL_CATALOG_PRODUCT_CODES: new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002']),
  catalogCommercialFilters: { featured: false, isNew: false, offers: false },
  productPromotionPrice: () => null
});
vm.runInContext(predicate, context);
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

console.log('PASS storefront_noncommercial_test_product_filter_regression: only the two designated Wompi test SKUs are excluded from customer-facing catalog cards.');
