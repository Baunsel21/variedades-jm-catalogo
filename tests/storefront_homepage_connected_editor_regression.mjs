import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('sandbox/_admin.html', 'utf8');
const runtime = fs.readFileSync('sandbox/_assets/_storefront-homepage-admin.js', 'utf8');
const productionHtml = fs.readFileSync('admin-homepage.html', 'utf8');
const productionRuntime = fs.readFileSync('admin/_assets/_storefront-homepage-admin.js', 'utf8');
const productionRenderer = fs.readFileSync('storefront-homepage.js', 'utf8');
new vm.Script(runtime, { filename: 'sandbox/_assets/_storefront-homepage-admin.js' });
new vm.Script(productionRuntime, { filename: 'admin/_assets/_storefront-homepage-admin.js' });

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

assert.match(html, /<meta name="sirevya-build-target" content="preview-local">/,
  'the preview-local build marker must remain compatible with existing sandbox guards');
assert.match(html, /_storefront-homepage-admin\.js\?v=20261210-preview-stable2/,
  'The Sandbox admin must request the refreshed debounced preview script.');
assert.match(html, /id="editor-mode-marker"[^>]*data-mode="connected"/);
assert.match(html, /SANDBOX CONECTADO/);
assert.ok(runtime.includes("previewFrame.src = '/sandbox/?editor-preview=1'"));
assert.match(runtime, /previewFrame\.onload = \(\) => \{[\s\S]*?lastConnectedPreviewSignature = '';[\s\S]*?sendConnectedPreview\(\);[\s\S]*?\};/,
  'A reloaded iframe must clear the old draft signature and receive the latest editor config exactly once.');

const remoteLoadStart = runtime.indexOf('async function loadRemoteConfig(');
const remoteLoadEnd = runtime.indexOf('async function saveRemoteConfig(', remoteLoadStart);
const remoteLoad = runtime.slice(remoteLoadStart, remoteLoadEnd);
const adminReadAt = remoteLoad.indexOf("state.client.rpc('admin_get_homepage_config')");
const authorizedAt = remoteLoad.indexOf('state.serverAuthorized = true');
const publicCatalogAt = remoteLoad.indexOf('await loadRemoteCatalogOptions(generation, expectedUser)');
assert.ok(adminReadAt >= 0 && adminReadAt < authorizedAt && authorizedAt < publicCatalogAt,
  'public catalog RPCs must run only after admin_get_homepage_config authorizes the session');
assert.match(runtime, /callPublicCatalogRpc\('get_public_catalog'\)/);
assert.match(runtime, /callPublicCatalogRpc\('get_public_category_order'\)/);
assert.match(runtime, /const CATEGORY_OPTIONS_RPC = 'admin_get_homepage_category_options'/);
assert.match(runtime, /async function callAdminCategoryOptionsRpc\(\)[\s\S]*?state\.serverAuthorized[\s\S]*?state\.loaded[\s\S]*?activeRemoteContext\(\)[\s\S]*?assertSandboxTarget\(\)[\s\S]*?state\.client\.rpc\(CATEGORY_OPTIONS_RPC\)/,
  'the supplemental category IDs RPC must be server-authorized and pinned to the exact Sandbox project');
assert.match(runtime, /callAdminCategoryOptionsRpc\(\)/);
assert.match(runtime, /No se consultan tablas|no se leen tablas/i,
  'the public RPC-only category flow must not query category tables directly');
