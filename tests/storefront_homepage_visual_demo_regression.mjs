import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const js = fs.readFileSync(new URL('../sandbox/storefront-homepage.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../sandbox/storefront-homepage.css', import.meta.url), 'utf8');
const referenceDemoCss = fs.readFileSync(new URL('../sandbox/storefront-reference-demo.css', import.meta.url), 'utf8');
const referenceDemoJs = fs.readFileSync(new URL('../sandbox/storefront-reference-demo.js', import.meta.url), 'utf8');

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

const demoCountCards = [{ hidden: false }, { hidden: true }, { hidden: false }, { hidden: false }];
const demoCountOutput = { textContent: '' };
let queriedDemoCardSelector = '';
const demoCountRoot = {
  querySelectorAll(selector) { queriedDemoCardSelector = selector; return demoCountCards; },
  querySelector(selector) { return selector === '[data-demo-toolbar-count]' ? demoCountOutput : null; }
};
const updateDemoCatalogCount = vm.runInNewContext(`(() => {
  ${extractFunction(referenceDemoJs, 'updateDemoCatalogCount')}
  return updateDemoCatalogCount;
})()`);
assert.equal(updateDemoCatalogCount(demoCountRoot), 3, 'the count includes only visible catalog DEMO products');
assert.equal(queriedDemoCardSelector, '.homepage-demo-catalog-product', 'editorial placeholder cards are excluded from the catalog count');
assert.equal(demoCountOutput.textContent, '3 productos DEMO visibles');

function makePreviewNode(tagName) {
  return {
    tagName,
    children: [],
    dataset: {},
    attributes: {},
    parentNode: null,
    setAttribute(name, value) { this.attributes[name] = value; },
    appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
    append(...children) { children.forEach(child => this.appendChild(child)); }
  };
}
const demoCategoryRegion = {
  parentNode: {},
  insertAdjacentElement(position, child) { this.inserted = { position, child }; }
};
const generatedDemoRoot = {
  querySelector(selector) {
    if (selector === '#homepageFeaturedCategories') return demoCategoryRegion;
    return null;
  }
};
const addPreviewDemoCatalog = vm.runInNewContext(`(() => {
  ${extractFunction(referenceDemoJs, 'addPreviewDemoCatalog')}
  return addPreviewDemoCatalog;
})()`, {
  document: { createElement: tagName => makePreviewNode(tagName) },
  hideUnlinkedDemoEditorialSections() {}
});
const generatedDemoSection = addPreviewDemoCatalog(generatedDemoRoot, {
  categories: [{ key: 'corsets', name: 'Corsets' }],
  products: [{ id: 'DEMO-TEST-1', category: 'corsets', image_slot: 0, name: 'Corset Rubí', price_cop: 89900 }]
});
const generatedDemoCard = generatedDemoSection.children[2].children[0];
const generatedDemoCopy = generatedDemoCard.children.find(child => child.className === 'homepage-demo-product-copy');
assert.equal(generatedDemoCard.dataset.demoProductCategoryName, 'Corsets', 'category remains available as filter metadata');
assert.deepEqual(generatedDemoCopy.children.map(child => child.tagName), ['strong', 'span'], 'product cards render only the name and price as copy');
assert.equal(generatedDemoCopy.children[0].textContent, 'Corset Rubí');
assert.equal(generatedDemoCopy.children[1].textContent, '$89.900 COP', 'the DEMO badge, rather than duplicate price text, labels synthetic products');
assert.equal(demoCategoryRegion.inserted.position, 'afterend');
assert.match(referenceDemoJs, /cardText\s*\+\s*' '\s*\+\s*categoryText/, 'search can still match a category that is no longer shown below the product name');
assert.match(referenceDemoJs, /function placePreviewContact\(root\)/, 'preview help is moved into the page flow instead of covering categories');
const categoryArrow = makePreviewNode('span');
const generatedCategoryLink = { children: [], replaceChildren(...children) { this.children = children; } };
const setDemoCategoryLink = vm.runInNewContext(`(() => {
  ${extractFunction(referenceDemoJs, 'setDemoCategoryLink')}
  return setDemoCategoryLink;
})()`, { document: { createElement: () => categoryArrow } });
setDemoCategoryLink(generatedCategoryLink);
assert.equal(generatedCategoryLink.children[0].textContent, '→', 'the reference category control retains a visible arrow');
assert.equal(categoryArrow.attributes['aria-hidden'], 'true', 'the decorative arrow stays hidden from assistive technology');

