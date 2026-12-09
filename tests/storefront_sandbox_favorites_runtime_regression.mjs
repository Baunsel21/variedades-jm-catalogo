import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const sandbox = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const production = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const homepage = readFileSync(new URL('../sandbox/storefront-homepage.js', import.meta.url), 'utf8');

const blockStart = sandbox.indexOf('const SIREVYA_CATALOG_FAVORITES_KEY=');
const blockEnd = sandbox.indexOf('restoreCatalogPublicFiltersFromUrl();', blockStart);
assert.ok(blockStart >= 0 && blockEnd > blockStart, 'Favorites runtime block must be present in the commercial Sandbox page.');
const favoriteRuntime = sandbox.slice(blockStart, blockEnd);

function createFavoritesRuntime(initialValue = '[]') {
  const records = new Map([['sandbox:sirevya_catalog_favorites_v1', initialValue]]);
  const listeners = {};
  const toasts = [];
  const control = {
    attributes: {},
    innerHTML: '',
    setAttribute(name, value) { this.attributes[name] = String(value); }
  };
  let renderCount = 0;
  const context = vm.createContext({
    SIREVYA_BROWSER_STORAGE_NAMESPACE: 'sandbox:',
    localStorage: {
      getItem(key) { return records.has(key) ? records.get(key) : null; },
      setItem(key, value) { records.set(key, String(value)); }
    },
    window: { addEventListener(name, callback) { listeners[name] = callback; } },
    catalogInitialLoadComplete: true,
    $(id) { return id === 'favoritesOnlyToggle' ? control : null; },
    render() { renderCount += 1; },
    showToast(message) { toasts.push(String(message)); },
    restoreCatalogPublicFiltersFromUrl() {}
  });
  vm.runInContext(`
    const SIREVYA_BROWSER_STORAGE_NAMESPACE = 'sandbox:';
    ${favoriteRuntime}
    globalThis.favoriteApi = {
      get key() { return SIREVYA_CATALOG_FAVORITES_KEY; },
      ids() { return [...favoriteProductIds]; },
      isCatalogFavorite,
      parseCatalogFavorites,
      toggleCatalogFavorite,
      toggleFavoriteFilter,
      get filterOnly() { return catalogFavoritesOnly; }
    };
  `, context);
  return {
    api: context.favoriteApi,
    control,
    records,
    listeners,
    toasts,
    get renderCount() { return renderCount; }
  };
}

const favoriteIds = runtime => JSON.parse(JSON.stringify(runtime.api.ids()));
const runtime = createFavoritesRuntime();
assert.equal(runtime.api.key, 'sandbox:sirevya_catalog_favorites_v1', 'the persisted key must be namespaced to Sandbox.');
assert.deepEqual(favoriteIds(runtime), [], 'the empty initial state has no personal favorites.');
assert.equal(runtime.api.parseCatalogFavorites('{broken').size, 0, 'malformed browser data fails closed.');
assert.deepEqual([...runtime.api.parseCatalogFavorites(JSON.stringify([' item-1 ', 'item-1', '', 'x\ny', 'item-2']))], ['item-1', 'item-2'],
  'saved ids are trimmed, deduplicated and stripped of empty/control-character values.');
assert.equal(runtime.api.parseCatalogFavorites(JSON.stringify(Array.from({ length: 510 }, (_, index) => `item-${index}`))).size, 500,
  'loading is bounded to the 500-item storage limit.');

let prevented = 0;
let propagationStopped = 0;
runtime.api.toggleCatalogFavorite({
  preventDefault() { prevented += 1; },
  stopPropagation() { propagationStopped += 1; }
}, { dataset: { favoriteId: 'product-1' } });
assert.deepEqual(favoriteIds(runtime), ['product-1'], 'the card action adds the selected product.');
assert.equal(runtime.api.isCatalogFavorite('product-1'), true);
assert.equal(runtime.records.get(runtime.api.key), '["product-1"]', 'the selection persists in Sandbox localStorage.');
assert.equal(runtime.control.innerHTML.includes('1'), true, 'the filter count updates after a save.');
assert.equal(prevented, 1, 'heart clicks do not open the product detail.');
assert.equal(propagationStopped, 1, 'heart clicks do not bubble to the card detail action.');
assert.equal(runtime.renderCount, 1, 'the catalog and editorial cards rerender after a save.');

runtime.api.toggleFavoriteFilter();
assert.equal(runtime.api.filterOnly, true, 'the customer can filter the catalog to saved items.');
assert.equal(runtime.control.attributes['aria-pressed'], 'true', 'the favorites filter exposes its pressed state.');
assert.equal(runtime.renderCount, 2, 'changing the favorites filter refreshes the catalog.');
runtime.api.toggleCatalogFavorite({ preventDefault() {}, stopPropagation() {} }, { dataset: { favoriteId: 'product-1' } });
assert.deepEqual(favoriteIds(runtime), [], 'the same heart removes an existing selection.');
assert.equal(runtime.api.filterOnly, false, 'the empty list cannot leave an active favorites-only filter.');
assert.equal(runtime.records.get(runtime.api.key), '[]', 'removal is persisted.');
assert.equal(runtime.renderCount, 3);

let storageRenders = runtime.renderCount;
runtime.listeners.storage({ key: runtime.api.key, newValue: '["product-2"]' });
assert.deepEqual(favoriteIds(runtime), ['product-2'], 'another tab can update the saved list.');
assert.equal(runtime.renderCount, storageRenders + 1, 'a storage event refreshes visible cards.');
storageRenders = runtime.renderCount;
runtime.listeners.storage({ key: 'unrelated-key', newValue: '[]' });
assert.equal(runtime.renderCount, storageRenders, 'unrelated browser storage does not rerender favorites.');
runtime.listeners.storage({ key: null, newValue: null });
assert.deepEqual(favoriteIds(runtime), [], 'a browser clear event resets only the in-memory favorites view.');
assert.equal(runtime.renderCount, storageRenders + 1);

const full = createFavoritesRuntime(JSON.stringify(Array.from({ length: 500 }, (_, index) => `item-${index}`)));
full.api.toggleCatalogFavorite({ preventDefault() {}, stopPropagation() {} }, { dataset: { favoriteId: 'overflow-item' } });
assert.equal(favoriteIds(full).length, 500, 'the 500-item limit blocks an overflow selection.');
assert.equal(full.api.isCatalogFavorite('overflow-item'), false);
assert.match(full.toasts.at(-1), /hasta 500 favoritos/);
assert.equal(full.renderCount, 0, 'a rejected selection does not produce a false successful rerender.');

assert.match(sandbox, /class="productFavoriteButton"[^>]*data-favorite-id=[\s\S]*?toggleCatalogFavorite\(event,this\)/,
  'commercial catalog cards connect their heart to the toggle handler.');
assert.match(homepage, /const favorite = typeof isCatalogFavorite === 'function' \? isCatalogFavorite\(product\?\.id\) : false/,
  'editorial card state reads the same sandbox-only personal list.');
assert.match(homepage, /class="homepage-favorite-button"[^>]*data-favorite-id=[\s\S]*?toggleCatalogFavorite\(event,this\)/,
  'editorial card hearts share the toggle handler without changing section membership.');
assert.doesNotMatch(production, /SIREVYA_CATALOG_FAVORITES_KEY|sirevya_catalog_favorites_v1|productFavoriteButton|favoritesOnlyToggle/,
  'Production does not read or write this Sandbox personal preference.');

console.log('PASS storefront_sandbox_favorites_runtime_regression: sandbox persistence, bounded storage, add/remove, filter, cross-tab sync, card interaction and Production isolation.');
