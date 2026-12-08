import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const js = fs.readFileSync(new URL('../sandbox/storefront-homepage.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../sandbox/storefront-homepage.css', import.meta.url), 'utf8');

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.fail(`unclosed function ${name}`);
}

function element() {
  return {
    hidden: true,
    innerHTML: '',
    textContent: '',
    id: '',
    dataset: {},
    attributes: {},
    listeners: {},
    classList: { values: new Set(), add(value) { this.values.add(value); } },
    setAttribute(name, value) { this.attributes[name] = value; },
    insertBefore(child) { this.inserted = child; if (child?.id) elements[child.id] = child; },
    addEventListener(name, callback) { this.listeners[name] = callback; }
  };
}

const elements = {
  storefrontHomepage: element(),
  homepageBannerRegion: element(),
  homepageSlider: element(),
  homepageFeaturedCategories: element(),
  homepageEditorialSections: element(),
  homepageDemoStatus: element(),
  homepageFeaturedCategoriesTarget: element()
};
const bodyClasses = new Set();
let fallbackBindings = 0;
const sandboxDocument = {
  body: { classList: { add: value => bodyClasses.add(value) } },
  hidden: false,
  activeElement: null,
  querySelector(selector) {
    if (selector === 'meta[name="sirevya-environment"]') {
      return { getAttribute: name => name === 'content' ? 'sandbox' : null };
    }
    return null;
  },
  getElementById(id) { return elements[id] || null; },
  createElement() { return element(); }
};
const sandboxContext = vm.createContext({
  document: sandboxDocument,
  window: { location: { search: '?visual-demo=1' } },
  URL,
  Number,
  Math,
  html: value => String(value ?? '').replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]),
  node: id => elements[id] || null,
  bindHomepageImageFallbacks: root => { if (root === elements.homepageSlider) fallbackBindings += 1; },
  scrollToElementWithStickyOffset: () => {}
});
const renderDemo = vm.runInContext(`(() => {
  ${extractFunction(js, 'renderVisualDemoHomepage')}
  return renderVisualDemoHomepage;
})()`, sandboxContext);
assert.equal(renderDemo(), true, 'the isolated preview should render when all existing homepage containers are present');
assert.equal(elements.storefrontHomepage.hidden, false, 'the homepage root must become visible');
assert.equal(elements.storefrontHomepage.classList.values.has('homepage-visual-demo'), true);
assert.equal(bodyClasses.has('sirevya-homepage-demo-mode'), true, 'the visual preview must opt into its isolated shell');
assert.equal(fallbackBindings, 1, 'the generated Hero image must use the existing accessible fallback binding');
assert.equal(elements.homepageBannerRegion.hidden, false, 'the hero region must be visible');
assert.equal(elements.homepageFeaturedCategories.hidden, false, 'featured categories must be visible');
assert.equal(elements.homepageEditorialSections.hidden, false, 'editorial placeholders must be visible');
assert.match(elements.homepageSlider.innerHTML, /Tu estilo,/);
assert.match(elements.homepageSlider.innerHTML, /Explorar colecciones/);
assert.match(elements.homepageSlider.innerHTML, /\/sandbox\/assets\/homepage-demo-hero\.webp/);
assert.match(js, /bindHomepageImageFallbacks\(slider\)/, 'the generated hero asset must keep the existing accessible image fallback');
assert.equal(fs.existsSync(new URL('../sandbox/assets/homepage-demo-hero.webp', import.meta.url)), true,
  'the generated Sandbox hero asset must be present in the repository');
assert.match(elements.homepageFeaturedCategories.innerHTML, /Corsets/);
assert.match(elements.homepageFeaturedCategories.innerHTML, /Cinturillas/);
assert.match(elements.homepageFeaturedCategories.innerHTML, /Cadenas de cuerpo/);
assert.match(elements.homepageFeaturedCategories.innerHTML, /Camisones/);
assert.match(elements.homepageEditorialSections.innerHTML, /Más vendidos/);
assert.match(elements.homepageEditorialSections.innerHTML, /Promociones/);
assert.match(elements.homepageEditorialSections.innerHTML, /Ofertas especiales/);
assert.equal((elements.homepageEditorialSections.innerHTML.match(/homepage-demo-product-card/g) || []).length, 9,
  'the design preview must show card layout placeholders across the three editorial sections');
