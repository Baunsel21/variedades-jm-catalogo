import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = process.cwd();
const runtime = fs.readFileSync(`${root}/admin/_assets/_storefront-homepage-admin.js`, 'utf8');
const migration = fs.readFileSync(`${root}/supabase/migrations/20261210200000_homepage_video_and_promo_compare_prices.sql`, 'utf8');
const html = fs.readFileSync(`${root}/admin-homepage.html`, 'utf8');
new vm.Script(runtime, { filename: 'admin/_assets/_storefront-homepage-admin.js' });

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

class MockElement {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.textContent = '';
  }
  append(...nodes) { this.children.push(...nodes); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
}

const ids = {
  existing: '11111111-1111-4111-8111-111111111111',
  orphan: '70d6700d-b8cb-44fa-9b09-ad7713b8035f',
  admin: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
};

const productControlHarness = vm.runInNewContext(`(() => {
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const SECTION_LABELS = { discounts: 'Descuentos' };
  const state = {
    localMode: false,
    productCatalogSource: 'production-public-catalog',
    localProducts: [{ id: '${ids.existing}', name: 'Producto sintético', code: 'SYN-1', category: 'Prueba' }]
  };
  class MockElement {
    constructor(tag) { this.tagName = String(tag).toUpperCase(); this.children = []; this.dataset = {}; this.attributes = {}; this.textContent = ''; }
    append(...nodes) { this.children.push(...nodes); }
    setAttribute(name, value) { this.attributes[name] = String(value); }
  }
  function create(tag, className = '', text = '') {
    const node = new MockElement(tag);
    node.className = className;
    if (text !== '') node.textContent = String(text);
    return node;
  }
  function makeButton(text, action, className = '', title = '') {
    const button = create('button', className, text);
    button.type = 'button';
    button.dataset.action = action;
    if (title) button.title = title;
    return button;
  }
  ${extractFunction(runtime, 'productIdsControl')}
  return productIdsControl({ key: 'discounts', product_ids: ['${ids.existing}', '${ids.orphan}'] }, 2);
})()`, { Math, Set, String, Object });

function walk(node, visit) {
  visit(node);
  for (const child of node.children || []) walk(child, visit);
}
function hasButtonInsideLabel(node, insideLabel = false) {
  const withinLabel = insideLabel || node.tagName === 'LABEL';
  if (withinLabel && node.tagName === 'BUTTON') return true;
  return (node.children || []).some(child => hasButtonInsideLabel(child, withinLabel));
}
const controlNodes = [];
walk(productControlHarness, node => controlNodes.push(node));
const multiSelect = controlNodes.find(node => node.tagName === 'SELECT');
assert.ok(multiSelect?.multiple, 'production product selector remains a multiple select');
assert.ok(multiSelect.children.some(option => option.value === ids.existing && option.selected), 'existing product remains selected');
const orphanOption = multiSelect.children.find(option => option.value === ids.orphan);
assert.ok(orphanOption?.selected && /Referencia no encontrada/.test(orphanOption.textContent), 'the missing UUID stays visible and selected, with an explicit validation warning');
const removeButton = controlNodes.find(node => node.dataset?.action === 'remove-stale-section-product');
assert.ok(removeButton, 'the UI exposes an explicit remove-from-draft action for an orphan');
assert.equal(removeButton.dataset.productId, ids.orphan);
assert.equal(removeButton.dataset.index, '2');
assert.equal(productControlHarness.tagName, 'DIV', 'the product selector and warning use a neutral wrapper, not a label containing action buttons');
assert.ok(multiSelect.attributes['aria-label'], 'the multiple select keeps an explicit accessible label');
assert.equal(hasButtonInsideLabel(productControlHarness), false, 'the draft-only remove action is not nested in a label that could activate the select');

