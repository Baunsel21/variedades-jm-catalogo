import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const script = fs.readFileSync('sandbox/storefront-back-to-top.js', 'utf8');
const css = fs.readFileSync('sandbox/storefront-experience-finish.css', 'utf8');
assert.match(css, /\.sirevya-back-to-top/,
  'the accessible control must have its responsive visual treatment');

const listeners = new Map();
const attributes = new Map();
const classValues = new Set();
const buttonListeners = new Map();
let removed = false;
const button = {
  className: '',
  classList: {
    toggle(name, enabled) {
      if (enabled) classValues.add(name);
      else classValues.delete(name);
    }
  },
  setAttribute(name, value) { attributes.set(name, String(value)); },
  addEventListener(name, callback) { buttonListeners.set(name, callback); },
  remove() { removed = true; }
};
const document = {
  readyState: 'complete',
  body: { scrollTop: 0, appendChild(node) { this.child = node; } },
  documentElement: { scrollTop: 0 },
  getElementById: () => null,
  createElement: tagName => {
    assert.equal(tagName, 'button');
    return button;
  }
};
const scrollCalls = [];
const window = {
  document,
  scrollY: 0,
  matchMedia: query => ({ matches: query === '(prefers-reduced-motion: reduce)' }),
  addEventListener(name, callback) { listeners.set(name, callback); },
  scrollTo: options => scrollCalls.push(options)
};

vm.runInNewContext(script, { window });
assert.equal(document.body.child, button, 'the control mounts in the document body');
assert.equal(button.type, 'button');
assert.equal(button.getAttribute, undefined);
assert.equal(attributes.get('aria-label'), 'Volver al inicio de la página');
assert.equal(attributes.get('aria-hidden'), 'true');
assert.equal(button.tabIndex, -1, 'the offscreen control is not keyboard-focusable');
assert.equal(classValues.has('is-visible'), false);

window.scrollY = 560;
listeners.get('scroll')();
assert.equal(classValues.has('is-visible'), true);
assert.equal(attributes.get('aria-hidden'), 'false');
assert.equal(button.tabIndex, 0, 'the visible control is keyboard-focusable');

buttonListeners.get('click')();
assert.deepEqual(JSON.parse(JSON.stringify(scrollCalls)), [
  { top: 0, left: 0, behavior: 'auto' }
], 'the control returns to the top without smooth motion when reduced motion is requested');

window.scrollY = 0;
listeners.get('scroll')();
assert.equal(classValues.has('is-visible'), false);
assert.equal(attributes.get('aria-hidden'), 'true');

window.__sirevyaBackToTop.destroy();
assert.equal(removed, true, 'the control can be removed during teardown');
assert.equal(window.__sirevyaBackToTop, undefined);

console.log('PASS storefront_back_to_top_regression: accessible scroll-triggered visibility, focus management, reduced motion, top navigation and teardown.');
