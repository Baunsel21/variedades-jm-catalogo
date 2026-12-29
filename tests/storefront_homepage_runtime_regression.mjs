import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const rendererSource = fs.readFileSync('sandbox/storefront-homepage.js', 'utf8');
const adminSource = fs.readFileSync('sandbox/_assets/_storefront-homepage-admin.js', 'utf8');
const storefrontCss = fs.readFileSync('sandbox/storefront-homepage.css', 'utf8');
new vm.Script(rendererSource, { filename: 'sandbox/storefront-homepage.js' });
new vm.Script(adminSource, { filename: 'sandbox/_assets/_storefront-homepage-admin.js' });

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = open; i < source.length; i += 1) {
    const char = source[i];
    const next = source[i + 1];
    if (lineComment) { if (char === '\n') lineComment = false; continue; }
    if (blockComment) { if (char === '*' && next === '/') { blockComment = false; i += 1; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = '';
      continue;
    }
    if (char === '/' && next === '/') { lineComment = true; i += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; i += 1; continue; }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`unclosed function ${name}`);
}

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

const products = [
  { id: 'product-a', name: 'Cadena Alba', image_url: 'https://images.example/alba.webp', stock: 4 },
  { id: 'product-b', name: 'Aretes Rubí', image_url: 'https://images.example/rubi.webp', stock: 2 },
  { id: 'product-c', name: 'Anillo Blush', image_url: 'https://images.example/blush.webp', stock: 3 },
  { id: 'product-unused', name: 'Producto no seleccionado', image_url: 'https://images.example/unused.webp', stock: 5 }
];