const editorialSections = [{ hidden: false }, { hidden: false }, { hidden: false }];
const editorialAttributes = {};
const editorialRegion = {
  hidden: false,
  querySelectorAll(selector) { assert.equal(selector, '[data-home-section]'); return editorialSections; },
  setAttribute(name, value) { editorialAttributes[name] = value; }
};
const editorialRoot = { querySelector(selector) { return selector === '#homepageEditorialSections' ? editorialRegion : null; } };
const hideUnlinkedDemoEditorialSections = vm.runInNewContext(`(() => {
  ${extractFunction(referenceDemoJs, 'hideUnlinkedDemoEditorialSections')}
  return hideUnlinkedDemoEditorialSections;
})()`);
hideUnlinkedDemoEditorialSections(editorialRoot);
assert.equal(editorialRegion.hidden, true, 'the unlinked editorial region is hidden in the offline fixture');
assert.ok(editorialSections.every(section => section.hidden), 'each unlinked editorial rail is hidden');
assert.equal(editorialAttributes['aria-hidden'], 'true');
assert.match(referenceDemoJs, /document\.addEventListener\('sirevya:offline-preview-rendered', apply\)/,
  'the reference enhancer reapplies after the offline homepage renderer runs');
assert.match(referenceDemoJs, /event\?\.type !== 'sirevya:offline-preview-rendered'/,
  'the reference enhancer only bypasses its duplicate-application guard for the explicit render event');

