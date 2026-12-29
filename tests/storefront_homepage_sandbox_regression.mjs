import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('sandbox/index.html', 'utf8');
const js = fs.readFileSync('sandbox/storefront-homepage.js', 'utf8');
const css = fs.readFileSync('sandbox/storefront-homepage.css', 'utf8');
const storefrontCss = fs.readFileSync('storefront-homepage.css', 'utf8');
const rootHtml = fs.readFileSync('index.html', 'utf8');
const sandboxHtml = fs.readFileSync('sandbox/index.html', 'utf8');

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

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function homepageConfig() {
  return {
    version: 1,
    slide_interval_ms: 7000,
    banners: [{ id: 'banner-1', active: true, sort_order: 0, title: 'Portada', image_url: '', link_type: 'catalog' }],
    categories: [{ category_id: 'cat-1', category_name: 'CADENA DE CUERPO', display_name: 'Cadenas', active: true, is_featured: true, sort_order: 0 }],
    sections: [
      { key: 'best_sellers', title: 'Más vendidos', active: true, product_limit: 6, show_view_more: true, layout: 'rail', product_ids: ['sku-a'], sort_order: 0 },
      { key: 'promotions', title: 'Promociones', active: true, product_limit: 6, show_view_more: true, layout: 'rail', product_ids: ['sku-b'], sort_order: 1 },
      { key: 'special_offers', title: 'Ofertas especiales', active: true, product_limit: 6, show_view_more: true, layout: 'rail', product_ids: ['sku-c'], sort_order: 2 }
    ]
  };
}

const previewRows = [
  { id: 'sku-a', code: 'CBD-013', name: 'Body chain', category: 'CADENA DE CUERPO', quantity: 2, sale_price: 25000, image_url: 'products/sku-a/photo.webp' },
  { id: 'sku-b', code: 'CBD-018', name: 'Body chain 2', category: 'CADENA DE CUERPO', quantity: 1, sale_price: 30000, image_url: 'products/sku-b/photo.webp' },
  { id: 'sku-c', code: 'CBD-020', name: 'Body chain 3', category: 'CADENA DE CUERPO', quantity: 3, sale_price: 35000, image_url: 'products/sku-c/photo.webp' }
];