assert.match(elements.homepageEditorialSections.innerHTML, /Producto por vincular/);
assert.match(elements.homepageEditorialSections.innerHTML, /Precio pendiente del catálogo/);
assert.doesNotMatch(elements.homepageEditorialSections.innerHTML, /homepage-section-favorites/,
  'the personal favorites editorial region stays hidden until a shopper has real favorites');
const visibleMarkup = [
  elements.homepageSlider.innerHTML,
  elements.homepageFeaturedCategories.innerHTML,
  elements.homepageEditorialSections.innerHTML
].join(' ');
assert.match(visibleMarkup, /Vista de diseño|VISTA PREVIA|Por configurar/);
assert.doesNotMatch(visibleMarkup, /Pagar pedido|Agregar al carrito|Comprar ahora|checkout|addToCart|\$\s?\d/i,
  'the visual preview must not invent commercial prices or expose purchase actions');
assert.equal(typeof elements.storefrontHomepage.listeners.click, 'function',
  'category and anchor handlers are delegated from the preview root');
renderDemo();
assert.equal(elements.storefrontHomepage.classList.values.size, 1,
  're-rendering must not add duplicate root classes');
assert.equal(Object.keys(elements.storefrontHomepage.listeners).length, 1,
  're-rendering must not register duplicate event handlers');

let demoRenderCalls = 0;
let rpcCalls = 0;
const refreshDemo = vm.runInNewContext(`(() => {
  ${extractFunction(js, 'refreshStorefrontHomepage')}
  return refreshStorefrontHomepage;
})()`, {
  window: { location: { search: '?visual-demo=1' } },
  isSandboxStorefrontPage: () => true,
  renderVisualDemoHomepage: () => { demoRenderCalls += 1; },
  loadHomepageConfig: () => { rpcCalls += 1; },
  configPromise: null,
  homepageConfig: null,
  renderHomepage() {}
});
refreshDemo();
assert.equal(demoRenderCalls, 1, 'explicit visual-demo mode renders the local demo');
assert.equal(rpcCalls, 0, 'the local visual demo must not call Supabase or depend on persisted homepage content');
assert.match(js, /document\.addEventListener\('DOMContentLoaded',[\s\S]*?if \(visualDemoRequested\) \{\s*refreshStorefrontHomepage\(\);\s*return;/,
  'the visual demo must render on DOM ready even before the catalog has loaded');

let productionDemoCalls = 0;
let productionLoadCalls = 0;
const refreshProduction = vm.runInNewContext(`(() => {
  ${extractFunction(js, 'refreshStorefrontHomepage')}
  return refreshStorefrontHomepage;
})()`, {
  window: { location: { search: '?visual-demo=1' } },
  isSandboxStorefrontPage: () => false,
  renderVisualDemoHomepage: () => { productionDemoCalls += 1; },
  loadHomepageConfig: () => { productionLoadCalls += 1; return Promise.resolve(); },
  configPromise: null,
  homepageConfig: null,
  renderHomepage() {}
});
refreshProduction();
assert.equal(productionDemoCalls, 0, 'Production must never render the Sandbox visual demo');
assert.equal(productionLoadCalls, 1, 'Production continues through its existing homepage path');

assert.match(css, /\.homepage-visual-demo-notice/);
assert.match(css, /body\.sirevya-homepage-demo-mode #catalogo/);
assert.match(css, /body\.sirevya-homepage-demo-mode #grid/);
assert.match(css, /body\.sirevya-homepage-demo-mode \.cartTop/);
assert.match(css, /\.homepage-demo-slide/);
assert.match(css, /\.homepage-demo-category-grid/);
assert.match(css, /\.homepage-demo-editorial-placeholder/);
assert.match(css, /@media \(max-width: 760px\)/);
assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
assert.doesNotMatch(css, /position\s*:\s*fixed\s*;/,
  'the isolated demo must not add a fixed bottom navigation');

console.log('PASS storefront_homepage_visual_demo_regression: explicit Sandbox-only visual mode, complete non-commercial hero/category/editorial layout, no fake product prices or checkout actions, favorites hidden, mobile and reduced-motion styling, no Supabase call.');