function createRenderer() {
  const parent = {};
  const notice = new Map();
  const region = {
    hidden: true,
    innerHTML: '',
    querySelectorAll() { return []; }
  };
  const bannerRegion = { hidden: true };
  const slider = {
    hidden: false, innerHTML: '', dataset: {},
    style: { setProperty() {} },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    contains() { return false; }
  };
  const nodes = new Map([
    ['storefrontHomepage', { hidden: true }],
    ['homepageBannerRegion', bannerRegion],
    ['homepageFeaturedCategories', { hidden: true }],
    ['homepageEditorialSections', region],
    ['homepageSlider', slider]
  ]);
  const intro = { prepend(item) { notice.set(item.id, item); } };
  nodes.set('inicio', intro);
  const win = {
    parent,
    location: { origin: 'https://store.example', search: '?editor-preview=1' },
    matchMedia: () => ({ matches: false }),
    setSirevyaOfficialHomepageVisibility() {}
  };
  const bodyClasses = new Set();
  const document = {
    body: { classList: { toggle(name, enabled) { enabled ? bodyClasses.add(name) : bodyClasses.delete(name); } } },
    getElementById(id) { return nodes.get(id) || notice.get(id) || null; },
    createElement(tag) {
      return { tagName: tag, setAttribute() {}, textContent: '', id: '', className: '' };
    }
  };
  const runtime = vm.runInNewContext(`(() => {
    const SECTION_KEYS = new Set(['best_sellers', 'promotions', 'discounts', 'special_offers']);
    const LINK_TYPES = new Set(['none', 'catalog', 'product', 'category', 'section', 'url']);
    const NON_COMMERCIAL_PRODUCT_CODES = new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002']);
    let homepageConfig = null;
    let homepagePreviewProducts = null;
    let connectedDraftConfig = null;
    let bannerMediaSignature = null;
    let bannerCopySignature = null;
    let bannerPresentationSignature = null;
    let bannerIntervalSignature = null;
    let bannerCatalogSignature = null;
    let activeBannerId = '';
    let categorySignature = null;
    let sectionSignature = null;
    let activeSlideIndex = 0;
    let autoplayTimer = 0;
    function html(value) { return esc(value); }
    ${extractFunction(rendererSource, 'safeHttpsUrl')}
    ${extractFunction(rendererSource, 'safeVideoUrl')}
    ${extractFunction(rendererSource, 'bannerCopyMarkup')}
    ${extractFunction(rendererSource, 'patchBannerCopy')}
    ${extractFunction(rendererSource, 'bannerMarkup')}
    ${extractFunction(rendererSource, 'renderBannerArea')}
    ${extractFunction(rendererSource, 'numericSortOrder')}
    ${extractFunction(rendererSource, 'sortRows')}
    ${extractFunction(rendererSource, 'normalizeConfig')}
    ${extractFunction(rendererSource, 'applyHomepageCtaStyle')}
    ${extractFunction(rendererSource, 'isCommercialHomepageProduct')}
    ${extractFunction(rendererSource, 'homepageCatalogProducts')}
    ${extractFunction(rendererSource, 'productById')}
    ${extractFunction(rendererSource, 'sectionProducts')}
    ${extractFunction(rendererSource, 'productCardData')}
    ${extractFunction(rendererSource, 'editorialProductPriceMarkup')}
    ${extractFunction(rendererSource, 'sectionCardMarkup')}
    ${extractFunction(rendererSource, 'bindHomepageImageFallbacks')}
    ${extractFunction(rendererSource, 'renderEditorialSections')}
    ${extractFunction(rendererSource, 'renderHomepage')}
    ${extractFunction(rendererSource, 'handleConnectedDraftMessage')}
    function node(id) { return document.getElementById(id); }
    function isSandboxStorefrontPage() { return true; }
    function isLocalHomepagePreview() { return false; }
    function productStockTotal(product) { return Number(product.stock); }
    function productImages(product) { return [product.image_url]; }
    function productPublicPriceMarkup() { return ''; }
    function productCommercialBadgeMarkup() { return ''; }
    function bannerActionMarkup() { return ''; }
    function applyBannerPresentation() {}
    function updateSlideState() {}
    function syncSliderFocusState() {}
    function observeSliderVisibility() {}
    function bindSlider() {}
    function syncAutoplay() {}
    function renderFeaturedCategories() {}
    function renderHomepagePreviewNotice() {}
    function hideHomepage() { throw new Error('unexpected hideHomepage'); }
    return {
      handle: handleConnectedDraftMessage,
      markup: () => node('homepageEditorialSections').innerHTML,
      isVisible: () => !node('homepageEditorialSections').hidden,
      rootVisible: () => !node('storefrontHomepage').hidden,
      heroMarkup: () => node('homepageSlider').innerHTML,
      notice: () => node('homepageConnectedDraftNotice'),
      config: () => homepageConfig
    };
  })()`, {
    document, window: win, URL, URLSearchParams, Number, String, Set, Map, Array,
    productos: products, esc, clearTimeout() {}
  });
  return { runtime, parent, win, bodyClasses };
}

