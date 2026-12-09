import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = process.cwd();
const source = fs.readFileSync(path.join(root, 'sandbox', 'index.html'), 'utf8');
const adapter = fs.readFileSync(path.join(root, 'sandbox', 'storefront-live-catalog-adapter.js'), 'utf8');
const homepageSource = fs.readFileSync(path.join(root, 'sandbox', 'storefront-homepage.js'), 'utf8');
const priceModule = fs.readFileSync(path.join(root, 'sandbox', 'catalog-price-filter.js'), 'utf8');
const priceIntegration = fs.readFileSync(path.join(root, 'sandbox', 'catalog-price-filter-integration.js'), 'utf8');
const buildScript = fs.readFileSync(path.join(root, 'scripts', 'build_sandbox_commerce.mjs'), 'utf8');
const commercialCatalogSource = fs.readFileSync(path.join(root, 'storefront-commercial-catalog.js'), 'utf8');
const officialHomepageSource = fs.readFileSync(path.join(root, 'sirevya-official-homepage.js'), 'utf8');
const unifiedCss = fs.readFileSync(path.join(root, 'sandbox', 'storefront-unified-experience.css'), 'utf8');
const commerceCss = fs.readFileSync(path.join(root, 'sandbox', 'storefront-commerce-unified.css'), 'utf8');
const finishCss = fs.readFileSync(path.join(root, 'sandbox', 'storefront-experience-finish.css'), 'utf8');

assert.match(source, /get_public_catalog/);
assert.match(source, /SirevyaStorefrontLiveCatalogAdapter/);
assert.match(source, /catalogAdapter\.adaptRows\(base\.data\|\|\[\]\)/,
  'the existing public catalog RPC is passed through the schema adapter');
