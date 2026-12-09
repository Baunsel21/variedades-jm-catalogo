import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.join(process.cwd(), 'sandbox');
const priceModule = fs.readFileSync(path.join(root, 'catalog-price-filter.js'), 'utf8');
const integration = fs.readFileSync(path.join(root, 'catalog-price-filter-integration.js'), 'utf8');
const storefront = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const clearStart = storefront.indexOf('function clearCatalogFilters(){');
const clearEnd = storefront.indexOf('\nfunction sortCatalogProducts', clearStart);
assert.ok(clearStart >= 0 && clearEnd > clearStart, 'the Sandbox global filter-reset handler must exist');
const clearCatalogFiltersSource = storefront.slice(clearStart, clearEnd);

class FakeClassList {
  values = new Set();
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
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...children) { children.forEach(child => this.appendChild(child)); }
  prepend(child) {
    child.parentNode = this;
    this.children.unshift(child);
  }
  insertBefore(child, before) {
    const index = this.children.indexOf(before);
    child.parentNode = this;
    if (index < 0) this.children.push(child);
    else this.children.splice(index, 0, child);
    return child;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  addEventListener(name, callback) {
    if (!this.listeners.has(name)) this.listeners.set(name, []);
    this.listeners.get(name).push(callback);
  }
  dispatch(name, extra = {}) {
    for (const callback of this.listeners.get(name) || []) {
      callback({ target: this, key: '', preventDefault() {}, ...extra });
    }
  }
  remove() {
    const index = this.parentNode?.children?.indexOf(this) ?? -1;
    if (index >= 0) this.parentNode.children.splice(index, 1);
  }
}

const document = {
  createElement(tagName) { return new FakeElement(tagName, document); },
  querySelector(selector) {
    return selector === 'meta[name="sirevya-environment"]' ? { content: 'sandbox' } : null;
  },
  getElementById(id) { return id === 'filterPanel' ? panel : null; }
};
const panel = new FakeElement('div', document);
const products = [
  { id: 'low', sale_price: 40000, active: true },
  { id: 'promo', sale_price: 90000, promo_price: 70000, active: true },
  { id: 'high', sale_price: 125000, active: true },
  { id: 'inactive', sale_price: 80000, active: false }
];
let visible = [];
let renders = 0;
const window = {
  document,
  console,
  productPublicUnitPrice(product) {
    return product.promo_price ?? product.sale_price;
  },
  productMatchesCommercialFilters(product) {
    return product.active === true;
  },
  render() {
    renders += 1;
    visible = products.filter(product => window.productMatchesCommercialFilters(product));
  }
};
const context = vm.createContext({ window, document, console, Intl, Number, String, Map, Set, WeakMap, Object, Array });
vm.runInContext(priceModule, context);
assert.ok(window.SirevyaCatalogPriceFilter, 'the COP filter module is loaded in the isolated preview');
vm.runInContext(integration, context);

const integrationState = window.__sirevyaPriceFilterIntegration;
assert.ok(integrationState?.mounted, 'the Sandbox catalog integration mounts the filter inside #filterPanel');
assert.equal(typeof window.productMatchesCommercialFilters, 'function');
window.render();
assert.deepEqual(visible.map(product => product.id), ['low', 'promo', 'high'],
  'without a price range the existing commercial filter remains unchanged');

const fields = integrationState.mounted.root.children[1];
const minimumInput = fields.children[0].children[1];
const maximumInput = fields.children[1].children[1];
minimumInput.value = '65000';
maximumInput.value = '100000';
maximumInput.dispatch('change');
assert.deepEqual(visible.map(product => product.id), ['promo'],
  'the actual catalog predicate filters by active promotional public price, not the regular price');
assert.equal(renders, 2, 'the price filter asks the existing render function to refresh');

minimumInput.value = '110000';
maximumInput.value = '60000';
maximumInput.dispatch('change');
assert.deepEqual(visible.map(product => product.id), ['low', 'promo', 'high'],
  'an invalid range fails open and restores the catalog while the buyer corrects it');
assert.equal(renders, 3);

const clearButton = integrationState.mounted.root.children[2].children[1];
clearButton.dispatch('click');
assert.deepEqual(visible.map(product => product.id), ['low', 'promo', 'high'],
  'clearing the range restores the original catalog results');
assert.equal(renders, 4);

minimumInput.value = '65000';
maximumInput.value = '100000';
maximumInput.dispatch('change');
assert.deepEqual(visible.map(product => product.id), ['promo'],
  'the price range is active before the global reset');

const controls = new Map(['category', 'filterCategory', 'sort', 'catalogAvailabilityFilter', 'search']
  .map(id => [id, { value: id === 'search' ? 'corset' : 'active' }]));
context.$ = id => controls.get(id) || null;
context.catalogAvailabilityFilter = 'out-of-stock';
context.catalogCommercialFilters = { featured: true, isNew: true, offers: true };
context.selectedCatalogColors = new Set(['rojo']);
context.selectedCatalogColorNames = new Set(['Rojo']);
context.selectedCatalogSizes = new Set(['m']);
context.selectedCatalogSizeNames = new Set(['M']);
let favoriteControlUpdates = 0;
context.catalogFavoritesOnly = true;
context.favoriteProductIds = new Set(['kept-favorite']);
context.updateFavoriteControls = () => { favoriteControlUpdates += 1; };
context.updateCategoryButtons = () => {};
context.render = () => window.render();
context.toggleFilterPanel = () => {};
context.toggleColorFilterOptions = () => {};
context.toggleSizeFilterOptions = () => {};
vm.runInContext(clearCatalogFiltersSource, context);
context.clearCatalogFilters();
assert.deepEqual(visible.map(product => product.id), ['low', 'promo', 'high'],
  'the global “Limpiar filtros” action restores low-price products after clearing the active range');
assert.deepEqual({ ...integrationState.mounted.getRange() }, { min: null, max: null, active: false, valid: true },
  'the shared filter state and its visible range must both reset');
assert.equal(minimumInput.value, '');
assert.equal(maximumInput.value, '');
assert.equal(controls.get('search').value, '');
assert.equal(context.catalogFavoritesOnly, false, 'the global reset disables the personal-favorites filter');
assert.equal(favoriteControlUpdates, 1, 'the reset synchronizes the visible personal-favorites control once');
assert.deepEqual([...context.favoriteProductIds], ['kept-favorite'], 'clearing filters does not delete personal favorite data');
assert.equal(renders, 6, 'the full reset triggers only its normal single catalog render');

integrationState.destroy();
assert.equal(window.__sirevyaPriceFilterIntegration, undefined,
  'the adapter exposes a clean teardown for page reinitialization');
console.log('PASS catalog_price_filter_integration_regression: Sandbox-only mount, public promotional price, existing catalog predicate, invalid-range fail-open, range clear and global filter reset.');
