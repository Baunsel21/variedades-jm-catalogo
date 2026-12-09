import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const html = fs.readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const js = fs.readFileSync(new URL('../sandbox/storefront-homepage.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../sandbox/storefront-homepage.css', import.meta.url), 'utf8');
const adminEditor = fs.readFileSync(new URL('../storefront-homepage-admin.js', import.meta.url), 'utf8');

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

let retryRpcCalls = 0;
const retryResult = await vm.runInNewContext(`(async () => {
  let homepageConfig = null;
  let configPromise = null;
  let renderCount = 0;
  let hideCount = 0;
  function normalizeConfig(value) { return value && value.version === 1 ? value : null; }
  function renderHomepage() { renderCount += 1; }
  function hideHomepage() { hideCount += 1; }
  ${extractFunction(js, 'isSandboxStorefrontPage')}
  async ${extractFunction(js, 'loadHomepageConfig')}
  ${extractFunction(js, 'refreshStorefrontHomepage')}
  refreshStorefrontHomepage();
  await configPromise;
  refreshStorefrontHomepage();
  await configPromise;
  return { renderCount, hideCount, homepageConfig };
})()`, {
  sb: {
    rpc: async () => {
      retryRpcCalls += 1;
      if (retryRpcCalls === 1) return { data: null, error: new Error('transient RPC failure') };
      return { data: { version: 1, banners: [], categories: [], sections: [] }, error: null };
    }
  },
  document: {
    querySelector: selector => selector === 'meta[name="sirevya-environment"]'
      ? { getAttribute: name => name === 'content' ? 'sandbox' : null }
      : null,
    getElementById: () => null
  },
  window: {}
});
assert.equal(retryRpcCalls, 2, 'a transient homepage RPC failure can be retried without reloading');
assert.equal(retryResult.hideCount, 1, 'the failed first request hides the new homepage sections');
assert.equal(retryResult.renderCount, 1, 'a successful retry renders the recovered homepage config');
assert.equal(retryResult.homepageConfig.version, 1, 'the retry stores the recovered public config');

const productionLoad = await vm.runInNewContext(`(async () => {
  let homepageConfig = null;
  let configPromise = null;
  let hideCount = 0;
  function normalizeConfig(value) { return value && value.version === 1 ? value : null; }
  function renderHomepage() {}
  function hideHomepage() { hideCount += 1; }
  ${extractFunction(js, 'isSandboxStorefrontPage')}
  async ${extractFunction(js, 'loadHomepageConfig')}
  await loadHomepageConfig();
  return { hideCount, homepageConfig, configPromise };
})()`, {
  document: {
    querySelector: selector => selector === 'meta[name="sirevya-environment"]'
      ? { getAttribute: name => name === 'content' ? 'production' : null }
      : null,
    getElementById: () => null
  },
  sb: { rpc: async () => { throw new Error('Production RPC must never be called'); } },
  window: {}
});
assert.equal(productionLoad.hideCount, 1,
  'the public homepage must stay hidden when the page is not explicitly marked Sandbox');
assert.equal(productionLoad.homepageConfig, null,
  'Production must never receive or reuse a Sandbox homepage config');

let retryVisibleCalls = 0;
const retryVisible = vm.runInNewContext(`(${extractFunction(js, 'retryHomepageConfigIfNeeded')})`, {
  catalogInitialLoadComplete: true,
  document: { hidden: false },
  homepageConfig: null,
  configPromise: null,
  refreshStorefrontHomepage: () => { retryVisibleCalls += 1; }
});
retryVisible();
assert.equal(retryVisibleCalls, 1,
  'a completed catalog can retry the homepage after connectivity or page return');
let retryPendingCalls = 0;
vm.runInNewContext(`(${extractFunction(js, 'retryHomepageConfigIfNeeded')})()`, {
  catalogInitialLoadComplete: true, document: { hidden: false },
  homepageConfig: null, configPromise: Promise.resolve(),
  refreshStorefrontHomepage: () => { retryPendingCalls += 1; }
});
assert.equal(retryPendingCalls, 0, 'a pending homepage request must not be duplicated');
vm.runInNewContext(`(${extractFunction(js, 'retryHomepageConfigIfNeeded')})()`, {
  catalogInitialLoadComplete: true, document: { hidden: true },
  homepageConfig: null, configPromise: null,
  refreshStorefrontHomepage: () => { retryPendingCalls += 1; }
});
assert.equal(retryPendingCalls, 0, 'a hidden tab must not start a new homepage request');
vm.runInNewContext(`(${extractFunction(js, 'retryHomepageConfigIfNeeded')})()`, {
  catalogInitialLoadComplete: false, document: { hidden: false },
  homepageConfig: null, configPromise: null,
  refreshStorefrontHomepage: () => { retryPendingCalls += 1; }
});
assert.equal(retryPendingCalls, 0, 'a homepage retry must wait for the public catalog to finish loading');





