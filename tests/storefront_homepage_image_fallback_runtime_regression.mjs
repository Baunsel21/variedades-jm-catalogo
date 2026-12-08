import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync('sandbox/storefront-homepage.js', 'utf8');
const start = source.indexOf('function bindHomepageImageFallbacks(');
assert.notEqual(start, -1, 'homepage image fallback binder must exist');
const open = source.indexOf('{', start);
let depth = 0;
let end = -1;
for (let i = open; i < source.length; i += 1) {
  if (source[i] === '{') depth += 1;
  if (source[i] === '}') {
    depth -= 1;
    if (depth === 0) { end = i + 1; break; }
  }
}
assert.ok(end > start, 'homepage image fallback binder must be syntactically complete');
const fn = source.slice(start, end);

function createImage(kind, alt = 'Producto de prueba') {
  const listeners = {};
  const image = {
    dataset: { homepageFallback: kind },
    alt,
    parentNode: {},
    replacements: [],
    addEventListener(name, callback, options) {
      listeners[name] = { callback, options };
    },
    replaceWith(node) {
      this.replacements.push(node);
      this.parentNode = null;
    },
    fireError() { listeners.error?.callback({ type: 'error' }); },
    get errorOptions() { return listeners.error?.options; },
    get errorListener() { return listeners.error?.callback; }
  };
  return image;
}

function createDocument() {
  return {
    created: [],
    createElement(tag) {
      const node = {
        tag,
        attributes: {},
        className: '',
        textContent: '',
        setAttribute(name, value) { this.attributes[name] = String(value); }
      };
      this.created.push(node);
      return node;
    }
  };
}

for (const [kind, expectedClass] of [
  ['hero', 'homepage-slide-image-fallback'],
  ['category', 'homepage-category-image-fallback'],
  ['product', 'homepage-product-no-image']
]) {
  const image = createImage(kind, 'Foto de ' + kind);
  const root = { querySelectorAll: selector => selector === 'img[data-homepage-fallback]' ? [image] : [] };
  const document = createDocument();
  const bind = vm.runInNewContext(`(${fn})`, { document });
  bind(root);
  assert.equal(typeof image.errorListener, 'function', kind + ' image must receive an error listener');
  assert.equal(image.errorOptions?.once, true, kind + ' fallback listener must be one-shot');
  image.fireError();
  assert.equal(image.replacements.length, 1, kind + ' broken image must be replaced');
  const fallback = image.replacements[0];
  assert.equal(fallback.tag, 'span');
  assert.equal(fallback.className, expectedClass + ' homepage-image-fallback');
  assert.equal(fallback.attributes.role, 'img');
  assert.equal(fallback.attributes['aria-label'], 'Foto de ' + kind + ' (imagen no disponible)');
  assert.equal(fallback.textContent, 'Imagen no disponible');
  image.fireError();
  assert.equal(image.replacements.length, 1, kind + ' must not replace the same image twice');
}

const alreadyBound = createImage('product');
alreadyBound.dataset.homepageFallbackBound = 'true';
let queried = 0;
const boundRoot = { querySelectorAll: () => { queried += 1; return [alreadyBound]; } };
const boundDocument = createDocument();
vm.runInNewContext(`(${fn})`, { document: boundDocument })(boundRoot);
assert.equal(alreadyBound.errorListener, undefined, 'already-bound images must not receive duplicate listeners');
assert.equal(boundDocument.created.length, 0);

const detached = createImage('product');
detached.parentNode = null;
const detachedDocument = createDocument();
vm.runInNewContext(`(${fn})`, { document: detachedDocument })({
  querySelectorAll: () => [detached]
});
detached.fireError();
assert.equal(detached.replacements.length, 0, 'detached image nodes must not create orphan fallback elements');
assert.equal(detachedDocument.created.length, 0);

console.log('PASS storefront_homepage_image_fallback_runtime_regression: hero/category/product image errors create one accessible branded fallback; duplicate and detached events are ignored.');
