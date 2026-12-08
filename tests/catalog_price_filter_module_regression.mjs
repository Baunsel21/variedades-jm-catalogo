import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../sandbox/catalog-price-filter.js', import.meta.url), 'utf8');
const sandbox = { window: {}, Intl, Number, String, console };
vm.runInNewContext(source, sandbox);
const api = sandbox.window.SirevyaCatalogPriceFilter;
assert.ok(api && typeof api.create === 'function', 'the standalone price filter API is exposed');

const changes = [];
const filter = api.create({
  getPrice: product => product.currentPrice,
  onChange: range => changes.push(range)
});
const products = [
  { id: '1', currentPrice: 39900 },
  { id: '2', currentPrice: 50000 },
  { id: '3', currentPrice: 125000 },
  { id: '4', currentPrice: null },
  { id: '5', currentPrice: 150000 }
];

assert.deepEqual(JSON.parse(JSON.stringify(filter.getRange())), {
  min: null, max: null, active: false, valid: true
});
assert.equal(products.every(product => filter.matches(product)), true,
  'without a range the module must not change the current catalog selection');

filter.setRange({ min: '50000', max: '125000' });
assert.equal(filter.matches(products[0]), false, 'the lower bound excludes cheaper items');
assert.equal(filter.matches(products[1]), true, 'the lower bound is inclusive');
assert.equal(filter.matches(products[2]), true, 'the upper bound is inclusive');
assert.equal(filter.matches(products[3]), false, 'products without a comparable price are excluded when a range is active');
assert.equal(filter.matches(products[4]), false, 'the upper bound excludes more expensive items');

filter.setRange({ min: '', max: '50000' });
assert.equal(filter.matches(products[0]), true, 'a maximum-only range is supported');
assert.equal(filter.matches(products[2]), false);

const invalid = filter.setRange({ min: '90000', max: '50000' });
assert.equal(invalid.valid, false, 'reversed bounds are explicitly invalid');
assert.equal(filter.matches(products[0]), true,
  'an invalid range must not unexpectedly hide every product while the user corrects it');

filter.setRange({ min: '-1', max: '50000' });
assert.equal(filter.getRange().valid, false, 'negative COP values are rejected');
filter.setRange({ min: '1e5', max: '200000' });
assert.equal(filter.getRange().valid, false, 'exponent notation is rejected for predictable COP input');
filter.clear();
assert.equal(filter.getRange().active, false, 'clear resets both bounds');

assert.ok(api.formatCOP(50000).includes('50.000') || api.formatCOP(50000).includes('50,000'),
  'COP summary uses locale-aware whole-peso formatting');
assert.equal(changes.length, 1, 'clearing an active range notifies the host so the catalog can restore all products');
assert.match(source, /data-sirevya-price-filter/);
assert.match(source, /aria-live/);
console.log('PASS catalog_price_filter_module_regression: COP ranges, inclusive bounds, invalid ranges, clear behavior and no implicit side effects.');
