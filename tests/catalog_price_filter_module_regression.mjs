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
assert.equal(filter.matches({ currentPrice: '50000' }), true,
  'integer COP strings from the catalog adapter remain supported');
assert.equal(filter.matches({ currentPrice: true }), false,
  'boolean values must not coerce into a valid COP price');
assert.equal(filter.matches({ currentPrice: [] }), false,
  'array values must not coerce into a valid COP price');
assert.equal(filter.matches({ currentPrice: {} }), false,
  'object values must not coerce into a valid COP price');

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
filter.setRange(null);
assert.equal(filter.getRange().active, false,
  'a null external range resets the filter instead of throwing');
assert.equal(filter.getRange().valid, true);

assert.ok(api.formatCOP(50000).includes('50.000') || api.formatCOP(50000).includes('50,000'),
  'COP summary uses locale-aware whole-peso formatting');
assert.equal(changes.length, 1, 'clearing an active range notifies the host so the catalog can restore all products');
assert.match(source, /data-sirevya-price-filter/);
assert.match(source, /aria-live/);
console.log('PASS catalog_price_filter_module_regression: COP ranges, inclusive bounds, invalid ranges, clear behavior and no implicit side effects.');


class FakeClassList {
  constructor() { this.values = new Set(); }
  add(value) { this.values.add(value); }
  remove(value) { this.values.delete(value); }
}
class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName;
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.classList = new FakeClassList();
    this.value = '';
    this.textContent = '';
    this.hidden = false;
  }
  appendChild(child) { this.children.push(child); return child; }
  append(...children) { children.forEach(child => this.appendChild(child)); }
  insertBefore(child, before) {
    const index = this.children.indexOf(before);
    if (index < 0) this.children.push(child);
    else this.children.splice(index, 0, child);
    return child;
  }
  prepend(child) { this.children.unshift(child); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  addEventListener(name, callback) {
    if (!this.listeners.has(name)) this.listeners.set(name, []);
    this.listeners.get(name).push(callback);
  }
  dispatch(name, event = {}) {
    for (const callback of this.listeners.get(name) || []) callback({ target: this, key: '', preventDefault() {}, ...event });
  }
  remove() {
    const index = this.parentNode?.children?.indexOf(this) ?? -1;
    if (index >= 0) this.parentNode.children.splice(index, 1);
  }
}
const fakeDocument = {
  createElement(tagName) { return new FakeElement(tagName, fakeDocument); }
};
const panel = new FakeElement('div', fakeDocument);
const mountedChanges = [];
const mountedFilter = api.create({
  getPrice: product => product.currentPrice,
  onChange: range => mountedChanges.push(range)
});
const mounted = mountedFilter.mount(panel);
assert.ok(mounted && mounted.root, 'the price filter mounts into the existing filter panel');
const fields = mounted.root.children[1];
const minimumInput = fields.children[0].children[1];
const maximumInput = fields.children[1].children[1];

minimumInput.value = '50000';
maximumInput.value = '125000';
maximumInput.dispatch('change');
assert.equal(mountedChanges.length, 1, 'a valid mounted input change asks the host catalog to rerender');

minimumInput.value = '90000';
maximumInput.value = '50000';
maximumInput.dispatch('change');
assert.equal(mountedChanges.length, 2,
  'an invalid mounted input change must also ask the host catalog to rerender');
assert.equal(mountedChanges.at(-1).valid, false);
assert.equal(mountedFilter.matches(products[0]), true,
  'the host rerender sees invalid range as fail-open and restores products while the user corrects the fields');
assert.match(mounted.root.children[2].children[0].textContent, /no puede superar/,
  'the mounted control explains why the temporary range is invalid');

mountedFilter.setRange({ min: '50000', max: '125000' });
assert.equal(minimumInput.value, '50000',
  'the public setRange API must synchronize an already-mounted minimum input');
assert.equal(maximumInput.value, '125000',
  'the public setRange API must synchronize an already-mounted maximum input');
mountedFilter.clear();
assert.equal(minimumInput.value, '',
  'the public clear API must clear the mounted minimum input');
assert.equal(maximumInput.value, '',
  'the public clear API must clear the mounted maximum input');
assert.equal(mountedFilter.getRange().active, false);
assert.equal(mountedChanges.length, 3,
  'public clear notifies the host renderer after clearing both inputs');