const receiver = createRenderer();
const messages = [];
const adminWindow = { location: { origin: receiver.win.location.origin } };
const adminState = {
  localMode: false,
  loaded: true,
  dirty: false,
  revision: 0,
  catalogCategories: [],
  data: {
    version: 1,
    slide_interval_ms: 7000,
    banners: [{
      id: 'hero-1', title: 'Portada', subtitle: '',
      image_url: 'https://images.example/desktop.webp',
      mobile_image_url: 'https://images.example/mobile.webp',
      alt_text: 'Portada', button_label: '', link_type: 'none',
      active: true, sort_order: 0, media_type: 'image', video_url: ''
    }],
    categories: [],
    sections: [
      { key: 'best_sellers', title: 'Más vendidos', active: true, product_limit: 8, show_view_more: true, sort_order: 0, layout: 'rail', product_ids: ['product-a'] },
      { key: 'promotions', title: 'Promociones', active: true, product_limit: 8, show_view_more: false, sort_order: 1, layout: 'grid', product_ids: ['product-b'] },
      { key: 'favorites', title: 'Legacy', active: false, product_limit: 8, show_view_more: false, sort_order: 99, layout: 'rail', product_ids: [] },
      { key: 'special_offers', title: 'Ofertas especiales', active: true, product_limit: 8, show_view_more: true, sort_order: 2, layout: 'rail', product_ids: ['product-c'] }
    ]
  }
};
const previewFrame = {
  contentWindow: {
    postMessage(data, origin) { messages.push({ data: JSON.parse(JSON.stringify(data)), origin }); }
  }
};
const adminRuntime = vm.runInNewContext(`(() => {
  const VISIBLE_SECTION_KEYS = ['best_sellers', 'promotions', 'special_offers'];
  let lastConnectedPreviewSignature = '';
  ${extractFunction(adminSource, 'canonicalCategoryName')}
  ${extractFunction(adminSource, 'connectedPreviewCatalog')}
  ${extractFunction(adminSource, 'sendConnectedPreview')}
  ${extractFunction(adminSource, 'markDirty')}
  ${extractFunction(adminSource, 'parseProductIds')}
  ${extractFunction(adminSource, 'refreshDependentBannerCard')}
  ${extractFunction(adminSource, 'handleEditorInput')}
  ${extractFunction(adminSource, 'moveRow')}
  return { sendConnectedPreview, handleEditorInput, moveRow };
})()`, {
  state: adminState,
  previewFrame,
  window: adminWindow,
  JSON,
  Number,
  String,
  Set,
  Array,
  updateButtons() {},
  renderEditors() {}
});

function applyLatestPreview() {
  const message = messages.at(-1);
  assert.ok(message, 'admin should send a connected preview message');
  assert.equal(message.origin, receiver.win.location.origin, 'draft remains same-origin');
  receiver.runtime.handle({ source: receiver.parent, origin: message.origin, data: message.data });
}

adminRuntime.sendConnectedPreview();
applyLatestPreview();
assert.equal(receiver.runtime.isVisible(), true);
assert.equal(receiver.runtime.rootVisible(), true);
assert.match(receiver.runtime.heroMarkup(), /src="https:\/\/images\.example\/desktop\.webp"/);
assert.match(receiver.runtime.heroMarkup(), /srcset="https:\/\/images\.example\/mobile\.webp"/);
assert.deepEqual(Array.from(receiver.runtime.config().sections, section => section.key), ['best_sellers', 'promotions', 'special_offers']);
const initialMarkup = receiver.runtime.markup();
for (const [key, title, id, productName] of [
  ['best_sellers', 'Más vendidos', 'product-a', 'Cadena Alba'],
  ['promotions', 'Promociones', 'product-b', 'Aretes Rubí'],
  ['special_offers', 'Ofertas especiales', 'product-c', 'Anillo Blush']
]) {
  assert.ok(initialMarkup.includes(`id="homepage-section-${key}"`), `${key} should render`);
  assert.ok(initialMarkup.includes(`<h2>${title}</h2>`), `${key} configured title should render`);
  assert.ok(initialMarkup.includes(`data-home-product-id="${id}"`), `${key} should render its selected product`);
  assert.ok(initialMarkup.includes(productName), `${key} should render the selected product name`);
}
assert.ok(initialMarkup.indexOf('homepage-section-best_sellers') < initialMarkup.indexOf('homepage-section-promotions'));
assert.ok(initialMarkup.indexOf('homepage-section-promotions') < initialMarkup.indexOf('homepage-section-special_offers'));
assert.doesNotMatch(initialMarkup, /homepage-section-favorites|Producto no seleccionado|product-unused/,
  'legacy/inactive sections and unselected products must not leak into the storefront');
assert.match(receiver.runtime.notice().textContent, /todavía no está guardado en Sandbox/);

const titleInput = {
  tagName: 'INPUT', type: 'text', value: 'Selección de temporada',
  dataset: { collection: 'sections', index: '0', field: 'title' },
  closest() { return this; }
};
adminRuntime.handleEditorInput({ target: titleInput });
applyLatestPreview();
assert.ok(receiver.runtime.markup().includes('<h2>Selección de temporada</h2>'),
  'editing title should update the storefront DOM through the preview message, not just emit a message');