const favoriteDemoSearch = { value: 'vestido', addEventListener() {} };
const favoriteDemoCategorySelect = { value: 'bodys' };
const favoriteDemoStatus = { textContent: '' };
let favoriteCardScrolls = 0;
const favoriteDemoCard = { scrollIntoView() { favoriteCardScrolls += 1; } };
const favoriteDemoButton = { closest(selector) { return selector === '.homepage-demo-product-card' ? favoriteDemoCard : null; } };
const demoHeaderListeners = {};
const demoHeader = {
  innerHTML: '',
  querySelector(selector) { return selector === '#homepageDemoSearch' ? favoriteDemoSearch : null; },
  addEventListener(name, callback) { demoHeaderListeners[name] = callback; }
};
const favoriteDemoRoot = {
  dataset: { demoActiveCategory: 'bodys', demoFavoritesOnly: 'false' },
  querySelector(selector) {
    if (selector === '.homepage-demo-header') return null;
    if (selector === '#homepageVisualDemoNotice') return {};
    if (selector === '#homepageDemoSearch') return favoriteDemoSearch;
    if (selector === '[data-demo-toolbar-category]') return favoriteDemoCategorySelect;
    if (selector === '#homepageDemoStatus') return favoriteDemoStatus;
    if (selector === '.homepage-demo-product-card [data-demo-favorite][aria-pressed="true"]') return favoriteDemoButton;
    return null;
  },
  querySelectorAll(selector) { return selector === '[data-demo-favorite][aria-pressed="true"]' ? [favoriteDemoButton] : []; },
  insertBefore() {}
};
const addDemoHeader = vm.runInNewContext(`(() => {
  ${extractFunction(referenceDemoJs, 'addDemoHeader')}
  return addDemoHeader;
})()`, {
  document: { createElement: () => demoHeader },
  applyDemoFilters: () => ({ visibleCards: 1, visibleCategories: 4, term: '', activeCategory: '', favoritesOnly: true }),
  setDemoStatus: (root, message) => { root.querySelector('#homepageDemoStatus').textContent = message; },
  matchMedia: () => ({ matches: true })
});
addDemoHeader(favoriteDemoRoot);
demoHeaderListeners.click({ target: { closest: selector => selector === '[data-demo-header-favorites]' ? {} : null } });
assert.equal(favoriteDemoRoot.dataset.demoFavoritesOnly, 'true', 'the header toggles to favorites-only view');
assert.equal(favoriteDemoRoot.dataset.demoActiveCategory, '', 'favorites clear the active category filter');
assert.equal(favoriteDemoCategorySelect.value, '', 'the visible category selector also resets to All');
assert.equal(favoriteDemoSearch.value, '', 'favorites clear the search term');
assert.equal(favoriteCardScrolls, 1, 'the selected favorite is brought into view');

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
    if (selector === 'meta[name="sirevya-environment"]') return { getAttribute: name => name === 'content' ? 'sandbox' : null };
    if (selector === 'meta[name="sirevya-build-target"]') return { getAttribute: name => name === 'content' ? 'preview-offline' : null };
    if (selector === 'meta[name="robots"]') return { getAttribute: name => name === 'content' ? 'noindex,nofollow' : null };
    return null;
  },
  getElementById(id) { return elements[id] || null; },
  createElement() { return element(); }
};
const sandboxContext = vm.createContext({
  document: sandboxDocument,
  window: { location: { search: '' } },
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
const previewRenderEvents = [];
const refreshDemo = vm.runInNewContext(`(() => {
  ${extractFunction(js, 'refreshStorefrontHomepage')}
  return refreshStorefrontHomepage;
})()`, {
  window: { location: { search: '' } },
  isSandboxStorefrontPage: () => true,
  renderVisualDemoHomepage: () => { demoRenderCalls += 1; return true; },
  Event: class { constructor(type) { this.type = type; } },
  document: {
    querySelector: selector => selector === 'meta[name="sirevya-build-target"]' ? { getAttribute: () => 'preview-offline' } : null,
    dispatchEvent: event => previewRenderEvents.push(event.type)
  },
  loadHomepageConfig: () => { rpcCalls += 1; },
  configPromise: null,
  homepageConfig: null,
  renderHomepage() {}
});
refreshDemo();
assert.equal(demoRenderCalls, 1, 'the compiled offline Preview target renders the local demo without a URL parameter');
assert.deepEqual(previewRenderEvents, ['sirevya:offline-preview-rendered'], 'the renderer notifies the visual enhancer after rebuilding markup');
assert.equal(rpcCalls, 0, 'the local visual demo must not call Supabase or depend on persisted homepage content');
assert.match(js, /DOMContentLoaded',[\s\S]*?buildTarget === 'preview-offline'[\s\S]*?if \(visualDemoRequested\)/,
  'the visual demo must render on DOM ready only when the compiled Preview target is present');
assert.doesNotMatch(js, /visual-demo=1|query\.get\(['"]visual-demo['"]\)/,
  'a user-controlled URL parameter must not activate the visual demo');

let queryOnlyDemoCalls = 0;
let queryOnlyLoadCalls = 0;
const refreshQueryOnly = vm.runInNewContext(`(() => {
  ${extractFunction(js, 'refreshStorefrontHomepage')}
  return refreshStorefrontHomepage;
})()`, {
  window: { location: { search: '?visual-demo=1' } },
  document: { querySelector: () => null },
  isSandboxStorefrontPage: () => true,
  renderVisualDemoHomepage: () => { queryOnlyDemoCalls += 1; },
  loadHomepageConfig: () => { queryOnlyLoadCalls += 1; return Promise.resolve(); },
  configPromise: null,
  homepageConfig: null,
  renderHomepage() {}
});
refreshQueryOnly();
assert.equal(queryOnlyDemoCalls, 0, 'visual-demo=1 alone must not expose the offline catalog fixture');
assert.equal(queryOnlyLoadCalls, 1, 'without the compiled target, the normal Sandbox homepage path remains active');

let productionDemoCalls = 0;
let productionLoadCalls = 0;
const refreshProduction = vm.runInNewContext(`(() => {
  ${extractFunction(js, 'refreshStorefrontHomepage')}
  return refreshStorefrontHomepage;
})()`, {
  window: { location: { search: '?visual-demo=1' } },
  document: { querySelector: () => ({ getAttribute: () => 'preview-offline' }) },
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
assert.match(referenceDemoCss, /is-menu-open\s+\.homepage-demo-header\s*\{[^}]*z-index:\s*30/s,
  'the header stacking context stays above its open navigation panel');
assert.match(referenceDemoCss, /#homepageCategoryTiles\s*\{[^}]*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/s,
  'desktop categories use four equal columns');
assert.match(referenceDemoCss, /#homepageCategoryTiles\s+\.homepage-demo-category-tile\[data-home-demo-category-key="bodys"\]\s*\{[^}]*grid-column:\s*auto/s,
  'Bodys no longer stretches across a separate row');
assert.match(referenceDemoCss, /\.homepage-demo-contact-row\s+\.waHelpFloat\s*\{[^}]*position:\s*static\s*!important/s,
  'the visual-only help control remains in page flow in the Preview');
assert.match(referenceDemoCss, /homepage-demo-catalog-product\s+\.homepage-demo-product-copy\s+strong\s*\{[^}]*font-size:\s*12px/s,
  'desktop product names use readable type');
assert.match(referenceDemoCss, /homepage-demo-catalog-product\s+\.homepage-demo-product-price\s*\{[^}]*font-size:\s*11px/s,
  'desktop prices use readable type');
assert.match(referenceDemoCss, /@media\s*\(max-width:\s*760px\)[\s\S]*?#homepageCategoryTiles\s+\.homepage-demo-category-tile\s*\{[^}]*height:\s*118px/s,
  'mobile category cards have a consistent height');
assert.match(css, /\.homepage-demo-editorial-placeholder/);
assert.match(css, /@media \(max-width: 760px\)/);
assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
assert.doesNotMatch(css, /position\s*:\s*fixed\s*;/,
  'the isolated demo must not add a fixed bottom navigation');

console.log('PASS storefront_homepage_visual_demo_regression: compiled Sandbox Preview target only, query-param rejection, non-commercial hero/category/editorial layout, no fake prices or checkout, favorites hidden, responsive styling, no Supabase call in the demo.');