assert.doesNotMatch(runtime, /\.from\(\s*['"]categories['"]\s*\)/i,
  'the editor must not read category tables directly');

const productId = '11111111-1111-4111-8111-111111111111';
const secondProductId = '22222222-2222-4222-8222-222222222222';
const retainedId = '33333333-3333-4333-8333-333333333333';
const normalizedProducts = vm.runInNewContext(`(() => {
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  ${extractFunction(runtime, 'normalizePreviewProducts')}
  return normalizePreviewProducts;
})()`, { Number });
const products = JSON.parse(JSON.stringify(normalizedProducts([
  { id: productId, code: 'REAL-1', name: 'Producto real A', category: 'Accesorios', quantity: 3, sale_price: 25000 },
  { id: secondProductId, code: 'REAL-2', name: 'Producto real B', category: 'Accesorios', quantity: 1 },
  { id: 'not-a-uuid', name: 'Muestra ficticia' }
])));
assert.deepEqual(products.map(row => row.id), [productId, secondProductId]);
assert.equal(products[0].category, 'Accesorios');
assert.equal(products[0].quantity, 3);

const normalizedCategories = vm.runInNewContext(`(() => {
  const CATEGORY_ID_RE = /^(0|[1-9][0-9]{0,18})$/;
  const MAX_CATEGORY_ID = 9223372036854775807n;
  ${extractFunction(runtime, 'canonicalCategoryName')}
  ${extractFunction(runtime, 'normalizeCatalogCategories')}
  return normalizeCatalogCategories;
})()`, { BigInt, Number, Map, String });
const catalogCategories = JSON.parse(JSON.stringify(normalizedCategories([
  { name: 'Accesorios', sort_order: 2 },
  { name: 'Accesorios', sort_order: 1 },
  { name: 'Ropa', sort_order: 1, category_id: '42' },
  { name: '', sort_order: 3 }
])));
assert.equal(catalogCategories.length, 2, 'public category rows should be normalized and deduplicated');
assert.equal(catalogCategories.find(row => row.name === 'Ropa').category_id, '42');

const mergedCategories = vm.runInNewContext(`(() => {
  const CATEGORY_ID_RE = /^(0|[1-9][0-9]{0,18})$/;
  const MAX_CATEGORY_ID = 9223372036854775807n;
  ${extractFunction(runtime, 'canonicalCategoryName')}
  ${extractFunction(runtime, 'normalizeCatalogCategories')}
  ${extractFunction(runtime, 'normalizeAdminCategoryOptions')}
  ${extractFunction(runtime, 'mergeCatalogCategories')}
  return mergeCatalogCategories([
    { name: 'Ropa', sort_order: 1 },
    { name: ' accesorios ', sort_order: 2 }
  ], [
    { category_id: '7', name: 'Accesorios' },
    { category_id: '8', name: 'Novedades' }
  ]);
})()`, { BigInt, Number, Map, String });
const mergedCategoryRows = JSON.parse(JSON.stringify(mergedCategories));
assert.deepEqual(mergedCategoryRows.map(row => row.name), ['Ropa', 'accesorios', 'Novedades'],
  'public category ordering should remain primary while admin-only names are appended');
assert.equal(mergedCategoryRows[1].category_id, '7', 'admin category IDs should join public options by canonical name');
assert.equal(mergedCategoryRows[2].category_id, '8', 'admin category options absent from public order should remain available');

const categoryOptionHarness = vm.runInNewContext(`(() => {
  const CATEGORY_ID_RE = /^(0|[1-9][0-9]{0,18})$/;
  const MAX_CATEGORY_ID = 9223372036854775807n;
  const state = { catalogCategories: ${JSON.stringify(mergedCategoryRows)} };
  ${extractFunction(runtime, 'categoryIdOptions')}
  return categoryIdOptions('99');
})()`, { BigInt, Set, String });
const categoryIdOptions = JSON.parse(JSON.stringify(categoryOptionHarness));
assert.ok(categoryIdOptions.some(option => option.value === '7' && /accesorios/i.test(option.label)));
assert.ok(categoryIdOptions.some(option => option.value === '99' && /ID conservado/.test(option.label)),
  'an existing configured category ID missing from the loaded catalog must stay selectable');

const newCategoryHarness = vm.runInNewContext(`(() => {
  const CATEGORY_ID_RE = /^(0|[1-9][0-9]{0,18})$/;
  const MAX_CATEGORY_ID = 9223372036854775807n;
  const state = { data: { categories: [] }, dirty: false };
  function markDirty() { state.dirty = true; }
  function renderEditors() {}
  function setStatus(message) { state.status = message; }
  ${extractFunction(runtime, 'newCategory')}
  newCategory({ category_id: '7', name: 'Accesorios' });
  return state;
})()`, { BigInt, String });
const addedCategory = JSON.parse(JSON.stringify(newCategoryHarness)).data.categories[0];
assert.equal(addedCategory.category_id, '7', 'adding a category selected by ID should prefill its validated existing ID');
assert.equal(addedCategory.display_name, 'Accesorios');

const categoryRpcGuard = vm.runInNewContext(`(() => {
  const CATEGORY_OPTIONS_RPC = 'admin_get_homepage_category_options';
  const calls = [];
  let guardCalls = 0;
  const state = {
    serverAuthorized: false, loaded: false, remoteActive: true,
    client: { rpc: async name => { calls.push(name); return { data: [{ category_id: '1', name: 'Sandbox' }] }; } }
  };
  function activeRemoteContext() { return state.remoteActive; }
  function assertSandboxTarget() { guardCalls += 1; }
  async ${extractFunction(runtime, 'callAdminCategoryOptionsRpc')}
  return { state, calls, get guardCalls() { return guardCalls; }, callAdminCategoryOptionsRpc };
})()`, { String, Error });
await assert.rejects(categoryRpcGuard.callAdminCategoryOptionsRpc(), /requieren autorización previa/);
assert.equal(categoryRpcGuard.calls.length, 0, 'category ID RPC must not execute before admin homepage authorization');
categoryRpcGuard.state.serverAuthorized = true;
categoryRpcGuard.state.loaded = true;
const authorizedCategoryOptions = await categoryRpcGuard.callAdminCategoryOptionsRpc();
assert.deepEqual(JSON.parse(JSON.stringify(categoryRpcGuard.calls)), ['admin_get_homepage_category_options']);
assert.deepEqual(JSON.parse(JSON.stringify(authorizedCategoryOptions)), [{ category_id: '1', name: 'Sandbox' }]);
assert.equal(categoryRpcGuard.guardCalls, 2, 'the exact Sandbox target must be rechecked on both sides of the admin RPC');
assert.match(runtime, /admin_get_homepage_category_options no disponible; se conservan las opciones públicas y el ingreso manual/,
  'missing supplemental admin RPC must retain a visible public/manual fallback warning');

class MockElement {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.dataset = {};
    this.attributes = {};
  }
  append(...nodes) { this.children.push(...nodes); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
}
const productControl = vm.runInNewContext(`(() => {
  const SECTION_LABELS = { best_sellers: 'Más vendidos' };
  const state = { localMode: false, localProducts: ${JSON.stringify(products)}, catalogLoadWarning: '' };
  const document = { createElement: tag => new MockElement(tag) };
  function create(tag, className = '', text = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== '') node.textContent = String(text);
    return node;
  }
  function makeField() { throw new Error('connected catalog rows should use a select'); }
  ${extractFunction(runtime, 'productIdsControl')}
  return { productIdsControl, state };
})()`, { MockElement, String, Math, Set });
const control = productControl.productIdsControl({ key: 'best_sellers', product_ids: [productId, retainedId] }, 0);
const controlText = control.children.map(node => node.textContent || '').join(' ');
assert.match(controlText, /Productos reales del catálogo Sandbox/);
const multiSelect = control.children.find(node => node.tagName === 'SELECT');
assert.ok(multiSelect?.multiple, 'connected catalogue data should render as a multi-select');
const options = multiSelect.children;
assert.ok(options.some(option => option.value === productId && option.selected));
assert.ok(options.some(option => option.value === retainedId && option.selected && /conservado/.test(option.textContent)),
  'configured IDs missing from the live catalog must remain selected and visible');
productControl.state.localMode = true;
const localControl = productControl.productIdsControl({ key: 'best_sellers', product_ids: [] }, 0);
assert.match(localControl.children[0].textContent, /Productos de muestra/,
  'local preview must clearly distinguish its sample snapshot from real Sandbox products');

const previewHarness = vm.runInNewContext(`(() => {
  const state = {
    localMode: false, loaded: true,
    data: { version: 1, categories: [
      { category_id: '7', display_name: 'Accesorios', sort_order: 0 },
      { category_id: '9', display_name: 'Ropa', sort_order: 1 }
    ] },
    catalogCategories: [{ name: 'Accesorios', category_id: '', sort_order: 1 }]
  };
  const sent = [];
  let lastConnectedPreviewSignature = '';
  const previewFrame = { contentWindow: { postMessage: (message, origin) => sent.push({ message, origin }) } };
  const window = { location: { origin: 'https://sandbox.example' } };
  ${extractFunction(runtime, 'canonicalCategoryName')}
  ${extractFunction(runtime, 'connectedPreviewCatalog')}
  ${extractFunction(runtime, 'sendConnectedPreview')}
  return { state, sent, sendConnectedPreview };
})()`, { JSON });
previewHarness.sendConnectedPreview();
previewHarness.sendConnectedPreview();
assert.equal(previewHarness.sent.length, 1, 'unchanged authentication refreshes must not resend the same draft');
const sentDraft = JSON.parse(JSON.stringify(previewHarness.sent[0].message));
assert.equal(sentDraft.type, 'SIREVYA_HOME_PREVIEW_CONFIG');
assert.equal(sentDraft.catalog.categories[0].category_name, 'Accesorios');
assert.equal(sentDraft.catalog.categories.find(category => category.category_id === '7').name, 'Accesorios',
  'connected preview must attach configured IDs to matching public category names');
assert.equal(sentDraft.catalog.categories.find(category => category.category_id === '9').category_name, 'Ropa',
  'connected preview must include configured category names and IDs known from admin config');
assert.equal(Object.hasOwn(sentDraft, 'products'), false,
  'connected preview must not inject a local or fictitious product sample');
assert.equal(previewHarness.sent[0].origin, 'https://sandbox.example');
previewHarness.state.localMode = true;
previewHarness.sendConnectedPreview();
assert.equal(previewHarness.sent.length, 1, 'local preview must not receive connected-only postMessage drafts');

const multiBannerFixture = {
  version: 1,
  slide_interval_ms: 7000,
  banners: [
    {
      id: '11111111-1111-4111-8111-111111111111', title: 'Summer', subtitle: '',
      image_url: 'https://images.example/summer.webp', mobile_image_url: '', alt_text: 'Summer banner',
      button_label: '', media_type: 'image', video_url: '', link_type: 'category', link_product_id: null,
      link_category_id: '41', link_section_key: null, external_url: '', sort_order: 0, active: true
    },
    {
      id: '22222222-2222-4222-8222-222222222222', title: 'Video campaign', subtitle: '',
      image_url: 'https://images.example/video-cover.webp', mobile_image_url: '', alt_text: 'Video campaign banner',
      button_label: '', media_type: 'video', video_url: 'https://media.example/campaign.mp4', link_type: 'section',
      link_product_id: null, link_category_id: null, link_section_key: 'best_sellers', external_url: '', sort_order: 1, active: true
    }
  ],
  categories: [
    { category_id: '41', display_name: 'Scratch category', image_url: 'https://images.example/category.webp', alt_text: 'Scratch category', is_featured: true, sort_order: 0, active: true },
    { category_id: '42', display_name: 'Other category', image_url: 'https://images.example/other-category.webp', alt_text: 'Other category', is_featured: false, sort_order: 1, active: false }
  ],
  sections: [
    { key: 'best_sellers', title: 'Best sellers', active: true, product_limit: 8, show_view_more: true, sort_order: 0, layout: 'rail', product_ids: [] },
    { key: 'promotions', title: 'Promotions', active: false, product_limit: 8, show_view_more: true, sort_order: 1, layout: 'grid', product_ids: [] },
    { key: 'favorites', title: 'Favorites', active: false, product_limit: 8, show_view_more: false, sort_order: 99, layout: 'rail', product_ids: [] },
    { key: 'special_offers', title: 'Special offers', active: false, product_limit: 8, show_view_more: true, sort_order: 2, layout: 'grid', product_ids: [] }
  ],
  presentation: {
    '11111111-1111-4111-8111-111111111111': {
      desktop: { aspect_ratio: 'wide', object_fit: 'cover', object_position: '50% 0%' },
      mobile: { aspect_ratio: 'portrait', object_fit: 'contain', object_position: '0% 100%' }
    },
    '22222222-2222-4222-8222-222222222222': {
      desktop: { aspect_ratio: 'landscape', object_fit: 'cover', object_position: '50% 50%' },
      mobile: { aspect_ratio: 'square', object_fit: 'contain', object_position: '100% 100%' }
    }
  }
};

const presentationEditorHarness = vm.runInNewContext(`(() => {
  const state = { data: ${JSON.stringify(multiBannerFixture)}, dirty: false };
  let renderCount = 0;
  function markDirty() { state.dirty = true; }
  function renderEditors() { renderCount += 1; }
  let targetedRefreshCount = 0;
  function refreshEditorCardForDependentField() { targetedRefreshCount += 1; }
  ${extractFunction(runtime, 'handleEditorInput')}
  const input = {
    tagName: 'SELECT', type: 'select-one', multiple: false, value: 'contain',
    dataset: { collection: 'presentation', index: '0', field: 'desktop.object_fit' },
    closest() { return input; }
  };
  handleEditorInput({ target: input });
  return { state, renderCount, targetedRefreshCount };
})()`, { Number, String });
const editedPresentation = JSON.parse(JSON.stringify(presentationEditorHarness));
assert.equal(editedPresentation.state.data.presentation['11111111-1111-4111-8111-111111111111'].desktop.object_fit, 'contain');
assert.equal(editedPresentation.state.data.presentation['22222222-2222-4222-8222-222222222222'].mobile.aspect_ratio, 'square',
  'editing one banner presentation must retain the other banner presentation entry');
assert.equal(editedPresentation.renderCount, 0, 'editing banner presentation must not rebuild the entire editor');
assert.equal(editedPresentation.targetedRefreshCount, 1);

const multiBannerPayloadHarness = vm.runInNewContext(`(() => {
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const CATEGORY_ID_RE = /^(0|[1-9][0-9]{0,18})$/;
  const MAX_CATEGORY_ID = 9223372036854775807n;
  const SECTION_OPTIONS = [5000, 7000, 10000];
  const SECTION_KEYS = ['best_sellers', 'promotions', 'favorites', 'special_offers'];
  const VISIBLE_SECTION_KEYS = ['best_sellers', 'promotions', 'special_offers'];
  const SECTION_LABELS = { best_sellers: 'Best sellers', promotions: 'Promotions', special_offers: 'Special offers' };
  const OBJECT_POSITION_RE = /^([0-9]{1,2}|100)% ([0-9]{1,2}|100)%$/;
  const state = { data: ${JSON.stringify(multiBannerFixture)} };
  ${extractFunction(runtime, 'integer')}
  function httpsUrl(value, { allowEmpty = false } = {}) {
    const text = String(value ?? '').trim();
    if (allowEmpty && text === '') return '';
    try {
      const parsed = new URL(text);
      return parsed.protocol === 'https:' && parsed.hostname && !parsed.username && !parsed.password ? parsed.href : '';
    } catch { return ''; }
  }
  ${extractFunction(runtime, 'safeVideoUrl')}
  ${extractFunction(runtime, 'normalizePresentation')}
  ${extractFunction(runtime, 'buildRemotePayload')}
  return buildRemotePayload();
})()`, { BigInt, Number, String, URL, Object, Set, Map });
const multiBannerPayload = JSON.parse(JSON.stringify(multiBannerPayloadHarness));
assert.deepEqual(Object.keys(multiBannerPayload.presentation).sort(), [
  '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'
].sort(), 'valid multi-banner payload must retain both banner IDs in its presentation map');
assert.equal(multiBannerPayload.presentation['11111111-1111-4111-8111-111111111111'].mobile.object_position, '0% 100%');
assert.equal(multiBannerPayload.presentation['22222222-2222-4222-8222-222222222222'].mobile.aspect_ratio, 'square');

assert.match(extractFunction(runtime, 'renderEditors'), /else scheduleConnectedPreview\(\);/,
  're-rendering editor controls should schedule one stable connected preview update');
assert.match(extractFunction(runtime, 'markDirty'), /scheduleConnectedPreview\(\)/,
  'individual edits should refresh the connected preview without rebuilding it for every intermediate event');
assert.match(runtime, /const PREVIEW_UPDATE_DELAY_MS = 420/);
assert.doesNotMatch(extractFunction(runtime, 'handleEditorInput'), /renderEditors\(\)/,
  'A select or checkbox change must not replace the entire Sandbox editor.');
assert.match(extractFunction(runtime, 'handleEditorInput'), /refreshEditorCardForDependentField\(input, collection, index\)/);
assert.match(runtime, /lastConnectedPreviewSignature/);
assert.match(runtime, /signature === lastConnectedPreviewSignature/);
assert.match(extractFunction(productionRuntime, 'handleEditorInput'), /refreshEditorCardForDependentField\(input, collection, index\)/);
assert.doesNotMatch(extractFunction(productionRuntime, 'handleEditorInput'), /renderEditors\(\)/,
  'Production and Sandbox editors must both avoid full-form redraws on every select or checkbox.');
assert.match(productionHtml, /storefront-homepage-admin\.js\?v=20261210-homepage-copy6-stable1/);
assert.match(productionRuntime, /const PREVIEW_UPDATE_DELAY_MS = 420/);
assert.match(productionRenderer, /function patchBannerCopy\(slide, banner\)/);
assert.match(productionRenderer, /function isConnectedEditorPreview\(\)/);
assert.match(productionRenderer, /copySignature/);
assert.match(productionRenderer, /mediaSignature/);
assert.doesNotMatch(productionRenderer.slice(productionRenderer.indexOf('function handleConnectedDraftMessage(event)'), productionRenderer.indexOf('function renderBannerArea()')), /bannerMediaSignature\s*=|bannerCopySignature\s*=|categorySignature\s*=|sectionSignature\s*=/,
  'Connected draft messages must preserve signatures and not force a full homepage rebuild.');

assert.match(runtime, /function scheduleConnectedPreview\(\)/);
assert.match(runtime, /if \(previewSendTimer\) window\.clearTimeout\(previewSendTimer\)/,
  'rapid changes must coalesce into one preview update');
assert.match(runtime, /previewSendTimer = window\.setTimeout\(\(\) => \{[\s\S]*?sendConnectedPreview\(\);[\s\S]*?\}, PREVIEW_UPDATE_DELAY_MS\)/);
assert.match(runtime, /verified = await state\.client\.rpc\('admin_get_homepage_config'\)/,
  'post-save readback must remain in place');
assert.match(runtime, /blob\.type !== 'image\/webp'/,
  'the existing WebP upload guard must remain in place');

const sectionOrderHarness = vm.runInNewContext(`(() => {
  const VISIBLE_SECTION_KEYS = ['best_sellers', 'promotions', 'special_offers'];
  const SECTION_LABELS = { best_sellers: 'Más vendidos', promotions: 'Promociones', special_offers: 'Ofertas especiales' };
  const state = { data: { sections: [
    { key: 'best_sellers', title: 'Más vendidos', sort_order: 0, product_limit: 8, layout: 'rail', product_ids: [], active: true, show_view_more: true },
    { key: 'promotions', title: 'Promociones', sort_order: 1, product_limit: 8, layout: 'grid', product_ids: [], active: true, show_view_more: true },
    { key: 'favorites', title: 'Favoritos', sort_order: 99, product_limit: 8, layout: 'rail', product_ids: [], active: false, show_view_more: false },
    { key: 'special_offers', title: 'Ofertas especiales', sort_order: 2, product_limit: 8, layout: 'grid', product_ids: [], active: true, show_view_more: true }
  ] }, dirty: false };
  let renderCount = 0;
  class MockElement {
    constructor(tag) { this.tagName = String(tag).toUpperCase(); this.children = []; this.dataset = {}; }
    append(...nodes) { this.children.push(...nodes); }
    querySelectorAll(selector) {
      const found = [];
      const visit = node => node.children.forEach(child => {
        if (selector === '[data-action]' && child.dataset.action) found.push(child);
        visit(child);
      });
      visit(this);
      return found;
    }
  }
  function create(tag, className = '', text = '') {
    const node = new MockElement(tag);
    node.className = className;
    if (text !== '') node.textContent = String(text);
    return node;
  }
  function makeButton(label, action) { const button = create('button', '', label); button.dataset.action = action; return button; }
  function makeField() { return create('label'); }
  function makeSelect(labelText, value, options, metadata = {}) {
    const label = create('label');
    const select = create('select');
    select.dataset.collection = metadata.collection;
    select.dataset.index = String(metadata.index);
    select.dataset.field = metadata.field;
    for (const option of options) {
      const node = create('option', '', option.label);
      node.value = option.value;
      node.selected = String(option.value) === String(value ?? '');
      select.append(node);
    }
    label.append(select);
    return label;
  }
  function productIdsControl() { return create('select'); }
  function makeCheck() { return create('input'); }
  function markDirty() { state.dirty = true; }
  function renderEditors() { renderCount += 1; }
  ${extractFunction(runtime, 'card')}
  ${extractFunction(runtime, 'sectionCard')}
  ${extractFunction(runtime, 'moveRow')}
  function orderedRows() {
    const visible = state.data.sections.filter(row => VISIBLE_SECTION_KEYS.includes(row.key)).sort((a, b) => a.sort_order - b.sort_order);
    return visible.map((row, visibleIndex) => ({ key: row.key, card: sectionCard(row, state.data.sections.findIndex(item => item.key === row.key), visibleIndex, visible.length) }));
  }
  moveRow('sections', 0, 1);
  const movedRows = orderedRows();
  const movedOrder = movedRows.map(row => row.key);
  const moveUpStates = movedRows.map(row => row.card.querySelectorAll('[data-action]')
    .find(button => button.dataset.action === 'move-up').disabled);
  moveRow('sections', 1, -1);
  const restoredOrder = state.data.sections.filter(row => VISIBLE_SECTION_KEYS.includes(row.key))
    .sort((a, b) => a.sort_order - b.sort_order).map(row => row.key);
  return { movedOrder, moveUpStates, restoredOrder, dirty: state.dirty, renderCount };
})()`, { Number, String });
const sectionOrderResult = JSON.parse(JSON.stringify(sectionOrderHarness));
assert.deepEqual(sectionOrderResult.movedOrder, ['promotions', 'best_sellers', 'special_offers'],
  'moving Más vendidos down should update the displayed section order');
assert.deepEqual(sectionOrderResult.moveUpStates, [true, false, false],
  'the first rendered section must not offer move-up while the second rendered section does');
assert.deepEqual(sectionOrderResult.restoredOrder, ['best_sellers', 'promotions', 'special_offers'],
  'moving Más vendidos back up must restore the original order');
assert.equal(sectionOrderResult.dirty, true);
assert.equal(sectionOrderResult.renderCount, 2, 'each direction of the move should refresh the editor');

console.log('PASS storefront_homepage_connected_editor_regression: authorized category-options RPC and fallback, merged IDs/public order, retained IDs, connected preview enrichment, multi-banner presentation payload, section move-control round-trip, and existing preview/save safeguards.');