// Sandbox integration: only the configured home regions are added before the untouched catalog.
assert.match(html, /<meta name="sirevya-environment" content="sandbox">/);
const rootAt = html.indexOf('id="storefrontHomepage"');
const bannerAt = html.indexOf('id="homepageBannerRegion"');
const categoriesAt = html.indexOf('id="homepageFeaturedCategories"');
const sectionsAt = html.indexOf('id="homepageEditorialSections"');
const catalogAt = html.indexOf('id="catalogo"');
assert.ok(rootAt >= 0 && rootAt < bannerAt && bannerAt < categoriesAt && categoriesAt < sectionsAt && sectionsAt < catalogAt);
for (const id of ['storefrontHomepage', 'homepageSlider', 'homepageCategoryTiles', 'homepageEditorialSections', 'homepageSectionFilterStatus']) {
  assert.equal((html.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1, `${id} must be unique`);
}
assert.match(html, /href="\/sandbox\/storefront-homepage\.css\?v=20261213-catalog-fallback1"/);
assert.match(html, /src="\/sandbox\/storefront-homepage\.js\?v=20261229-cta-style1"/);
assert.match(css, /@media \(max-width: 760px\)[\s\S]*?#homepageCategoryTiles \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); gap: 9px; \}/, 'four featured categories stay balanced in two mobile columns');
assert.match(html, /href="\/sirevya-official-finish\.css\?v=20261210-05"/);
assert.match(html, /href="\/sandbox\/storefront-experience\.css\?v=20261213-catalog-fallback1"/, 'Sandbox experience stylesheet is cache-busted');
assert.match(html, /id="sandbox-catalog-visibility-fallback"/, 'inline fallback is available if optional Sandbox assets fail');
assert.match(html, /body:not\(\.sirevya-category-view\):not\(\.sirevya-editorial-home\) #grid\.grid \{ display:grid!important; \}/, 'catalog grid stays visible when editorial homepage is not active');

assert.match(html, /src="\/sirevya-official-homepage\.js\?v=20261209-1" defer/);
assert.match(html, /id="sirevyaLiveHomepageHero" hidden/);
assert.match(html, /id="sirevyaCategoryShowcase"[^>]* hidden/);
assert.ok(html.indexOf('/sandbox/storefront-homepage.js') > catalogAt, 'homepage runtime is loaded after catalog markup');
assert.match(html, /window\.refreshStorefrontHomepage==='function'\)window\.refreshStorefrontHomepage\(\)/);
assert.match(html, /renderSirevyaOfficialHomepage\(liveHomepageProducts\)/);
assert.match(html, /const liveHomepageProducts=productos\.filter\(p=>\{/);
assert.doesNotMatch(html, /liveHomepageProducts[\s\S]{0,400}(?:NON_COMMERCIAL_PRODUCT_CODES|SBX-WOMPI-001|Producto Sandbox A)/, 'connected Sandbox forwards its actual catalog rows instead of filtering its real test catalog');
assert.match(html, /function homepageSectionProductFilterAllows\(productId\)/);
assert.match(html, /if\(!homepageSectionProductFilterAllows\(p\.id\)\)return false/);
assert.doesNotMatch(html, /catalogProductMatchesAvailability\(p,catalogAvailabilityFilter\)/);
assert.match(html, /return Number\.isSafeInteger\(stock\)&&stock>0;/, 'The homepage bridge remains limited to products with positive stock; only the catalog filter was removed.');
assert.match(html, /productMatchesCommercialFilters\(p\)/);
assert.match(html, /productMatchesCatalogVariantFilters\(p,chosenColors,chosenSizes\)/);

// The public homepage is read-only, restricted to the Sandbox RPC, and has no personal favorites or purchase action.
assert.equal([...js.matchAll(/\bsb\.rpc\s*\(/g)].length, 1, 'there is one RPC call site');
assert.match(js, /sb\.rpc\('get_public_homepage_config'\)/);
assert.doesNotMatch(js, /\bsb\.from\s*\(|\bfetch\s*\(/);
assert.doesNotMatch(js, /\b(?:rpc|from)\s*\([^)]*(?:insert|update|delete|upsert)/i);
assert.doesNotMatch(js, /isCatalogFavorite|toggleCatalogFavorite|data-favorite-id|homepage-favorite-button/);
assert.doesNotMatch(js, /addToCart|toggleCart|sendCart|checkout|addOrder|data-add-to-cart|data-buy-now/i);
assert.match(js, /const SECTION_KEYS = new Set\(\['best_sellers', 'promotions', 'special_offers'\]\)/);
assert.match(js, /openProductDetail\(card\.dataset\.homeProductId, event\)/);
assert.match(js, /selectCategory\(button\.dataset\.homeCategory\)/);
assert.match(js, /data-homepage-fallback="hero"/);
assert.match(js, /data-homepage-fallback="category"/);
assert.match(js, /data-homepage-fallback="product"/);
assert.match(js, /productPublicPriceMarkup\(product\)/);
assert.match(js, /editorialProductPriceMarkup\(product\)/);
// Desde la optimización de precios el formateador se crea una vez (Intl.NumberFormat es-CO/COP sin decimales)
assert.match(rootHtml, /new Intl\.NumberFormat\('es-CO',\{style:'currency',currency:'COP',maximumFractionDigits:0\}\)/);
assert.match(rootHtml, /const money=n=>\w+\.format\(Number\(n\)\|\|0\)/);
assert.match(sandboxHtml, /const money=n=>new Intl\.NumberFormat\('es-CO',\{style:'currency',currency:'COP'/);
assert.doesNotMatch(rootHtml, /function productPublicPriceMarkup\(/, 'root main does not define the Sandbox-only promotion markup helper');
assert.match(js, /productStockTotal\(product\)/);
assert.match(js, /productImages\(product\)/);
assert.match(js, /window\.addEventListener\('sirevya:preview-config-ready', handlePreviewConfigReady\)/);
new vm.Script(js, { filename: 'sandbox/storefront-homepage.js' });

// Root main supplies `money()` but not the Sandbox promotion helper; fallback prices are COP-formatted and escaped.
const rootMoney = vm.runInNewContext(`n => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(Number(n) || 0)`);
const rootEditorialPrice = vm.runInNewContext(`(() => {
  ${extractFunction(js, 'editorialProductPriceMarkup')}
  return editorialProductPriceMarkup;
})()`, { money: rootMoney, html: escapeHtml });
assert.equal(rootEditorialPrice(previewRows[0]), rootMoney(previewRows[0].sale_price));
assert.equal(rootEditorialPrice({ sale_price: '<img src=x>' }), '');
assert.equal(rootEditorialPrice({ sale_price: -1 }), '');
const escapedEditorialPrice = vm.runInNewContext(`(() => {
  ${extractFunction(js, 'editorialProductPriceMarkup')}
  return editorialProductPriceMarkup;
})()`, { money: value => `<span>${value}</span>`, html: escapeHtml });
assert.equal(escapedEditorialPrice({ sale_price: 25000 }), '&lt;span&gt;25000&lt;/span&gt;');
const intlEditorialPrice = vm.runInNewContext(`(() => {
  ${extractFunction(js, 'editorialProductPriceMarkup')}
  return editorialProductPriceMarkup;
})()`, { html: escapeHtml });
assert.match(intlEditorialPrice({ sale_price: 25000 }), /25\.000/);

// Homepage actions use the official view router when available; older long-page layouts keep the scroll fallback.
let officialCatalogCalls = 0;
const openCatalogView = vm.runInNewContext(`(() => {
  ${extractFunction(js, 'openCatalogView')}
  return openCatalogView;
})()`, { showAllCatalog() { officialCatalogCalls += 1; } });
assert.equal(openCatalogView(), true);
assert.equal(officialCatalogCalls, 1);
const unavailableCatalogRoute = vm.runInNewContext(`(() => {
  ${extractFunction(js, 'openCatalogView')}
  return openCatalogView;
})()`);
assert.equal(unavailableCatalogRoute(), false);
let heroPrevented = false;
let heroRouteCalls = 0;
let heroScrollCalls = 0;
const handleCatalogBanner = vm.runInNewContext(`(() => {
  ${extractFunction(js, 'handleBannerAction')}
  return handleBannerAction;
})()`, {
  openCatalogView() { heroRouteCalls += 1; return true; },
  scrollToCatalog() { heroScrollCalls += 1; }
});
handleCatalogBanner({ dataset: { homeAction: 'catalog' } }, { preventDefault() { heroPrevented = true; } });
assert.equal(heroPrevented, true);
assert.equal(heroRouteCalls, 1);
assert.equal(heroScrollCalls, 0);

const sectionKeys = new Set(['best_sellers', 'promotions', 'special_offers']);
const linkTypes = new Set(['none', 'catalog', 'product', 'category', 'section', 'url']);
const orderedConfig = vm.runInNewContext(`(() => {
  const SECTION_KEYS = new Set(['best_sellers', 'promotions', 'special_offers']);
  const LINK_TYPES = new Set(['none', 'catalog', 'product', 'category', 'section', 'url']);
  ${extractFunction(js, 'numericSortOrder')}
  ${extractFunction(js, 'sortRows')}
  ${extractFunction(js, 'normalizeConfig')}
  return normalizeConfig;
})()`)({
  version: 1, slide_interval_ms: 7000,
  banners: [{ id: 'later', active: true, link_type: 'catalog', sort_order: 8 }, { id: 'first', active: true, link_type: 'catalog', sort_order: 1 }],
  categories: [{ category_id: '2', category_name: 'B', active: true, sort_order: 2 }, { category_id: '1', category_name: 'A', active: true, sort_order: 1 }],
  sections: [
    { key: 'special_offers', active: true, sort_order: 3 },
    { key: 'favorites', active: true, sort_order: 0 },
    { key: 'best_sellers', active: true, sort_order: 1 },
    { key: 'promotions', active: true, sort_order: 2 }
  ]
});
assert.deepEqual(Array.from(orderedConfig.banners, row => row.id), ['first', 'later']);
assert.deepEqual(Array.from(orderedConfig.categories, row => row.category_id), ['1', '2']);
assert.deepEqual(Array.from(orderedConfig.sections, row => row.key), ['best_sellers', 'promotions', 'special_offers']);
assert.equal(orderedConfig.sections.some(row => row.key === 'favorites'), false);

// DEMO excludes synthetic sandbox payment SKUs; the connected Sandbox permits its real rows.
const catalogRows = [
  ...previewRows,
  { id: 'test-a', code: 'SBX-WOMPI-001', name: 'Producto Sandbox A', quantity: 4 },
  { id: 'out-of-stock', code: 'SKU-OOS', name: 'Sin stock', quantity: 0 }
];
const stock = new Map(catalogRows.map(row => [row.id, Number(row.quantity)]));
const sectionProducts = vm.runInNewContext(`(() => {
  const NON_COMMERCIAL_PRODUCT_CODES = new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002']);
  ${extractFunction(js, 'isCommercialHomepageProduct')}
  ${extractFunction(js, 'sectionProducts')}
  return sectionProducts;
})()`, {
  isSandboxStorefrontPage() { return true; },
  isLocalHomepagePreview() { return true; },
  productById: id => catalogRows.find(row => row.id === String(id)) || null,
  productStockTotal: product => stock.get(product.id),
  Number
});
const selected = sectionProducts({ product_ids: ['sku-a', 'test-a', 'out-of-stock', 'sku-b'], product_limit: 5 });
assert.deepEqual(Array.from(selected, row => row.id), ['sku-a', 'sku-b']);
assert.equal(sectionProducts({ product_ids: [], product_limit: 5 }).length, 0);
const connectedCommercial = vm.runInNewContext(`(() => {
  const NON_COMMERCIAL_PRODUCT_CODES = new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002']);
  ${extractFunction(js, 'isCommercialHomepageProduct')}
  return isCommercialHomepageProduct;
})()`, {
  isSandboxStorefrontPage() { return true; },
  isLocalHomepagePreview() { return false; }
});
assert.equal(connectedCommercial(catalogRows[3]), true, 'a real connected Sandbox catalog row is not mistaken for demo filler');

// Preview mode is opt-in and local-only: injected config/rows or the named localStorage key are read; no RPC/write occurs.
const previewConfig = homepageConfig();
const renderCalls = { preview: 0, live: 0, missing: 0 };
const previewLoad = await vm.runInNewContext(`(async () => {
  let homepageConfig = null;
  let configPromise = null;
  let homepagePreviewProducts = null;
  let connectedDraftConfig = null;
  function numericSortOrder(row) { const value = Number(row?.sort_order); return Number.isFinite(value) ? value : 0; }
  function sortRows(rows) { return [...rows].sort((a, b) => numericSortOrder(a) - numericSortOrder(b)); }
  const SECTION_KEYS = new Set(['best_sellers', 'promotions', 'special_offers']);
  const LINK_TYPES = new Set(['none', 'catalog', 'product', 'category', 'section', 'url']);
  ${extractFunction(js, 'normalizeConfig')}
  ${extractFunction(js, 'isSandboxStorefrontPage')}
  ${extractFunction(js, 'isLocalHomepagePreview')}
  async ${extractFunction(js, 'loadLocalHomepagePreviewData')}
  async ${extractFunction(js, 'loadHomepageConfig')}
  await loadHomepageConfig();
  return { homepageConfig, homepagePreviewProducts, configPromise };
})()`, {
  clearTimeout() {},
  document: { querySelector(selector) {
    if (selector === 'meta[name="sirevya-environment"]') return { getAttribute: () => 'sandbox' };
    if (selector === 'meta[name="sirevya-build-target"]') return { getAttribute: () => 'preview-local' };
    return null;
  } },
  window: {
    __SIREVYA_HOMEPAGE_PREVIEW_CONFIG: previewConfig,
    __SIREVYA_PREVIEW_PRODUCTS: previewRows,
    __SIREVYA_PREVIEW_DATA_READY: Promise.resolve(),
    localStorage: { getItem() { throw new Error('global preview data should be used'); }, setItem() { throw new Error('no writes'); } }
  },
  renderHomepage() { renderCalls.preview += 1; },
  hideHomepage() { renderCalls.missing += 1; },
  sb: { rpc() { throw new Error('preview must not call the live RPC'); } }
});
assert.deepEqual(Array.from(previewLoad.homepageConfig.sections, row => row.key), ['best_sellers', 'promotions', 'special_offers']);
assert.deepEqual(Array.from(previewLoad.homepagePreviewProducts, row => row.id), ['sku-a', 'sku-b', 'sku-c']);
assert.equal(renderCalls.preview, 1);

let storageReads = [];
const storedPreviewLoad = await vm.runInNewContext(`(async () => {
  async ${extractFunction(js, 'loadLocalHomepagePreviewData')}
  return await loadLocalHomepagePreviewData();
})()`, {
  window: {
    __SIREVYA_PREVIEW_DATA_READY: Promise.resolve(),
    localStorage: { getItem(key) { storageReads.push(key); return JSON.stringify({ config: previewConfig, products: previewRows }); }, setItem() { throw new Error('preview loader must not write'); } }
  }
});
assert.equal(storageReads[0], 'sirevya-homepage-preview-v1');
assert.equal(storedPreviewLoad.config.version, 1);
assert.equal(storedPreviewLoad.rows.length, 3);

let liveRpcCalls = 0;
let liveStorageReads = 0;
const liveConfig = await vm.runInNewContext(`(async () => {
  let homepageConfig = null;
  let configPromise = null;
  let homepagePreviewProducts = null;
  let connectedDraftConfig = null;
  function numericSortOrder(row) { const value = Number(row?.sort_order); return Number.isFinite(value) ? value : 0; }
  function sortRows(rows) { return [...rows].sort((a, b) => numericSortOrder(a) - numericSortOrder(b)); }
  const SECTION_KEYS = new Set(['best_sellers', 'promotions', 'special_offers']);
  const LINK_TYPES = new Set(['none', 'catalog', 'product', 'category', 'section', 'url']);
  ${extractFunction(js, 'normalizeConfig')}
  ${extractFunction(js, 'isSandboxStorefrontPage')}
  ${extractFunction(js, 'isLocalHomepagePreview')}
  async ${extractFunction(js, 'loadLocalHomepagePreviewData')}
  async ${extractFunction(js, 'loadHomepageConfig')}
  await loadHomepageConfig();
  return homepageConfig;
})()`, {
  clearTimeout() {},
  document: { querySelector(selector) {
    if (selector === 'meta[name="sirevya-environment"]') return { getAttribute: () => 'sandbox' };
    if (selector === 'meta[name="sirevya-build-target"]') return null;
    return null;
  } },
  window: { __SIREVYA_HOMEPAGE_PREVIEW_CONFIG: { version: 999 }, localStorage: { getItem() { liveStorageReads += 1; return null; } } },
  sb: { async rpc(name) { liveRpcCalls += 1; assert.equal(name, 'get_public_homepage_config'); return { data: previewConfig, error: null }; } },
  renderHomepage() { renderCalls.live += 1; },
  hideHomepage() { renderCalls.missing += 1; }
});
assert.equal(liveRpcCalls, 1);
assert.equal(liveStorageReads, 0, 'live mode never reads local preview storage');
assert.equal(liveConfig.sections.length, 3, 'live mode uses RPC data rather than an injected local preview object');
assert.equal(renderCalls.live, 1);
assert.doesNotMatch(js, /localStorage\.setItem|localStorage\.removeItem/);

const missingPreview = await vm.runInNewContext(`(async () => {
  let homepageConfig = null;
  let configPromise = null;
  let homepagePreviewProducts = null;
  let connectedDraftConfig = null;
  function numericSortOrder(row) { const value = Number(row?.sort_order); return Number.isFinite(value) ? value : 0; }
  function sortRows(rows) { return [...rows].sort((a, b) => numericSortOrder(a) - numericSortOrder(b)); }
  const SECTION_KEYS = new Set(['best_sellers', 'promotions', 'special_offers']);
  const LINK_TYPES = new Set(['none', 'catalog', 'product', 'category', 'section', 'url']);
  ${extractFunction(js, 'normalizeConfig')}
  ${extractFunction(js, 'isSandboxStorefrontPage')}
  ${extractFunction(js, 'isLocalHomepagePreview')}
  async ${extractFunction(js, 'loadLocalHomepagePreviewData')}
  async ${extractFunction(js, 'loadHomepageConfig')}
  await loadHomepageConfig();
  return homepageConfig;
})()`, {
  clearTimeout() {},
  document: { querySelector(selector) {
    if (selector === 'meta[name="sirevya-environment"]') return { getAttribute: () => 'sandbox' };
    if (selector === 'meta[name="sirevya-build-target"]') return { getAttribute: () => 'preview-local' };
    return null;
  } },
  window: { __SIREVYA_PREVIEW_PRODUCTS: previewRows, __SIREVYA_PREVIEW_DATA_READY: Promise.resolve(), localStorage: { getItem() { return null; } } },
  renderHomepage() { renderCalls.missing += 1; },
  hideHomepage() { renderCalls.missing += 1; },
  sb: { rpc() { throw new Error('preview-local without an explicit config must not call RPC'); } }
});
assert.equal(missingPreview, null, 'preview-local with rows but no explicit config stays empty rather than fabricating homepage content');

// The preview-ready listener invalidates the cached load and starts a fresh config request.
const refreshCalls = { loads: 0 };
const refreshFixture = vm.runInNewContext(`(() => {
  let homepageConfig = { version: 1 };
  let configPromise = Promise.resolve('previous load');
  let bannerMediaSignature = 'old-banner';
  let bannerCopySignature = 'old-copy';
  let bannerPresentationSignature = 'old-presentation';
  let bannerIntervalSignature = 'old-interval';
  let bannerCatalogSignature = 'old-catalog';
  let activeBannerId = 'old-active';
  let categorySignature = 'old-category';
  let sectionSignature = 'old-section';
  ${extractFunction(js, 'handlePreviewConfigReady')}
  ${extractFunction(js, 'refreshStorefrontHomepage')}
  const previousPromise = configPromise;
  return {
    refresh: handlePreviewConfigReady,
    previousPromise,
    state() { return { homepageConfig, configPromise, bannerMediaSignature, bannerCopySignature, bannerPresentationSignature, bannerIntervalSignature, bannerCatalogSignature, activeBannerId, categorySignature, sectionSignature }; }
  };
})()`, {
  isLocalHomepagePreview() { return true; },
  loadHomepageConfig() { refreshCalls.loads += 1; return Promise.resolve(); },
  renderHomepage() {}
});
refreshFixture.refresh();
assert.equal(refreshCalls.loads, 1, 'preview-ready starts a new load instead of reusing the prior promise');
assert.notEqual(refreshFixture.state().configPromise, refreshFixture.previousPromise);
assert.equal(refreshFixture.state().homepageConfig, null);
assert.equal(refreshFixture.state().bannerMediaSignature, null);
assert.equal(refreshFixture.state().bannerCopySignature, null);
assert.equal(refreshFixture.state().bannerPresentationSignature, null);
assert.equal(refreshFixture.state().bannerIntervalSignature, null);
assert.equal(refreshFixture.state().bannerCatalogSignature, null);
assert.equal(refreshFixture.state().activeBannerId, '');
assert.equal(refreshFixture.state().categorySignature, null);
assert.equal(refreshFixture.state().sectionSignature, null);

// Ver más filters by each configured product_ids list and intersects with existing catalog filters.
const status = { hidden: true };
const label = { textContent: '' };
const editorialWindow = {};
const editorialNavigation = { calls: 0, filters: [] };
const setFilter = vm.runInNewContext(`(() => {
  ${extractFunction(js, 'sectionFilterStatusNodes')}
  ${extractFunction(js, 'openCatalogView')}
  ${extractFunction(js, 'applyEditorialProductFilter')}
  return applyEditorialProductFilter;
})()`, {
  window: editorialWindow,
  document: {},
  node(id) { return id === 'homepageSectionFilterStatus' ? status : id === 'homepageSectionFilterLabel' ? label : null; },
  showAllCatalog() {
    editorialNavigation.calls += 1;
    editorialNavigation.filters.push(Array.from(editorialWindow.__SIREVYA_HOMEPAGE_PRODUCT_ID_FILTER || []));
  },
  productById(id) { return catalogRows.find(row => row.id === String(id)) || null; },
  productStockTotal(product) { return stock.get(product.id); },
  isCommercialHomepageProduct(product) { return !['SBX-WOMPI-001', 'SBX-WOMPI-002'].includes(String(product.code || '').toUpperCase()); },
  render() {},
  scrollToCatalog() {}
});
const filterAllows = vm.runInNewContext(`(${extractFunction(html, 'homepageSectionProductFilterAllows')})`, { window: editorialWindow });
assert.equal(filterAllows('sku-a'), true, 'no editorial filter leaves the user catalog unchanged');
for (const [key, ids] of [['promotions', ['sku-b']], ['special_offers', ['sku-c']]]) {
  setFilter({ key, title: key, product_ids: ids });
  assert.deepEqual(Array.from(editorialWindow.__SIREVYA_HOMEPAGE_PRODUCT_ID_FILTER), ids);
  assert.equal(filterAllows(ids[0]), true);
  assert.equal(filterAllows(ids[0] === 'sku-b' ? 'sku-c' : 'sku-b'), false);
  assert.equal(status.hidden, false);
  assert.deepEqual(editorialNavigation.filters.at(-1), ids, 'official catalog navigation happens after setting the editorial IDs');
}
setFilter({ key: 'special_offers', title: 'Selección local', product_ids: ['sku-b', 'sku-c'] });
assert.equal(editorialNavigation.calls, 3);
assert.deepEqual(editorialNavigation.filters.at(-1), ['sku-b', 'sku-c']);
assert.equal(filterAllows('sku-b'), true);
assert.equal(filterAllows('sku-c'), true);
assert.equal(filterAllows('sku-a'), false);
const clearFilter = vm.runInNewContext(`(${extractFunction(js, 'clearEditorialProductFilter')})`, {
  window: editorialWindow,
  node(id) { return id === 'homepageSectionFilterStatus' ? status : null; },
  render() {}
});
clearFilter();
assert.equal(editorialWindow.__SIREVYA_HOMEPAGE_PRODUCT_ID_FILTER, undefined);
assert.equal(status.hidden, true);
assert.equal(filterAllows('sku-a'), true, 'clearing the editorial selection restores the existing catalog view');
assert.match(js, /applyEditorialProductFilter\(section\)/);
assert.match(js, /clearEditorialProductFilter/);
assert.match(js, /Mostrando la selección editorial/);

// The configured home suppresses official fallback hero/category mounts, preventing visual duplication.
const visibility = {};
const activeNodes = new Map([
  ['storefrontHomepage', { hidden: true }],
  ['homepageBannerRegion', { hidden: false }],
  ['homepageFeaturedCategories', { hidden: false }],
  ['homepageEditorialSections', { hidden: false }]
]);
const renderActiveHomepage = vm.runInNewContext(`(() => {
  ${extractFunction(js, 'renderHomepage')}
  ${extractFunction(js, 'applyHomepageCtaStyle')}
  return renderHomepage;
})()`, {
  homepageConfig: previewConfig,
  renderBannerArea() {}, renderFeaturedCategories() {}, renderEditorialSections() {}, renderHomepagePreviewNotice() {},
  document: { body: { classList: { toggle(name, value) { assert.equal(name, 'sirevya-editorial-home'); assert.equal(value, true); } } } },
  node(id) { return activeNodes.get(id) || null; },
  window: { setSirevyaOfficialHomepageVisibility(value) { Object.assign(visibility, value); } }
});
renderActiveHomepage();
assert.deepEqual(visibility, { hero: true, categories: true });
assert.equal(activeNodes.get('storefrontHomepage').hidden, false);
assert.equal((html.match(/id="sirevyaLiveHomepageHero"/g) || []).length, 1);
assert.equal((html.match(/id="homepageBannerRegion"/g) || []).length, 1);

// A dedicated review banner suppresses only the duplicate local notice; generic local previews retain it.
function renderPreviewNoticeFixture(hasReviewNote) {
  const fixture = { created: 0, inserted: [], classes: [] };
  const root = {
    firstChild: { id: 'homepage-first-child' },
    classList: { add(value) { fixture.classes.push(value); } },
    insertBefore(element, before) { fixture.inserted.push({ element, before }); }
  };
  const renderNotice = vm.runInNewContext(`(() => {
    ${extractFunction(js, 'renderHomepagePreviewNotice')}
    return renderHomepagePreviewNotice;
  })()`, {
    isLocalHomepagePreview() { return true; },
    node(id) { return id === 'storefrontHomepage' ? root : null; },
    document: {
      querySelector(selector) { return selector === '.preview-review-note' && hasReviewNote ? {} : null; },
      createElement(tag) {
        fixture.created += 1;
        return { tag, attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, textContent: '' };
      }
    }
  });
  renderNotice();
  return fixture;
}
const existingReviewNotice = renderPreviewNoticeFixture(true);
assert.equal(existingReviewNotice.created, 0);
assert.equal(existingReviewNotice.inserted.length, 0, 'an existing .preview-review-note prevents a duplicate notice');
const genericPreviewNotice = renderPreviewNoticeFixture(false);
assert.equal(genericPreviewNotice.created, 1);
assert.match(genericPreviewNotice.inserted[0].element.textContent, /VISTA PREVIA LOCAL/);

// Image fallback is accessible and one-shot for hero, category and product cards.
const fallbackBinder = vm.runInNewContext(`(${extractFunction(js, 'bindHomepageImageFallbacks')})`, {
  document: { createElement() { return { className: '', attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, textContent: '' }; } }
});
for (const [kind, expected] of [['hero', 'homepage-slide-image-fallback'], ['category', 'homepage-category-image-fallback'], ['product', 'homepage-product-no-image']]) {
  const listeners = {};
  const image = {
    dataset: { homepageFallback: kind }, alt: 'Imagen de prueba', parentNode: {}, replacements: [],
    addEventListener(name, callback) { listeners[name] = callback; },
    replaceWith(node) { this.replacements.push(node); this.parentNode = null; }
  };
  fallbackBinder({ querySelectorAll: () => [image] });
  listeners.error();
  assert.equal(image.replacements[0].className, `${expected} homepage-image-fallback`);
  assert.equal(image.replacements[0].attributes.role, 'img');
  listeners.error();
  assert.equal(image.replacements.length, 1);
}

// The production ticker must override legacy hide rules, remain hidden in category routes, and keep a real motion diagnostic.
assert.match(rootHtml, /class="jmTicker"/, 'The production homepage retains the shipping and benefits ticker markup.');
assert.match(rootHtml, /sirevya-ticker-final-visibility-guard-20261228/, 'A final production style guard keeps the enabled ticker visible after legacy styles.');
assert.match(rootHtml, /body\.sirevya-category-view #sirevyaTopChrome > \.jmTicker\{display:none!important\}/, 'Category routes continue to hide the home-only ticker.');
assert.match(storefrontCss, /#sirevyaTopChrome > \.jmTicker:not\(\[hidden\]\)\s*\{[\s\S]*?display:\s*block\s*!important/, 'The production stylesheet forces the enabled ticker to render.');
assert.match(storefrontCss, /#sirevyaTopChrome > \.jmTicker \.jmTickerTrack\s*\{[\s\S]*?animation:\s*jmTickerMove 28s linear infinite\s*!important/, 'The production ticker track retains continuous motion.');
assert.match(rootHtml, /track\.getBoundingClientRect\(\)\.left/, 'The physical diagnostic measures the moving track rather than a potentially hidden message.');
assert.match(rootHtml, /franja: \$\{visibleStyle\.display\}\/\$\{visibleStyle\.visibility\}/, 'A failed diagnostic reports actual visibility and animation metrics.');
assert.match(rootHtml, /#sirevyaTopChrome > \.jmTicker \.jmTickerSequence span\{color:#7b1730!important\}/, 'Ticker messages stay legible on the white editorial strip.');
assert.match(storefrontCss, /#sirevyaTopChrome > \.jmTicker \.jmTickerSequence span \{\s*color: #7b1730 !important;/, 'The production stylesheet keeps ticker text in ruby over the white strip.');
assert.match(rootHtml, /function tickerContrastRatio/, 'The diagnostic checks real text/background contrast.');
assert.match(rootHtml, /requestAnimationFrame\(step\)/, 'The diagnostic samples motion with real animation frames.');
assert.match(rootHtml, /elapsed>=1600/, 'The diagnostic requires at least 1.6 s of real elapsed time.');
assert.match(rootHtml, /if\(document\.readyState==='complete'\)start\(\);else window\.addEventListener\('load',start/, 'The diagnostic waits for the page load before sampling.');

// New homepage styling keeps the requested Ruby/blush/white palette and contains no demo fillers or brown/cream layer.
assert.match(css, /--home-rose:\s*#7b1730/i);
assert.match(css, /--home-blush:\s*#fbf5f6/i);
assert.match(css, /--home-white:\s*#ffffff/i);
assert.match(css, /\.homepage-preview-notice/);
assert.match(css, /\.homepage-section-filter-status/);
assert.doesNotMatch(css, /homepage-demo|home-cream|#302720|#302b27|#302b2f|#786e67|#8d2947|#342c27|#752943|#eee6e0|#e8d9cd|#ead9d1|#f8f0e9|#f8f1eb|#faf7f3|#faf7fa/i);

console.log('PASS storefront_homepage_sandbox_regression: Sandbox RPC-only live home, preview-local refresh, root COP price fallback, official catalog navigation, editorial product-ID filters, deduplicated preview notice, image fallback and Ruby/blush/white styling.');