const mobileImageInput = {
  tagName: 'INPUT', type: 'text', value: 'https://images.example/mobile-revised.webp',
  dataset: { collection: 'banners', index: '0', field: 'mobile_image_url' },
  closest() { return this; }
};
adminRuntime.handleEditorInput({ target: mobileImageInput });
applyLatestPreview();
assert.ok(receiver.runtime.heroMarkup().includes('srcset="https://images.example/mobile-revised.webp"'),
  'editing the independent mobile hero image should update the rendered picture source');

const productSelect = {
  tagName: 'SELECT', type: 'select-multiple', multiple: true,
  selectedOptions: [{ value: 'product-unused' }],
  dataset: { collection: 'sections', index: '0', field: 'product_ids' },
  closest() { return this; }
};
adminRuntime.handleEditorInput({ target: productSelect });
applyLatestPreview();
assert.ok(receiver.runtime.markup().includes('data-home-product-id="product-unused"'),
  'changing the selected product IDs should change the rendered product card');
assert.ok(!receiver.runtime.markup().includes('data-home-product-id="product-a"'));

adminRuntime.moveRow('sections', 2, -1);
applyLatestPreview();
const reorderedMarkup = receiver.runtime.markup();
assert.ok(reorderedMarkup.indexOf('homepage-section-special_offers') < reorderedMarkup.indexOf('homepage-section-promotions'),
  'admin section ordering should flow into the rendered storefront order');

const visibilityInput = {
  tagName: 'INPUT', type: 'checkbox', checked: false,
  dataset: { collection: 'sections', index: '1', field: 'active' },
  closest() { return this; }
};
adminRuntime.handleEditorInput({ target: visibilityInput });
applyLatestPreview();
const hiddenMarkup = receiver.runtime.markup();
assert.ok(!hiddenMarkup.includes('homepage-section-promotions'), 'turning a section off should remove it from the storefront');
assert.ok(hiddenMarkup.includes('homepage-section-best_sellers'));
assert.ok(hiddenMarkup.includes('homepage-section-special_offers'));
assert.ok(messages.length >= 4, 'admin edits should continue sending in-memory draft updates');

const heroMarkup = vm.runInNewContext(`(() => {
  let homepageConfig = { banners: [{}] };
  function html(value) { return esc(value); }
  ${extractFunction(rendererSource, 'safeHttpsUrl')}
  ${extractFunction(rendererSource, 'safeVideoUrl')}
  ${extractFunction(rendererSource, 'bannerCopyMarkup')}
  ${extractFunction(rendererSource, 'bannerMarkup')}
  function isLocalHomepagePreview() { return false; }
  function bannerActionMarkup() { return ''; }
  return bannerMarkup;
})()`, {
  URL,
  window: { matchMedia: query => ({ matches: query === '(max-width: 760px)' }) },
  isLocalHomepagePreview() { return false; },
  esc
});
const desktopMobile = heroMarkup({
  title: 'Campaña', image_url: 'https://images.example/desktop.webp',
  mobile_image_url: 'https://images.example/mobile.webp', media_type: 'image'
}, 0, 1);
assert.match(desktopMobile, /<source media="\(max-width: 760px\)" srcset="https:\/\/images\.example\/mobile\.webp">/);
assert.match(desktopMobile, /<img[^>]+src="https:\/\/images\.example\/desktop\.webp"/);
const secondSlideMarkup = heroMarkup({
  title: 'Corsets para cada estilo.',
  image_url: 'https://images.example/desktop-second.webp',
  mobile_image_url: 'https://images.example/mobile-second.webp',
  media_type: 'image'
}, 1, 2);
assert.match(secondSlideMarkup, /loading="eager"/,
  'hidden carousel slides must preload on a cold visit instead of waiting until the 7-second transition');