assert.match(source, /get_public_product_commercial_attributes/);
assert.match(source, /function productPromotionPrice\(/, 'server-backed promotion rendering remains in the commerce runtime');
assert.match(source, /function productMatchesCommercialFilters\(/, 'the existing commercial filter predicate remains the source of truth');
assert.match(source, /catalogProductMatchesAvailability\(p,catalogAvailabilityFilter\)/);
assert.match(source, /selectedCatalogColors/);
assert.match(source, /selectedCatalogSizes/);
assert.match(source, /function render\(/, 'the existing product renderer is retained');
assert.match(source, /function sendCart\(/, 'existing cart checkout handler is retained');
assert.match(source, /function confirmCheckout\(/, 'existing checkout handler is retained');
assert.match(source, /function payWithWompi\(/, 'the real Wompi handler is retained');
assert.match(source, /saveContraEntregaOrder\(/, 'contra-entrega remains in the existing commerce flow');
assert.match(source, /WOMPI_PUBLIC_KEY="pub_test_/);
assert.match(source, /wompi-create-checkout-sandbox/);
assert.match(source, /get_public_catalog/);
assert.match(source, /catalog-price-filter\.js/);
assert.match(source, /catalog-price-filter-integration\.js/);
assert.match(source, /storefront-commerce-unified\.css/);
assert.match(source, /href="\/sandbox\/storefront-experience-finish\.css"/);
assert.match(source, /src="\/sandbox\/storefront-back-to-top\.js"/);
assert.match(source, /href="\/sandbox\/storefront-unified-experience\.css"/,
  'the real Sandbox storefront loads the final design layer');
assert.ok(source.indexOf('storefront-unified-experience.css') > source.indexOf('storefront-commerce-unified.css'),
  'the final visual layer loads after the existing commerce styles');
assert.ok(source.indexOf('storefront-experience-finish.css') > source.indexOf('storefront-unified-experience.css'),
  'the recovered mobile/desktop finish loads last so it can override earlier presentation rules');
assert.match(commerceCss, /@import url\('\.\/storefront-experience-finish\.css'\);/,
  'the unified commerce stylesheet also resolves the selected visual finish');
assert.match(finishCss, /@media\s*\(max-width:\s*760px\)/);
for (const selector of ['#contactanos.footer', '#contactanos .footerFeature', '#orderSuccess.orderSuccess', '#orderSuccess .orderSuccessBox button']) {
  assert.ok(unifiedCss.includes(selector), 'the final design layer must cover ' + selector);
}
assert.match(unifiedCss, /@media\s*\(max-width:\s*760px\)/);
assert.match(unifiedCss, /prefers-reduced-motion:\s*reduce/);
assert.doesNotMatch(unifiedCss, /\bfetch\s*\(|\.rpc\s*\(|localStorage|sessionStorage/,
  'the visual stylesheet must not introduce storefront behavior or data access');
assert.match(homepageSource, /get_public_homepage_config/);
assert.match(homepageSource, /function renderHomepage\(/);
assert.match(homepageSource, /if \(!homepageConfig\) return hideHomepage\(\)/,
  'an empty/inactive live homepage configuration hides sections instead of inventing products');
assert.match(priceIntegration, /originalCommercialFilter\.call\(this, product\) && filter\.matches\(product\)/,
  'the COP filter composes with legacy commercial filters rather than replacing them');
assert.doesNotMatch(buildScript, /sandbox-preview\.sirevya-sandbox-preview\.pages\.dev/,
  'the live build is independent of the older offline demo host');
assert.match(buildScript, /'sirevya-official-homepage\.js'/,
  'the commercial build explicitly allowlists the official homepage runtime');
assert.match(buildScript, /'sirevya-official-finish\.css'/,
  'the commercial build explicitly allowlists the official Ruby/blush homepage styles');
assert.match(officialHomepageSource, /function renderHero\(products\)/);
assert.match(officialHomepageSource, /if \(!candidates\.length \|\| suppressHero\)/,
  'the official hero stays hidden until valid catalog products provide real images');
assert.match(officialHomepageSource, /setSirevyaOfficialHomepageVisibility/,
  'configured homepage banners/categories can suppress duplicate official sections');

const commercialCatalogContext = { window: {}, Set, Map, String, Array };
vm.runInNewContext(commercialCatalogSource, commercialCatalogContext);
const commercialCatalog = commercialCatalogContext.window.SirevyaCommercialCatalog;
assert.ok(commercialCatalog, 'commercial catalog helper mounts in the isolated Sandbox build');
const categoryFixtures = [
  { id: 'real-1', code: 'SKU-REAL-001', name: 'Corset real', category: 'Corsets', image_url: 'https://images.example/real.webp' },
  { id: 'test-1', code: 'SBX-WOMPI-001', name: 'Prueba Wompi', category: 'Sandbox', image_url: 'https://images.example/test-1.webp' },
  { id: 'test-2', code: ' sbx-wompi-002 ', name: 'Prueba Wompi 2', category: 'Sandbox', image_url: 'https://images.example/test-2.webp' }
];
assert.deepEqual(Array.from(commercialCatalog.products(categoryFixtures), product => product.id), ['real-1']);
assert.deepEqual(Array.from(commercialCatalog.categories(categoryFixtures)), ['Corsets'],
  'catalog-derived categories exclude the category supported only by Wompi test SKUs');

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
  appendChild(child) { child.parentNode = this; this.children.push(child); return child; }
  append(...children) { children.forEach(child => this.appendChild(child)); }
  replaceChildren(...children) {
    this.children.forEach(child => { child.parentNode = null; });
    this.children = [];
    children.forEach(child => this.appendChild(child));
  }
  prepend(child) { child.parentNode = this; this.children.unshift(child); }
  insertBefore(child, before) {
    const index = this.children.indexOf(before);
    child.parentNode = this;
    if (index < 0) this.children.push(child); else this.children.splice(index, 0, child);
    return child;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  addEventListener(name, callback) {
    if (!this.listeners.has(name)) this.listeners.set(name, []);
    this.listeners.get(name).push(callback);
  }
  dispatch(name, extra = {}) {
    for (const callback of this.listeners.get(name) || []) callback({ target: this, key: '', preventDefault() {}, ...extra });
  }
  scrollIntoView() {}
  remove() {
    const index = this.parentNode?.children?.indexOf(this) ?? -1;
    if (index >= 0) this.parentNode.children.splice(index, 1);
  }
}
const homepageRoots = new Map([
  ['sirevyaLiveHomepageHero', new FakeElement('section', null)],
  ['sirevyaCategoryShowcase', new FakeElement('section', null)],
  ['catalogo', new FakeElement('section', null)]
]);
const homepageDocument = {
  createElement(tagName) { return new FakeElement(tagName, homepageDocument); },
  createTextNode(text) { const node = new FakeElement('#text', homepageDocument); node.textContent = String(text); return node; },
  getElementById(id) { return homepageRoots.get(id) || null; }
};
homepageRoots.forEach(root => { root.ownerDocument = homepageDocument; });
const homepageWindow = { document: homepageDocument, selectCategory(name) { this.selectedCategory = name; } };
vm.runInNewContext(officialHomepageSource, {
  window: homepageWindow, document: homepageDocument, Map, Set, String, Object, Array, Number, Intl
});
const normalizedHomepageProducts = Array.from(commercialCatalog.products(categoryFixtures), product => ({
  id: product.id,
  name: product.name,
  category: product.category,
  price: '$42.000 COP',
  image: product.image_url
}));
homepageWindow.renderSirevyaOfficialHomepage(normalizedHomepageProducts);
const homepageHero = homepageRoots.get('sirevyaLiveHomepageHero');
const homepageCategories = homepageRoots.get('sirevyaCategoryShowcase');
assert.equal(homepageHero.hidden, false, 'real commercial products with images activate the official hero');
assert.equal(homepageCategories.hidden, false, 'real commercial catalog rows activate official category tiles');
assert.equal(homepageHero.children[0].children[1].children.length, 1,
  'the hero includes only the eligible commercial product; Wompi test SKUs never become tiles');
assert.match(homepageHero.children[0].children[1].children[0].children[0].src, /real\.webp$/);
assert.equal(homepageCategories.children[1].children.length, 1);
assert.equal(homepageCategories.children[1].children[0].children.at(-1).textContent, 'Corsets');
homepageWindow.setSirevyaOfficialHomepageVisibility({ hero: true, categories: true });
assert.equal(homepageHero.hidden, true, 'an active configured banner suppresses a duplicate official hero');
assert.equal(homepageCategories.hidden, true, 'configured featured categories suppress duplicate official category tiles');
homepageWindow.setSirevyaOfficialHomepageVisibility({ hero: false, categories: false });
assert.equal(homepageHero.hidden, false);
assert.equal(homepageCategories.hidden, false);
homepageWindow.renderSirevyaOfficialHomepage([]);
assert.equal(homepageHero.hidden, true, 'the official hero stays hidden when no approved products exist');
assert.equal(homepageCategories.hidden, true, 'the category showcase stays hidden when no commercial categories exist');

const document = {
  createElement(tagName) { return new FakeElement(tagName, document); },
  querySelector(selector) { return selector === 'meta[name="sirevya-environment"]' ? { content: 'sandbox' } : null; },
  getElementById(id) { return id === 'filterPanel' ? panel : null; }
};
const panel = new FakeElement('div', document);
const products = [
  { id: 'base', sale_price: 40000, active: true },
  { id: 'server-promo', sale_price: 90000, promo_price: 65000, active: true },
  { id: 'too-high', sale_price: 125000, active: true },
  { id: 'legacy-hidden', sale_price: 80000, active: false }
];
let visible = [];
let renders = 0;
const window = {
  document,
  console,
  productPublicUnitPrice(product) { return product.promo_price ?? product.sale_price; },
  productMatchesCommercialFilters(product) { return product.active === true; },
  render() { renders += 1; visible = products.filter(product => window.productMatchesCommercialFilters(product)); }
};
const runtime = { window, document, console, Intl, Number, String, Map, Set, WeakMap, Object, Array };
vm.runInNewContext(priceModule, runtime);
vm.runInNewContext(priceIntegration, runtime);
const mounted = window.__sirevyaPriceFilterIntegration?.mounted;
assert.ok(mounted, 'existing COP range filter mounts onto #filterPanel in the commercial page');
window.render();
assert.deepEqual(visible.map(product => product.id), ['base', 'server-promo', 'too-high']);
const fields = mounted.root.children[1];
const min = fields.children[0].children[1];
const max = fields.children[1].children[1];
min.value = '60000';
max.value = '70000';
min.dispatch('change');
assert.deepEqual(visible.map(product => product.id), ['server-promo'],
  'the COP filter sees the existing public promotional price while preserving the old active-product predicate');
assert.equal(renders, 2);

const previewOrigin = String(process.env.SIREVYA_COMMERCE_PREVIEW_ORIGIN || '');
assert.match(previewOrigin, /^https:\/\/\d+-[a-z0-9-]+\.us5\.manus\.computer$/);
const output = path.join(root, 'dist', 'sandbox-commerce');
const files = [];
function walk(directory, prefix = '') {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) walk(path.join(directory, entry.name), relative);
    else files.push(relative);
  }
}
assert.ok(fs.existsSync(path.join(output, 'index.html')), 'run the isolated commerce builder before this regression');
walk(output);
const expected = new Set([
  'index.html', 'storefront-commercial-catalog.js', 'storefront-live-catalog-adapter.js', 'storefront-homepage.js', 'storefront-homepage.css',
  'storefront-ruby.css', 'storefront-visual-polish.css', 'storefront-commerce-unified.css',
  'storefront-unified-experience.css', 'storefront-experience-finish.css', 'storefront-back-to-top.js',
  'catalog-price-filter.js', 'catalog-price-filter-integration.js', 'catalog-price-filter.css',
  'logo-sirevya-circular.webp', 'sirevya-official-homepage.js', 'sirevya-official-finish.css', 'preguntas-frecuentes.html', 'politica-privacidad.html',
  'cambios-devoluciones.html', 'assets/pwa/icon-192.png', 'assets/pwa/icon-512.png',
  'vendor/supabase.min.js', 'manifest.webmanifest', 'robots.txt', '_headers'
]);
assert.deepEqual(new Set(files), expected, 'only the allowlisted public storefront files are packaged');
assert.equal(files.length, expected.size, 'the allowlist contains no duplicate or additional file');
for (const file of files) {
  assert.doesNotMatch(file, /(^|\/)(admin|recovery|debug|tests?|functions|migrations|secrets?)(\/|$)/i);
  const extension = path.extname(file).toLowerCase();
  if (['.html', '.js', '.css', '.json', '.webmanifest', '.txt', '.xml', '.svg', '.md'].includes(extension)) {
    const text = fs.readFileSync(path.join(output, file), 'utf8');
    assert.doesNotMatch(text, /https?:\/\/sirevya\.com\.co|\/sandbox\/|hnlbbtnfmbnbkcgegufa|pub_prod_[a-z0-9_-]{8,}|sb_secret_[a-z0-9_-]{8,}|sk_live_[a-z0-9_-]{8,}|whsec_[a-z0-9_-]{8,}/i,
      `no Production origin, unrevised Sandbox route, or secret-like value in ${file}`);
  }
}
const builtIndex = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
const builtUnifiedCss = fs.readFileSync(path.join(output, 'storefront-unified-experience.css'), 'utf8');
assert.match(builtIndex, /id="sirevyaLiveHomepageHero"/);
assert.match(builtIndex, /id="sirevyaCategoryShowcase"/);
assert.match(builtIndex, /href=["']\/sirevya-official-finish\.css["']/);
assert.match(builtIndex, /src=["']\/storefront-commercial-catalog\.js["']/);
assert.match(builtIndex, /src=["']\/sirevya-official-homepage\.js["']/);
assert.ok(builtIndex.indexOf('sirevya-official-homepage.js') < builtIndex.indexOf('storefront-homepage.js'),
  'the official renderer loads before the configurable homepage runtime');
assert.match(builtIndex, /window\.SirevyaCommercialCatalog\.products\(productos\)\.map/,
  'the official hero receives only commercial products from the live Sandbox catalog');
assert.equal((builtIndex.match(/window\.SirevyaCommercialCatalog\.categories\(productos\)/g) || []).length, 6,
  'initial, refreshed, and configured promotional categories all use the same anti-SKU filter');
assert.ok(fs.readFileSync(path.join(output, 'sirevya-official-finish.css'), 'utf8').includes('.sirevya-home-hero'));
assert.match(builtIndex, /href=["']\/storefront-unified-experience\.css["']/,
  'the commercial build must load the shared Ruby/blush finish');
assert.match(builtIndex, /href=["']\/storefront-experience-finish\.css["']/,
  'the isolated commercial build must retain the finishing layer');
assert.match(builtIndex, /src=["']\/storefront-back-to-top\.js["']/,
  'the isolated commercial build must include the back-to-top control');
assert.ok(builtIndex.indexOf('storefront-unified-experience.css') > builtIndex.indexOf('storefront-commerce-unified.css'));
assert.ok(builtIndex.indexOf('storefront-experience-finish.css') > builtIndex.indexOf('storefront-unified-experience.css'));
assert.ok(builtUnifiedCss.includes('#contactanos.footer') && builtUnifiedCss.includes('#orderSuccess .orderSuccessBox'));
assert.match(builtIndex, new RegExp(`name="sirevya-commerce-preview-origin" content="${previewOrigin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
assert.match(builtIndex, /redirect-url/);
assert.match(builtIndex, /new URL\(window\.location\.pathname,window\.location\.origin\)/,
  'Wompi return URL is derived from the active preview origin, not the commercial domain');
assert.match(builtIndex, /https:\/\/xfrxvpzmderenmudegqt\.supabase\.co/);
assert.match(builtIndex, /connect-src[^;]*wss:\/\/xfrxvpzmderenmudegqt\.supabase\.co/,
  'the storefront can reach only the exact Sandbox Realtime websocket origin');
assert.doesNotMatch(builtIndex, /frame-ancestors/i,
  'frame-ancestors is emitted as an HTTP header because CSP meta elements ignore it');
assert.match(builtIndex, /https:\/\/checkout\.wompi\.co/);
assert.match(builtIndex, /https:\/\/sandbox\.wompi\.co/);
assert.match(builtIndex, /sirevya-images-sandbox\.variedadesjm99\.workers\.dev/);
assert.doesNotMatch(builtIndex, /connect-src[^;]*\*/i, 'CSP has no wildcard connect-source');
assert.doesNotMatch(builtIndex, /connect-src[^;]*cdn\.jsdelivr\.net/i, 'the pinned Supabase SDK is local in the commerce build');
assert.match(builtIndex, /\/vendor\/supabase\.min\.js/);
const builtHomepage = fs.readFileSync(path.join(output, 'storefront-homepage.js'), 'utf8');
assert.equal((builtHomepage.match(/const visualDemoRequested = false;/g) || []).length, 2);
assert.match(builtHomepage, /setSirevyaOfficialHomepageVisibility/);
assert.match(builtHomepage, /commercialCategoryNames\.has/,
  'configured category tiles are limited to active categories with commercial catalog products');
assert.doesNotMatch(builtHomepage, /Producto por vincular|Cadenas de cuerpo|homepage-demo-category-tile/,
  'connected build has no fake product/category demo renderer');
const headers = fs.readFileSync(path.join(output, '_headers'), 'utf8');
assert.match(headers, /Content-Security-Policy:/);
assert.match(headers, /connect-src 'self' https:\/\/xfrxvpzmderenmudegqt\.supabase\.co wss:\/\/xfrxvpzmderenmudegqt\.supabase\.co https:\/\/sandbox\.wompi\.co/);
assert.match(headers, /img-src 'self' data: blob: https:\/\/sirevya-images-sandbox\.variedadesjm99\.workers\.dev/);
assert.match(headers, /form-action 'self' https:\/\/checkout\.wompi\.co/);
assert.match(headers, /frame-ancestors 'none'/);
assert.doesNotMatch(headers, /Content-Security-Policy:[^\n]*\*|sirevya\.com\.co/);

mounted.destroy();
console.log('PASS sandbox_commerce_integration_regression: live public catalog/render hooks, homepage config gate, legacy COP/filter predicate, real checkout handlers, local pinned SDK, public-file allowlist, preview return gate and exact Sandbox CSP.');