assert.match(js, /data-homepage-fallback="hero"/, 'Hero images opt into graceful load-failure handling');
assert.match(js, /data-homepage-fallback="category"/, 'category images opt into graceful load-failure handling');
assert.match(js, /data-homepage-fallback="product"/, 'product images opt into graceful load-failure handling');
assert.match(js, /homepage-category-image-fallback/, 'categories without a photo show a visible placeholder');
assert.match(js, /Fotografía pendiente:/, 'products without a photo have an accessible pending state');

const homeMarkup = html.indexOf('id="storefrontHomepage"');
const catalogMarkup = html.indexOf('id="catalogo"');
assert.ok(homeMarkup >= 0 && catalogMarkup > homeMarkup, 'dynamic homepage markup is placed before the existing catalog');
assert.equal((html.match(/id="storefrontHomepage"/g) || []).length, 1, 'the new homepage root is unique');
assert.match(html, /href="\/sandbox\/storefront-homepage\.css"/);
assert.match(html, /src="\/sandbox\/storefront-homepage\.js"/);
assert.match(html, /id="homepageSlider"/);
assert.match(html, /id="homepageCategoryTiles"/);
assert.match(html, /id="homepageEditorialSections"/);
assert.match(html, /id="cartBar"/);
assert.match(html, /id="search"/);
assert.match(html, /class="[^"]*\bcartTop\b/);
assert.match(html, /window\.refreshStorefrontHomepage==='function'\)window\.refreshStorefrontHomepage\(\)/,
  'homepage refresh is called from the existing catalog render path');