assert.doesNotMatch(secondSlideMarkup, /loading="lazy"/);
assert.match(rendererSource, /function nextSlideMediaReady\(/,
  'autoplay must wait until the next image is ready before hiding the current slide');
assert.match(rendererSource, /function advanceWhenNextSlideReady\(/,
  'a slow network must not produce a blank carousel slide');
const mobileOnly = heroMarkup({
  title: 'Solo móvil disponible', image_url: 'javascript:alert(1)',
  mobile_image_url: 'https://images.example/mobile-only.webp', media_type: 'image'
}, 0, 1);
assert.match(mobileOnly, /<img[^>]+src="https:\/\/images\.example\/mobile-only\.webp"/,
  'a safe mobile image should also be used as a desktop fallback if the desktop source is absent or unsafe');
assert.doesNotMatch(mobileOnly, /javascript:/);
const safeVideo = heroMarkup({
  title: 'Video', image_url: 'https://images.example/poster.webp',
  mobile_image_url: 'https://images.example/mobile-poster.webp',
  media_type: 'video', video_url: 'https://media.example/campaign.webm'
}, 0, 1);
assert.match(safeVideo, /<video[^>]+poster="https:\/\/images\.example\/mobile-poster\.webp"/);
assert.match(safeVideo, /<source src="https:\/\/media\.example\/campaign\.webm" type="video\/webm">/);
const unsafeVideoFallback = heroMarkup({
  title: 'Fallback', image_url: 'https://images.example/safe.webp',
  media_type: 'video', video_url: 'https://media.example/campaign.mp4?redirect=1'
}, 0, 1);
assert.match(unsafeVideoFallback, /<img[^>]+src="https:\/\/images\.example\/safe\.webp"/,
  'unsafe video URL should be rejected while a validated static hero image remains available');
assert.doesNotMatch(unsafeVideoFallback, /<video|redirect=1/);
const unsafeHero = heroMarkup({
  title: 'Sin medio seguro', image_url: 'data:image/svg+xml,<svg>',
  mobile_image_url: '//evil.example/image.webp', media_type: 'video', video_url: 'javascript:alert(1)'
}, 0, 1);
assert.doesNotMatch(unsafeHero, /<picture|<video|javascript:|evil\.example/);

const fallbackBinder = vm.runInNewContext(`(${extractFunction(rendererSource, 'bindHomepageImageFallbacks')})`, {
  document: { createElement() { return { className: '', attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, textContent: '' }; } }
});
const listeners = {};
const heroImage = {
  dataset: { homepageFallback: 'hero' }, alt: 'Campaña segura', parentNode: {}, replacements: [],
  addEventListener(name, callback) { listeners[name] = callback; },
  replaceWith(node) { this.replacements.push(node); this.parentNode = null; }
};
fallbackBinder({ querySelectorAll: () => [heroImage] });
listeners.error();
listeners.error();
assert.equal(heroImage.replacements.length, 1, 'a failed image should use one accessible fallback');
assert.equal(heroImage.replacements[0].className, 'homepage-slide-image-fallback homepage-image-fallback');
assert.equal(heroImage.replacements[0].attributes.role, 'img');

assert.match(storefrontCss, /\.homepage-category-tile img\{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;/,
  'category photos should cover the complete category tile');
assert.match(storefrontCss, /\.homepage-category-image-fallback\{height:100%;min-height:100%;position:absolute;inset:0\}/,
  'missing category photos should fill the same tile area');
assert.match(storefrontCss, /\.homepage-slide-image,\.homepage-slide-video\{object-fit:var\(--home-desktop-fit,cover\);object-position:var\(--home-desktop-position,50% 50%\)\}/);

console.log('PASS storefront_homepage_runtime_regression: all active commercial blocks and selected products render; inactive blocks hide; admin title/product/order/visibility drafts update actual preview output; hero image/video URLs stay safe with mobile-only/static fallbacks; category photos fill their tiles.');
