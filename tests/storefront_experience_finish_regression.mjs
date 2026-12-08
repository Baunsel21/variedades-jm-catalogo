import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = process.cwd();
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const css = read('sandbox/storefront-experience-finish.css');
const commerceCss = read('sandbox/storefront-commerce-unified.css');
const storefront = read('sandbox/index.html');
const homepage = read('sandbox/storefront-homepage.js');
const homepageAdmin = read('storefront-homepage-admin.js');
const builder = read('scripts/build_sandbox_commerce.mjs');
const runtimeSource = read('sandbox/storefront-back-to-top.js');

assert.match(commerceCss, /^@import url\('\.\/storefront-experience-finish\.css'\);/);
assert.match(storefront, /<script src="\/sandbox\/storefront-back-to-top\.js"><\/script>/);
assert.match(builder, /'sandbox\/storefront-experience-finish\.css'/);
assert.match(builder, /'sandbox\/storefront-back-to-top\.js'/);
assert.match(builder, /'storefront-experience-finish\.css'/);
assert.match(builder, /'storefront-back-to-top\.js'/);

for (const selector of [
  '.benefits', '.homepage-slider', '.homepage-slide-copy h2', '.categoryPanel',
  '.catalogSearchRow', '.filterPanel', '#grid .card', '.productDetailModal',
  '#cartBar .cartItems', '.checkoutBox', '.orderSuccessBox', '.footer',
  '.sirevya-back-to-top'
]) assert.ok(css.includes(selector), 'the finish layer must style ' + selector);

assert.match(css, /#cartBar \.cartItems \{[^}]*max-height: none !important;/,
  'the cart item list must be allowed to use the available drawer height');
