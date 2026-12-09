import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const start = html.indexOf('let catalogLazyImageObserver=null;');
const end = html.indexOf('\n\nfunction categoryIcon(', start);
assert.ok(start >= 0 && end > start, 'catalog lazy-image helper boundaries must exist');
const helper = html.slice(start, end);

function makeImage(source) {
  return {
    dataset: { src: source },
    src: '',
    removed: [],
    setAttribute(name, value) { this[name] = value; },
    removeAttribute(name) { this.removed.push(name); delete this.dataset.src; },
  };
}

function makeContext(images) {
  const observers = [];
  class FakeIntersectionObserver {
    constructor(callback, options) {
      this.callback = callback;
      this.options = options;
      this.targets = new Set();
      this.unobserved = [];
      this.disconnected = false;
      observers.push(this);
    }
    observe(target) { this.targets.add(target); }
    unobserve(target) { this.targets.delete(target); this.unobserved.push(target); }
    disconnect() { this.disconnected = true; this.targets.clear(); }
  }
  const context = vm.createContext({
    window: { IntersectionObserver: FakeIntersectionObserver },
    IntersectionObserver: FakeIntersectionObserver,
    document: { querySelectorAll(selector) {
      assert.equal(selector, '#grid img[data-src]');
      return images.current;
    } },
  });
  vm.runInContext(helper, context, { filename: 'catalog-lazy-images.js' });
  return { context, images, observers };
}

const images = { current: [makeImage('/img/old-a.webp'), makeImage('/img/old-b.webp')] };
const runtime = makeContext(images);
runtime.context.activateCatalogLazyImages();
assert.equal(runtime.observers.length, 1);
const oldObserver = runtime.observers[0];
const detachedImages = [...images.current];
assert.equal(oldObserver.targets.size, 2);
assert.equal(oldObserver.disconnected, false);

// A search/filter render replaces the grid. The old observer must release detached nodes.
images.current = [makeImage('/img/new.webp')];
runtime.context.activateCatalogLazyImages();
assert.equal(oldObserver.disconnected, true, 'previous observer must disconnect on rerender');
assert.equal(oldObserver.targets.size, 0, 'detached card images must no longer be retained');
oldObserver.callback(detachedImages.map(target => ({ isIntersecting: true, target })), oldObserver);
assert.deepEqual(detachedImages.map(image => image.src), ['', ''],
  'a late callback from a disconnected observer must not load detached product images');
assert.equal(runtime.observers.length, 2);
const activeObserver = runtime.observers[1];
assert.equal(activeObserver.targets.size, 1);
const currentImage = images.current[0];
activeObserver.callback([{ isIntersecting: true, target: currentImage }], activeObserver);
assert.equal(currentImage.src, '/img/new.webp', 'visible image must load from data-src');
assert.ok(currentImage.removed.includes('data-src'));
assert.ok(activeObserver.unobserved.includes(currentImage));
assert.equal(activeObserver.disconnected, true, 'observer must disconnect after its final image loads');
assert.equal(vm.runInContext('catalogLazyImageObserver', runtime.context), null);

// A later empty render also releases the current observer.
images.current = [makeImage('/img/final.webp')];
runtime.context.activateCatalogLazyImages();
const finalObserver = runtime.observers[2];
images.current = [];
runtime.context.activateCatalogLazyImages();
assert.equal(finalObserver.disconnected, true, 'observer must disconnect when the grid has no lazy images');

// Browsers without IntersectionObserver must still load every image immediately.
const fallbackImages = [makeImage('/img/fallback-a.webp'), makeImage('/img/fallback-b.webp')];
const fallbackContext = vm.createContext({
  window: {},
  document: { querySelectorAll() { return fallbackImages; } },
});
vm.runInContext(helper, fallbackContext, { filename: 'catalog-lazy-images-fallback.js' });
fallbackContext.activateCatalogLazyImages();
assert.deepEqual(fallbackImages.map(image => image.src), ['/img/fallback-a.webp', '/img/fallback-b.webp']);
assert.ok(fallbackImages.every(image => image.removed.includes('data-src')));

console.log('PASS catalog_lazy_image_observer_lifecycle_regression: rerenders release detached nodes; observers disconnect when complete/empty; no-IntersectionObserver fallback still loads all catalog images.');