const rpcCalls = [...js.matchAll(/\bsb\.rpc\s*\(/g)];
assert.equal(rpcCalls.length, 1, 'the homepage module makes one public RPC call site');
assert.match(js, /sb\.rpc\('get_public_homepage_config'\)/, 'public config is fetched only through the specified RPC');
assert.doesNotMatch(js, /\bsb\.from\s*\(|\bfetch\s*\(/, 'the module has no direct table or HTTP fetch fallback');
assert.match(js, /value\.version !== 1/);
assert.match(js, /Array\.isArray\(value\.banners\).*Array\.isArray\(value\.categories\).*Array\.isArray\(value\.sections\)/);
assert.match(js, /catch \(_\) \{\s+homepageConfig = null;\s+hideHomepage\(\);/,
  'missing or failed RPC data hides all new homepage sections');
assert.match(js, /if \(!isSandboxStorefrontPage\(\)\) throw new Error\(/,
  'the public homepage must not call the Sandbox RPC without an explicit Sandbox page marker');
assert.match(html, /<meta name="sirevya-environment" content="sandbox">/,
  'the Sandbox storefront must explicitly identify its environment');
assert.match(js, /configPromise = loadHomepageConfig\(\)/, 'the config request promise is cached and not reissued on searches');
assert.match(js, /window\.addEventListener\('online', retryHomepageConfigIfNeeded\)/,
  'a restored network connection must retry a previously failed homepage config');
assert.match(js, /window\.addEventListener\('pageshow', retryHomepageConfigIfNeeded\)/,
  'returning to the page must retry a previously failed homepage config');
assert.match(js, /document\.addEventListener\('visibilitychange', \(\) => \{[\s\S]*?retryHomepageConfigIfNeeded\(\)/,
  'returning to a visible tab must retry a failed homepage config');


assert.match(js, /value\.banners\.filter\(\(row\) => row && typeof row === 'object' && row\.active === true/);
assert.match(js, /value\.categories\.filter\(\(row\) => row && typeof row === 'object' && row\.active === true/);
assert.match(js, /category\.active === true && category\.is_featured === true/);
assert.match(js, /const SECTION_KEYS = new Set\(\['best_sellers', 'promotions', 'favorites', 'special_offers'\]\)/,
  'the public catalog accepts an explicitly configured editorial Favorites section');
assert.match(adminEditor, /const SECTION_KEYS = Object\.freeze\(\['best_sellers', 'promotions', 'favorites', 'special_offers'\]\)/,
  'the authenticated private editor and public storefront share the four-section configuration contract');
const publicSectionKeys = ['best_sellers', 'promotions', 'favorites', 'special_offers'];
const normalizePublicHomepageConfig = vm.runInNewContext(`(${extractFunction(js, 'normalizeConfig')})`, {
  SECTION_KEYS: new Set(publicSectionKeys),
  LINK_TYPES: new Set(['none', 'catalog', 'product', 'category', 'section', 'url']),
  sortRows: rows => [...rows].sort((left, right) => (Number(left?.sort_order) || 0) - (Number(right?.sort_order) || 0))
});
const configuredFavorites = normalizePublicHomepageConfig({
  version: 1, slide_interval_ms: 7000, banners: [], categories: [],
  sections: [
    { key: 'favorites', title: 'Favoritos', active: true, product_limit: 4, show_view_more: true, sort_order: 2, layout: 'rail', product_ids: [] },
    { key: 'best_sellers', title: 'Más vendidos', active: false, product_limit: 4, show_view_more: true, sort_order: 0, layout: 'rail', product_ids: [] }
  ]
});
assert.equal(configuredFavorites.sections.length, 1, 'only the active editorial section is kept');
assert.equal(configuredFavorites.sections[0].key, 'favorites',
  'the opt-in Favorites section is kept only when the administrator activates it');
assert.equal(normalizePublicHomepageConfig({
  version: 1, slide_interval_ms: 7000, banners: [], categories: [],
  sections: [{ ...configuredFavorites.sections[0], active: false }]
}).sections.length, 0, 'Favorites stays hidden in the default/inactive configuration');
assert.match(js, /value\.sections\.filter\(\(row\) => row && typeof row === 'object' && row\.active === true/);
assert.match(js, /section\.active === true && SECTION_KEYS\.has\(section\.key\)/);
assert.match(js, /String\(section\.title \?\? ''\)\.trim\(\)/);
assert.match(js, /html\(section\.title\)/, 'editorial headings come from the config title');
assert.match(js, /section\.product_ids/);
assert.match(js, /productById\(key\)/);
assert.match(js, /!Number\.isSafeInteger\(stock\) \|\| stock <= 0/, 'public sections require a finite safe positive integer stock count');
assert.match(js, /productImages\(product\)/, 'editorial cards use the current public product image helper');
assert.match(js, /productPublicPriceMarkup\(product\)/, 'editorial cards use the existing current price helper');
assert.match(js, /productCommercialBadgeMarkup\(product\)/, 'editorial cards use existing truthful commercial badges');
assert.match(js, /if \(signature === sectionSignature\) return;/,
  'unchanged product references do not regenerate editorial sections during search renders');
assert.match(js, /section\.show_view_more === true/);
assert.match(js, /button\.dataset\.homeViewMore === 'best_sellers'/);
assert.match(js, /sort\.value = 'best_selling'/);

assert.doesNotMatch(js, /\b(?:productIds|featuredProducts|homepageProducts)\s*=\s*\[/i,
  'no hardcoded product list is shipped in the public module');
assert.doesNotMatch(js, /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i,
  'no product UUID is embedded in the public module');
assert.match(js, /openProductDetail\(card\.dataset\.homeProductId, event\)/,
  'homepage cards reuse the existing product-detail flow');
assert.match(js, /selectCategory\(button\.dataset\.homeCategory\)/,
  'featured category tiles reuse the existing category selection flow');
assert.match(js, /typeof selectCategory === 'function'\) selectCategory\(button\.dataset\.homeCategory\)/);
assert.doesNotMatch(js, /addToCart|toggleCart|sendCart|checkout|addOrder|cartButton/i,
  'homepage product cards contain no cart or checkout actions');
assert.match(js, /const favorite = typeof isCatalogFavorite === 'function' \? isCatalogFavorite\(product\?\.id\) : false/,
  'editorial cards reflect the Sandbox shopper favorites state.');
assert.match(js, /class="homepage-favorite-button"[^>]*data-favorite-id=[\s\S]*?toggleCatalogFavorite\(event,this\)/,
  'homepage hearts use the shared local favorites action without adding a purchase button.');
const sectionProductsSource = extractFunction(js, 'sectionProducts');
assert.match(sectionProductsSource, /for \(const id of section\.product_ids\)/,
  'editorial section membership remains explicitly configured by the administrator');
assert.match(sectionProductsSource, /!isCommercialHomepageProduct\(product\)/,
  'public editorial sections must skip the Wompi Sandbox test products even if a stale config references them');
assert.doesNotMatch(sectionProductsSource, /favoriteProductIds|isCatalogFavorite|catalogFavoritesOnly/,
  'the editorial Favorites section remains independent from the shopper personal-favorites list');
const homepageTestProducts = [
  { id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', code: 'SBX-WOMPI-001', name: 'Producto Sandbox A' },
  { id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002', code: 'SBX-WOMPI-002', name: 'Producto Sandbox B' },
  { id: '11111111-1111-4111-8111-111111111111', code: 'SKU-REAL-001', name: 'Producto real' }
];
const publicCommercialProductGuard = vm.runInNewContext(`(${extractFunction(js, 'isCommercialHomepageProduct')})`, {
  NON_COMMERCIAL_PRODUCT_CODES: new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002'])
});
const publicSectionProducts = vm.runInNewContext(`(${sectionProductsSource})`, {
  productById: id => homepageTestProducts.find(product => product.id === String(id)) || null,
  isCommercialHomepageProduct: publicCommercialProductGuard,
  productStockTotal: () => 3
});
assert.equal(publicSectionProducts(configuredFavorites.sections[0]).length, 0,
  'an active Favorites section with no administrator-selected product IDs must remain empty');
assert.equal(publicSectionProducts({ ...configuredFavorites.sections[0], product_ids: [homepageTestProducts[2].id] })[0]?.id,
  homepageTestProducts[2].id,
  'an active Favorites section renders only the real in-stock product explicitly selected by the administrator');
assert.deepEqual(JSON.parse(JSON.stringify(publicSectionProducts({
  product_ids: homepageTestProducts.map(product => product.id), product_limit: 8
}).map(product => product.id))), [homepageTestProducts[2].id],
  'public sections must render the real catalog item only, never either Wompi test SKU');
const stockAvailability = [
  { value: 3, visible: true },
  { value: 0, visible: false },
  { value: -1, visible: false },
  { value: Number.NaN, visible: false },
  { value: Number.POSITIVE_INFINITY, visible: false },
  { value: 1.5, visible: false },
  { value: undefined, visible: false },
  { value: '3', visible: false }
];
for (const scenario of stockAvailability) {
  const selectedWithStock = vm.runInNewContext(`(${sectionProductsSource})`, {
    productById: () => homepageTestProducts[2],
    isCommercialHomepageProduct: () => true,
    productStockTotal: () => scenario.value,
    Number
  })({ product_ids: [homepageTestProducts[2].id], product_limit: 8 });
  assert.equal(selectedWithStock.length === 1, scenario.visible,
    `homepage stock must fail closed for stock value ${String(scenario.value)}`);
}

const publicBannerAction = vm.runInNewContext(`(${extractFunction(js, 'bannerAction')})`, {
  homepageConfig: { sections: [{ key: 'favorites', active: true, title: 'Favoritos', layout: 'rail', product_ids: [homepageTestProducts[2].id] }] },
  productById: id => homepageTestProducts.find(product => product.id === String(id)) || null,
  isCommercialHomepageProduct: publicCommercialProductGuard,
  SECTION_KEYS: new Set(publicSectionKeys),
  sectionProducts: section => section.product_ids.length ? [homepageTestProducts[2]] : []
});
assert.equal(publicBannerAction({ link_type: 'product', link_product_id: homepageTestProducts[0].id }), null,
  'public banners must not expose a Wompi test SKU as a commercial destination');
assert.deepEqual(JSON.parse(JSON.stringify(publicBannerAction({ link_type: 'product', link_product_id: homepageTestProducts[2].id }))),
  { type: 'product', id: homepageTestProducts[2].id }, 'a real catalog product remains a valid banner destination');
assert.deepEqual(JSON.parse(JSON.stringify(publicBannerAction({ link_type: 'section', link_section_key: 'favorites' }))),
  { type: 'section', key: 'favorites' }, 'an active curated Favorites section is a valid banner destination');

const safeHttps = vm.runInNewContext(`(${extractFunction(js, 'safeHttpsUrl')})`, { URL });
assert.equal(safeHttps('https://images.example.test/photo.webp'), 'https://images.example.test/photo.webp');
assert.equal(safeHttps('http://images.example.test/photo.webp'), '');
assert.equal(safeHttps('javascript:alert(1)'), '');
assert.equal(safeHttps('//images.example.test/photo.webp'), '');
assert.equal(safeHttps('https://user:password@images.example.test/photo.webp'), '');
const safeVideo = vm.runInNewContext(`(${extractFunction(js, 'safeVideoUrl')})`, { URL, safeHttpsUrl: safeHttps });
assert.equal(safeVideo('https://media.example.test/hero.mp4'), 'https://media.example.test/hero.mp4');
assert.equal(safeVideo('https://media.example.test/hero.webm'), 'https://media.example.test/hero.webm');
assert.equal(safeVideo('http://media.example.test/hero.mp4'), '');
assert.equal(safeVideo('https://media.example.test/hero.mp4?token=private'), '');
assert.equal(safeVideo('https://media.example.test/hero.m3u8'), '');
const renderBanner = vm.runInNewContext(`(${extractFunction(js, 'bannerMarkup')})`, {
  URL,
  window: { matchMedia: () => ({ matches: false }) },
  homepageConfig: { banners: [{}] },
  safeHttpsUrl: safeHttps,
  safeVideoUrl: safeVideo,
  html: value => String(value ?? ''),
  bannerActionMarkup: () => ''
});
const videoMarkup = renderBanner({
  id: 'banner-video', title: 'Video', subtitle: '', media_type: 'video',
  video_url: 'https://media.example.test/hero.mp4',
  image_url: 'https://images.example.test/poster.webp', mobile_image_url: '', alt_text: 'Poster',
  button_label: '', link_type: 'none', sort_order: 0
}, 0, 1);
assert.match(videoMarkup, /<video class="homepage-slide-video"[^>]*muted loop playsinline preload="none"[^>]*poster="https:\/\/images\.example\.test\/poster\.webp"/);
assert.match(videoMarkup, /<source src="https:\/\/media\.example\.test\/hero\.mp4" type="video\/mp4">/);
assert.doesNotMatch(videoMarkup, /\b(?:autoplay|controls)=/i, 'homepage video has no forced or unmuted playback controls');
const renderMobileBanner = vm.runInNewContext(`(${extractFunction(js, 'bannerMarkup')})`, {
  URL,
  window: { matchMedia: query => ({ matches: query === '(max-width: 760px)' }) },
  homepageConfig: { banners: [{}] },
  safeHttpsUrl: safeHttps,
  safeVideoUrl: safeVideo,
  html: value => String(value ?? ''),
  bannerActionMarkup: () => ''
});
const mobilePosterMarkup = renderMobileBanner({
  id: 'banner-video-mobile-poster', title: 'Video', subtitle: '', media_type: 'video',
  video_url: 'https://media.example.test/hero.mp4',
  image_url: 'https://images.example.test/desktop-poster.webp',
  mobile_image_url: 'https://images.example.test/mobile-poster.webp', alt_text: 'Poster',
  button_label: '', link_type: 'none', sort_order: 0
}, 0, 1);
assert.match(mobilePosterMarkup, /poster="https:\/\/images\.example\.test\/mobile-poster\.webp"/,
  'mobile viewport uses the configured mobile video poster');
assert.doesNotMatch(mobilePosterMarkup, /poster="https:\/\/images\.example\.test\/desktop-poster\.webp"/);
const videoFallbackMarkup = renderBanner({
  id: 'banner-fallback', title: 'Fallback', subtitle: '', media_type: 'video',
  video_url: 'http://media.example.test/hero.mp4',
  image_url: 'https://images.example.test/poster.webp', mobile_image_url: '', alt_text: 'Poster',
  button_label: '', link_type: 'none', sort_order: 0
}, 0, 1);
assert.match(videoFallbackMarkup, /<picture>/, 'an invalid video URL falls back to the configured image poster');
assert.doesNotMatch(videoFallbackMarkup, /<video /);
assert.match(js, /const url = safeHttpsUrl\(banner\.external_url\)/);
assert.match(js, /target="_blank" rel="noopener noreferrer"/,
  'external banner actions are HTTPS-only and opened with a safe rel policy');

assert.match(js, /index === 0 \? 'eager' : 'lazy'/, 'the first banner image loads eagerly and the rest lazily');
assert.match(js, /data-slide-step="-1"/);
assert.match(js, /data-slide-step="1"/);
assert.match(js, /data-slide-index=/, 'manual dots are rendered');
assert.match(js, /event\.key === 'ArrowLeft'/);
assert.match(js, /event\.key === 'ArrowRight'/);
assert.match(js, /pointerStart/);
assert.match(js, /document\.hidden/);
assert.match(js, /prefers-reduced-motion: reduce/);
assert.match(js, /data-slider-toggle/, 'the carousel exposes a user-operated pause and resume control');
assert.match(js, /autoplayPausedByUser/, 'manual pause state must govern both slide rotation and video playback');
assert.match(js, /const canPlay = !document.hidden && sliderInViewport && !reducedMotionEnabled\(\) && !autoplayPausedByUser/,
  'the active hero video must pause when the visitor pauses carousel motion');
assert.match(css, /\.homepage-slider-toggle:focus-visible/,
  'the pause control must retain a visible keyboard focus indicator');
assert.match(css, /\.homepage-slider-toggle\[hidden\]\s*\{\s*display:\s*none\s*!important/);


const visibilityObserverState = vm.runInNewContext(`(() => {
  let sliderInViewport = true;
  let syncCount = 0;
  let callback = null;
  let observerOptions = null;
  class TestIntersectionObserver {
    constructor(handler, options) { callback = handler; observerOptions = options; }
    observe(target) { this.target = target; }
  }
  const IntersectionObserver = TestIntersectionObserver;
  const slider = { dataset: {} };
  function syncAutoplay() { syncCount += 1; }
  ${extractFunction(js, 'observeSliderVisibility')}
  observeSliderVisibility(slider);
  const waitingForFirstVisibility = sliderInViewport;
  callback([{ target: slider, isIntersecting: false, intersectionRatio: 0 }]);
  const outsideViewport = sliderInViewport;
  callback([{ target: slider, isIntersecting: true, intersectionRatio: 0.2 }]);
  const insideViewport = sliderInViewport;
  const observedOnce = slider.dataset.homepageVisibilityObserved;
  observeSliderVisibility(slider);
  return { waitingForFirstVisibility, outsideViewport, insideViewport, observedOnce, syncCount, thresholds: observerOptions.threshold };
})()`);
assert.deepEqual(JSON.parse(JSON.stringify(visibilityObserverState)), {
  waitingForFirstVisibility: false,
  outsideViewport: false,
  insideViewport: true,
  observedOnce: 'true',
  syncCount: 2,
  thresholds: [0, 0.1]
}, 'Hero visibility observer pauses offscreen carousel/video and resumes when visible');

const visibilityFallback = vm.runInNewContext(`(() => {
  let sliderInViewport = false;
  const slider = { dataset: {} };
  ${extractFunction(js, 'observeSliderVisibility')}
  observeSliderVisibility(slider);
  return sliderInViewport;
})()`, {});
assert.equal(visibilityFallback, true, 'browsers without IntersectionObserver keep the existing autoplay behavior');



const reducedMotionVideoLoad = vm.runInNewContext(`(() => {
  let sliderInViewport = true;
  let autoplayPausedByUser = false;
  let reducedMotion = true;
  let loadCount = 0;
  let playCount = 0;
  let pauseCount = 0;
  const video = {
    dataset: {}, preload: 'none',
    closest: () => ({ classList: { contains: () => true } }),
    load() { loadCount += 1; },
    play() { playCount += 1; return Promise.resolve(); },
    pause() { pauseCount += 1; }
  };
  const slider = { querySelectorAll: () => [video] };
  const document = { hidden: false };
  function node(id) { return id === 'homepageSlider' ? slider : null; }
  function reducedMotionEnabled() { return reducedMotion; }
  ${extractFunction(js, 'syncVideoPlayback')}
  syncVideoPlayback();
  return { loadCount, playCount, pauseCount, preload: video.preload };
})()`);
assert.deepEqual(JSON.parse(JSON.stringify(reducedMotionVideoLoad)), {
  loadCount: 0, playCount: 0, pauseCount: 1, preload: 'none'
}, 'reduced-motion visitors must not trigger even the initial Hero video metadata load');

const inactiveVideoLoadState = vm.runInNewContext(`(() => {
  let sliderInViewport = true;
  let autoplayPausedByUser = false;
  let activeLoads = 0;
  let activePlays = 0;
  let inactiveLoads = 0;
  let inactivePlays = 0;
  let inactivePauses = 0;
  const makeVideo = (isActive, handlers) => ({
    dataset: {}, preload: 'none',
    closest: () => ({ classList: { contains: () => isActive } }),
    load() { handlers.loads += 1; },
    play() { handlers.plays += 1; return Promise.resolve(); },
    pause() { if (!isActive) handlers.pauses += 1; }
  });
  const activeVideo = makeVideo(true, { get loads() { return activeLoads; }, set loads(value) { activeLoads = value; }, get plays() { return activePlays; }, set plays(value) { activePlays = value; }, pauses: 0 });
  const inactiveVideo = makeVideo(false, { get loads() { return inactiveLoads; }, set loads(value) { inactiveLoads = value; }, get plays() { return inactivePlays; }, set plays(value) { inactivePlays = value; }, get pauses() { return inactivePauses; }, set pauses(value) { inactivePauses = value; } });
  const slider = { querySelectorAll: () => [activeVideo, inactiveVideo] };
  const document = { hidden: false };
  function node(id) { return id === 'homepageSlider' ? slider : null; }
  function reducedMotionEnabled() { return false; }
  ${extractFunction(js, 'syncVideoPlayback')}
  syncVideoPlayback();
  return {
    active: { loads: activeLoads, plays: activePlays, preload: activeVideo.preload },
    inactive: { loads: inactiveLoads, plays: inactivePlays, pauses: inactivePauses, preload: inactiveVideo.preload }
  };
})()`);
assert.deepEqual(JSON.parse(JSON.stringify(inactiveVideoLoadState)), {
  active: { loads: 1, plays: 1, preload: 'metadata' },
  inactive: { loads: 0, plays: 0, pauses: 1, preload: 'none' }
}, 'only the currently active Hero video may load when the carousel is visible');

const pauseToggleState = vm.runInNewContext(`(() => {
  const button = { textContent: '', hidden: false, attributes: {}, setAttribute(name, value) { this.attributes[name] = String(value); } };
  let autoplayPausedByUser = false;
  function node(id) { return id === 'homepageSliderToggle' ? button : null; }
  function reducedMotionEnabled() { return false; }
  ${extractFunction(js, 'syncAutoplayToggle')}
  syncAutoplayToggle();
  const running = { text: button.textContent, label: button.attributes['aria-label'], pressed: button.attributes['aria-pressed'], hidden: button.hidden };
  autoplayPausedByUser = true;
  syncAutoplayToggle();
  const paused = { text: button.textContent, label: button.attributes['aria-label'], pressed: button.attributes['aria-pressed'], hidden: button.hidden };
  return { running, paused };
})()`);
assert.deepEqual(JSON.parse(JSON.stringify(pauseToggleState.running)), {
  text: 'Pausar', label: 'Pausar rotación automática', pressed: 'false', hidden: false
});
assert.deepEqual(JSON.parse(JSON.stringify(pauseToggleState.paused)), {
  text: 'Reanudar', label: 'Reanudar rotación automática', pressed: 'true', hidden: false
});


const sliderFocusState = vm.runInNewContext(`(() => {
  let sliderFocused = true;
  const slider = { contains: target => target === 'slider' || target === 'child' };
  let document = { activeElement: 'child' };
  ${extractFunction(js, 'syncSliderFocusState')}
  syncSliderFocusState(slider);
  const focusedInside = sliderFocused;
  document.activeElement = 'body';
  syncSliderFocusState(slider);
  const focusReleasedAfterChildReplacement = !sliderFocused;
  document.activeElement = 'slider';
  syncSliderFocusState(slider);
  const outerSliderFocusPreserved = sliderFocused;
  return { focusedInside, focusReleasedAfterChildReplacement, outerSliderFocusPreserved };
})()`);
assert.deepEqual(JSON.parse(JSON.stringify(sliderFocusState)), {
  focusedInside: true,
  focusReleasedAfterChildReplacement: true,
  outerSliderFocusPreserved: true
}, 'rebuilding carousel controls must not leave a removed button keeping autoplay paused');
assert.match(js, /slider\.innerHTML = slidesMarkup \+ controlsMarkup;[\s\S]*?region\.hidden = banners\.length === 0;[\s\S]*?syncSliderFocusState\(slider\)/,
  'focus state is recomputed after the carousel controls are replaced');

const toggleTransition = vm.runInNewContext(`(() => {
  let autoplayPausedByUser = false;
  let syncCount = 0;
  function reducedMotionEnabled() { return false; }
  function syncAutoplay() { syncCount += 1; }
  ${extractFunction(js, 'toggleAutoplay')}
  toggleAutoplay();
  const paused = autoplayPausedByUser;
  toggleAutoplay();
  return { paused, resumed: !autoplayPausedByUser, syncCount };
})()`);
assert.deepEqual(JSON.parse(JSON.stringify(toggleTransition)), { paused: true, resumed: true, syncCount: 2 });
const reducedMotionToggle = vm.runInNewContext(`(() => {
  let autoplayPausedByUser = false;
  let syncCount = 0;
  function reducedMotionEnabled() { return true; }
  function syncAutoplay() { syncCount += 1; }
  ${extractFunction(js, 'toggleAutoplay')}
  toggleAutoplay();
  return { autoplayPausedByUser, syncCount };
})()`);
assert.deepEqual(JSON.parse(JSON.stringify(reducedMotionToggle)), { autoplayPausedByUser: false, syncCount: 0 },
  'manual toggle must not override the operating-system reduced-motion preference');
const videoLoadState = vm.runInNewContext(`(() => {
  let sliderInViewport = false;
  let autoplayPausedByUser = false;
  let loadCount = 0;
  let playCount = 0;
  let pauseCount = 0;
  let reducedMotion = false;
  const video = {
    dataset: {},
    preload: 'none',
    closest: () => ({ classList: { contains: () => true } }),
    load() { loadCount += 1; },
    play() { playCount += 1; return Promise.resolve(); },
    pause() { pauseCount += 1; }
  };
  const slider = { querySelectorAll: () => [video] };
  const document = { hidden: false };
  function node(id) { return id === 'homepageSlider' ? slider : null; }
  function reducedMotionEnabled() { return reducedMotion; }
  ${extractFunction(js, 'syncVideoPlayback')}
  syncVideoPlayback();
  const deferredOffscreen = { loadCount, playCount, pauseCount, preload: video.preload };
  sliderInViewport = true;
  syncVideoPlayback();
  const firstVisiblePlay = { loadCount, playCount, pauseCount, preload: video.preload };
  syncVideoPlayback();
  const repeatedSync = { loadCount, playCount };
  autoplayPausedByUser = true;
  syncVideoPlayback();
  const manualPause = { loadCount, playCount, pauseCount };
  return { deferredOffscreen, firstVisiblePlay, repeatedSync, manualPause };
})()`);
assert.deepEqual(JSON.parse(JSON.stringify(videoLoadState)), {
  deferredOffscreen: { loadCount: 0, playCount: 0, pauseCount: 1, preload: 'none' },
  firstVisiblePlay: { loadCount: 1, playCount: 1, pauseCount: 1, preload: 'metadata' },
  repeatedSync: { loadCount: 1, playCount: 2 },
  manualPause: { loadCount: 1, playCount: 2, pauseCount: 2 }
}, 'Hero videos load metadata only on the active visible slide and only once');

assert.match(js, /function syncVideoPlayback\(\)[\s\S]*?!reducedMotionEnabled\(\)[\s\S]*?video\.pause\(\)/,
  'video playback must pause for reduced-motion users and inactive slides');
assert.match(js, /section\.sort_order/);
assert.match(js, /setTimeout\(/);
assert.doesNotMatch(js, /setInterval\(/, 'the slider does not create a repeating interval');

assert.match(css, /@media \(max-width: 760px\)/, 'homepage layout adapts to mobile widths');
assert.match(css, /@media \(max-width: 390px\)/, 'very narrow screens have dedicated layout rules');
assert.match(css, /@media \(prefers-reduced-motion: reduce\)/, 'CSS respects reduced-motion preferences');
assert.match(css, /touch-action: pan-y/);
assert.match(css, /\.homepage-slide-video/);
assert.match(css, /:focus-visible/);
assert.doesNotMatch(css, /position\s*:\s*fixed\s*;/, 'no fixed bottom navigation is introduced');

console.log('PASS storefront_homepage_dynamic_regression: transient RPC retry, RPC-only config, personal hearts, explicitly configured editorial Favorites, existing navigation/detail flows, no cart actions, and responsive/reduced-motion behavior.');


const stickyScrollCalls = [];
const stickyScrollTarget = { getBoundingClientRect: () => ({ top: 300 }) };
const scrollWithStickyOffset = vm.runInNewContext(`(() => {
  ${extractFunction(js, 'scrollToElementWithStickyOffset')}
  return scrollToElementWithStickyOffset;
})()`, {
  document: {
    querySelector: selector => selector === 'header.top'
      ? { hidden: false, getBoundingClientRect: () => ({ height: 66 }) }
      : selector === '.categoryPanel'
        ? { hidden: false, getBoundingClientRect: () => ({ height: 76 }) }
        : null
  },
  window: { pageYOffset: 1000, scrollTo: options => stickyScrollCalls.push(options) },
  reducedMotionEnabled: () => false,
  Number,
  Math
});
scrollWithStickyOffset(stickyScrollTarget);
assert.deepEqual(JSON.parse(JSON.stringify(stickyScrollCalls)), [{ top: 1148, behavior: 'smooth' }],
  'homepage navigation must place its target below both sticky storefront bars');

const reducedMotionScrollCalls = [];
const scrollWithReducedMotion = vm.runInNewContext(`(() => {
  ${extractFunction(js, 'scrollToElementWithStickyOffset')}
  return scrollToElementWithStickyOffset;
})()`, {
  document: {
    querySelector: selector => selector === 'header.top'
      ? { hidden: false, getBoundingClientRect: () => ({ height: 60 }) }
      : selector === '.categoryPanel'
        ? { hidden: false, getBoundingClientRect: () => ({ height: 70 }) }
        : null
  },
  window: { pageYOffset: 50, scrollTo: options => reducedMotionScrollCalls.push(options) },
  reducedMotionEnabled: () => true,
  Number,
  Math
});
scrollWithReducedMotion({ getBoundingClientRect: () => ({ top: 10 }) });
assert.deepEqual(JSON.parse(JSON.stringify(reducedMotionScrollCalls)), [{ top: 0, behavior: 'auto' }],
  'homepage anchor navigation must respect reduced-motion preferences and clamp negative scroll positions');

let catalogScrollTarget = null;
const catalogScroller = vm.runInNewContext(`(() => {
  ${extractFunction(js, 'scrollToCatalog')}
  return scrollToCatalog;
})()`, {
  node: id => id === 'catalogo' ? stickyScrollTarget : null,
  scrollToElementWithStickyOffset: target => { catalogScrollTarget = target; }
});
catalogScroller();
assert.equal(catalogScrollTarget, stickyScrollTarget,
  'catalog links and view-more controls must use the shared sticky-header-aware scroll helper');

let sectionPrevented = false;
let sectionScrollTarget = null;
const bannerSectionAction = vm.runInNewContext(`(() => {
  ${extractFunction(js, 'handleBannerAction')}
  return handleBannerAction;
})()`, {
  node: id => id === 'homepage-section-best_sellers' ? stickyScrollTarget : null,
  scrollToElementWithStickyOffset: target => { sectionScrollTarget = target; }
});
bannerSectionAction(
  { dataset: { homeAction: 'section', sectionKey: 'best_sellers' } },
  { preventDefault: () => { sectionPrevented = true; } }
);
assert.equal(sectionPrevented, true);
assert.equal(sectionScrollTarget, stickyScrollTarget,
  'Hero links to editorial sections must place the section heading below sticky bars');