assert.match(css, /\.filterPanel:not\(\[hidden\]\) \{/ ,
  'the finish layer must not override the native hidden state of the filter panel');
assert.match(css, /min-height: clamp\(455px, 122vw, 640px\)/,
  'the mobile hero must use the taller, full-bleed reference proportion');
assert.match(css, /#homepageFeaturedCategories[\s\S]*?#homepageCategoryTiles/,
  'featured category cards must remain directly below the homepage hero');
assert.match(css, /#favoritesOnlyToggle[\s\S]*?display: none !important/,
  'favorites controls must be removed from the customer-facing experience');
assert.doesNotMatch(storefront, /id="favoritesOnlyToggle"|class="productFavoriteButton"/,
  'the public catalog must not render favorite controls');
assert.match(homepageAdmin, /makeInput\('Título', row\.title/);
assert.match(homepageAdmin, /makeInput\('Subtítulo', row\.subtitle/);
assert.match(homepageAdmin, /makeInput\('URL de imagen móvil \/ poster móvil', row\.mobile_image_url/);
assert.match(homepageAdmin, /makeInput\('Nombre visible', row\.display_name/);
assert.match(homepageAdmin, /makeInput\('URL de imagen', row\.image_url/);
assert.match(homepageAdmin, /Subir imagen de categoría/);
assert.doesNotMatch(builder, /storefront-homepage-admin\.js/,
  'the private homepage editor must not be added to the public commerce package');
assert.doesNotMatch(homepage, /homepage-favorite-button|['"]favorites['"]/,
  'homepage product cards and editorial sections must not expose favorites');
assert.match(css, /@media \(max-width: 760px\)/);
assert.match(css, /@media \(max-width: 420px\)/);
assert.match(css, /prefers-reduced-motion: reduce/);
assert.match(css, /safe-area-inset-bottom/);
assert.match(css, /:focus-visible/);
assert.doesNotMatch(css, /@import\s+url\(['"]https?:/i, 'the layer must not load external stylesheets');
assert.doesNotMatch(runtimeSource, /\bfetch\s*\(|\.rpc\s*\(|localStorage|sessionStorage|wompi|checkout|addToCart/i,
  'the utility must not touch commerce data, payment, authentication or browser storage');

class FakeClassList {
  constructor() { this.values = new Set(); }
  toggle(name, force) {
    const enabled = force === undefined ? !this.values.has(name) : Boolean(force);
    if (enabled) this.values.add(name); else this.values.delete(name);
    return enabled;
  }
  contains(name) { return this.values.has(name); }
}
class FakeButton {
  constructor() {
    this.attributes = new Map();
    this.listeners = new Map();
    this.classList = new FakeClassList();
    this.tabIndex = 0;
    this.parentNode = null;
    this.id = '';
    this.type = '';
    this.className = '';
    this.textContent = '';
    this.title = '';
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  addEventListener(name, callback) {
    if (!this.listeners.has(name)) this.listeners.set(name, []);
    this.listeners.get(name).push(callback);
  }
  click() { for (const callback of this.listeners.get('click') || []) callback({ target: this }); }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(item => item !== this);
    this.parentNode = null;
  }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
}

function runRuntime({ reducedMotion = false } = {}) {
  const buttons = new Map();
  const windowListeners = new Map();
  const scrollCalls = [];
  const body = {
    children: [],
    appendChild(button) {
      button.parentNode = body;
      body.children.push(button);
      buttons.set(button.id, button);
      return button;
    }
  };
  const document = {
    readyState: 'complete',
    body,
    documentElement: { scrollTop: 0 },
    createElement(tag) { assert.equal(tag, 'button'); return new FakeButton(); },
    getElementById(id) { return buttons.get(id) || null; },
    addEventListener() {}
  };
  const window = {
    document,
    scrollY: 0,
    matchMedia() { return { matches: reducedMotion }; },
    addEventListener(name, callback) {
      if (!windowListeners.has(name)) windowListeners.set(name, []);
      windowListeners.get(name).push(callback);
    },
    scrollTo(value) { scrollCalls.push(value); }
  };
  const context = { window, document, console, Boolean, Number, Math, Object, Set };
  vm.runInNewContext(runtimeSource, context, { filename: 'storefront-back-to-top.js' });
  return { window, document, body, buttons, windowListeners, scrollCalls };
}

const normal = runRuntime();
assert.equal(normal.body.children.length, 1, 'the utility creates one control');
const button = normal.buttons.get('sirevyaBackToTop');
assert.ok(button);
assert.equal(button.getAttribute('aria-label'), 'Volver al inicio de la página');
assert.equal(button.getAttribute('aria-hidden'), 'true');
assert.equal(button.tabIndex, -1, 'a hidden control must leave the tab order');

normal.window.scrollY = 620;
for (const listener of normal.windowListeners.get('scroll') || []) listener();
assert.equal(button.classList.contains('is-visible'), true);
assert.equal(button.getAttribute('aria-hidden'), 'false');
assert.equal(button.tabIndex, 0, 'a visible control becomes keyboard accessible');

button.click();
assert.deepEqual(JSON.parse(JSON.stringify(normal.scrollCalls[0])), {
  top: 0, left: 0, behavior: 'smooth'
});

vm.runInNewContext(runtimeSource, {
  window: normal.window, document: normal.document, console, Boolean, Number, Math, Object, Set
});
assert.equal(normal.body.children.length, 1, 'reloading the module must not duplicate the control');

const reduced = runRuntime({ reducedMotion: true });
reduced.buttons.get('sirevyaBackToTop').click();
assert.equal(reduced.scrollCalls[0].behavior, 'auto', 'the utility respects reduced-motion preferences');

normal.window.__sirevyaBackToTop.destroy();
assert.equal(normal.body.children.length, 0, 'the utility exposes a clean teardown');
assert.equal(normal.window.__sirevyaBackToTop, undefined);

console.log('PASS storefront_experience_finish_regression: integrated Ruby/blush stylesheet, commerce build allowlist, mobile/safe-area/accessibility contracts, and idempotent back-to-top behavior with reduced-motion support.');