function removalHarness(confirmed) {
  return vm.runInNewContext(`(() => {
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const SECTION_LABELS = { discounts: 'Descuentos' };
    const state = {
      localMode: false, productCatalogSource: 'production-public-catalog',
      localProducts: [{ id: '${ids.existing}' }], dirty: false, renderCount: 0, status: '',
      data: { sections: [{ key: 'discounts', product_ids: ['${ids.existing}', '${ids.orphan}'], compare_prices: { '${ids.existing}': 90000, '${ids.orphan}': 80000 } }] }
    };
    const window = { confirm: () => ${confirmed} };
    function markDirty() { state.dirty = true; }
    function renderEditors() { state.renderCount += 1; }
    function setStatus(message, tone) { state.status = String(message); state.tone = tone; }
    ${extractFunction(runtime, 'removeStaleSectionProduct')}
    const removed = removeStaleSectionProduct(0, '${ids.orphan}');
    return { state, removed };
  })()`, { Object, String });
}
const deniedRemoval = JSON.parse(JSON.stringify(removalHarness(false)));
assert.equal(deniedRemoval.removed, false, 'canceling confirmation leaves the draft unchanged');
assert.deepEqual(deniedRemoval.state.data.sections[0].product_ids, [ids.existing, ids.orphan]);
const confirmedRemoval = JSON.parse(JSON.stringify(removalHarness(true)));
assert.equal(confirmedRemoval.removed, true);
assert.deepEqual(confirmedRemoval.state.data.sections[0].product_ids, [ids.existing], 'only the confirmed orphan is removed from in-memory draft');
assert.deepEqual(confirmedRemoval.state.data.sections[0].compare_prices, { [ids.existing]: 90000 }, 'only the orphan compare-price entry is removed');
assert.equal(confirmedRemoval.state.dirty, true);
assert.equal(confirmedRemoval.state.renderCount, 1);
assert.match(confirmedRemoval.state.status, /únicamente del borrador/);
assert.equal(Object.hasOwn(confirmedRemoval.state, 'client'), false, 'the action does not call any remote client or RPC');

const storageHarness = vm.runInNewContext(`(() => {
  const PROJECT_REF = 'hnlbbtnfmbnbkcgegufa';
  const REMOTE_DRAFT_STORAGE_PREFIX = 'sirevya-homepage-production-draft-v1:' + PROJECT_REF + ':';
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const saved = new Map();
  let clearCalls = 0;
  const window = { localStorage: {
    getItem(key) { return saved.get(key) ?? null; },
    setItem(key, value) { saved.set(key, value); },
    clear() { clearCalls += 1; }
  } };
  const state = { localMode: false, loaded: true, userId: '${ids.admin}', data: { version: 1, sections: [] }, remoteDraftRecord: null, remoteDraftBackupError: '' };
  function normalizeRemoteConfig(value) { return value; }
  ${extractFunction(runtime, 'remoteDraftStorageKey')}
  ${extractFunction(runtime, 'persistRemoteDraft')}
  ${extractFunction(runtime, 'readRemoteDraftRecord')}
  ${extractFunction(runtime, 'remoteDraftNeedsRestore')}
  const key = remoteDraftStorageKey();
  const persisted = persistRemoteDraft(false);
  const record = readRemoteDraftRecord();
  const matchesLoaded = remoteDraftNeedsRestore(record);
  state.data = { version: 1, sections: [{ key: 'discounts', product_ids: ['${ids.orphan}'] }] };
  const differs = remoteDraftNeedsRestore(record);
  const beforeLocalMode = saved.size;
  state.localMode = true;
  const localModePersisted = persistRemoteDraft(false);
  return { key, persisted, record, matchesLoaded, differs, beforeLocalMode, localModePersisted, finalSize: saved.size, clearCalls };
})()`, { Date, JSON, Map, String, Error });
const storage = JSON.parse(JSON.stringify(storageHarness));
assert.match(storage.key, new RegExp(`${ids.admin}$`), 'the local backup key is scoped to the authenticated user');
assert.equal(storage.persisted, true);
assert.equal(storage.record.project_ref, 'hnlbbtnfmbnbkcgegufa');
assert.equal(storage.record.user_id, ids.admin);
assert.equal(storage.record.server_saved, false);
assert.equal(storage.matchesLoaded, false, 'a matching backup does not prompt restoration');
assert.equal(storage.differs, true, 'a divergent unsaved backup is detected without automatic restoration');
assert.equal(storage.localModePersisted, false, 'the remote draft key is not used in local preview mode');
assert.equal(storage.finalSize, storage.beforeLocalMode, 'no other storage values are cleared or changed');
assert.equal(storage.clearCalls, 0, 'localStorage.clear is never called');

const storageFailureHarness = vm.runInNewContext(`(() => {
  const PROJECT_REF = 'hnlbbtnfmbnbkcgegufa';
  const REMOTE_DRAFT_STORAGE_PREFIX = 'sirevya-homepage-production-draft-v1:' + PROJECT_REF + ':';
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const state = {
    localMode: false, loaded: true, userId: '${ids.admin}', data: { version: 1, marker: 'new-visible-edit' },
    remoteDraftRecord: { schema_version: 1, server_saved: false, config: { version: 1, marker: 'older-backup' } },
    remoteDraftBackupCurrent: true, remoteDraftBackupError: '', remoteDraftPendingRestore: false, dirty: false, revision: 0
  };
  const window = { localStorage: { setItem() { throw new Error('QuotaExceededError'); } } };
  let status = '', tone = '';
  function scheduleConnectedPreview() {}
  function updateButtons() {}
  function updateLocalDirtyLabel() {}
  function setStatus(message, nextTone = '') { status = String(message); tone = nextTone; }
  ${extractFunction(runtime, 'remoteDraftStorageKey')}
  ${extractFunction(runtime, 'persistRemoteDraft')}
  ${extractFunction(runtime, 'markDirty')}
  markDirty();
  return { status, tone, backupCurrent: state.remoteDraftBackupCurrent, visibleMarker: state.data.marker, oldBackup: state.remoteDraftRecord.config.marker };
})()`, { Date, JSON, String, Error });
const storageFailure = JSON.parse(JSON.stringify(storageFailureHarness));
assert.equal(storageFailure.tone, 'error', 'storage failure is shown as an actionable error');
assert.match(storageFailure.status, /No cierres esta página/);
assert.match(storageFailure.status, /Producción no se ha modificado/);
assert.equal(storageFailure.backupCurrent, false, 'a previous backup is no longer reported as current after a failed write');
assert.equal(storageFailure.visibleMarker, 'new-visible-edit', 'the unsaved in-memory editor content stays intact');
assert.equal(storageFailure.oldBackup, 'older-backup', 'a failed write does not overwrite the older local backup');

assert.match(runtime, /if \(saved\?\.error\) throw saved\.error/);
assert.match(runtime, /admin_save_homepage_config/);
assert.match(runtime, /admin_get_homepage_config_v2/);
assert.match(runtime, /state\.remoteDraftPendingRestore/);
assert.match(runtime, /state\.remoteDraftBackupCurrent && !state\.remoteDraftPendingRestore/);
assert.match(migration, /SECURITY DEFINER[\s\S]*?auth\.uid\(\) IS NULL OR NOT public\.is_store_admin\(\)/);
assert.match(migration, /NOT EXISTS \(SELECT 1 FROM public\.products p WHERE p\.id=\(v_subitem\.value#>>'\{\}'\)::uuid\)/);
assert.match(html, /_storefront-homepage-admin\.js\?v=20261226-draft-recovery1/);
assert.doesNotMatch(runtime, /\.from\(\s*['"]products['"]\s*\)/, 'the editor continues to use guarded RPCs, not direct table writes or reads');

console.log('PASS storefront_homepage_production_editor_recovery_regression: orphan reference remains rejected until explicit draft-only removal; existing references, discounts, local backup and production RPC guards are preserved.');
