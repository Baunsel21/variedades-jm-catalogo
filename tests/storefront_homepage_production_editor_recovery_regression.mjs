import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = process.cwd();
const runtime = fs.readFileSync(`${root}/admin/_assets/_storefront-homepage-admin.js`, 'utf8');
const migration = fs.readFileSync(`${root}/supabase/migrations/20261210200000_homepage_video_and_promo_compare_prices.sql`, 'utf8');
const html = fs.readFileSync(`${root}/admin-homepage.html`, 'utf8');
new vm.Script(runtime, { filename: 'admin/_assets/_storefront-homepage-admin.js' });

function extractFunction(source, name) {
  let start = source.indexOf(`async function ${name}(`);
  if (start === -1) start = source.indexOf(`function ${name}(`);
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
  const remoteDraftMemory = new Map();
  let clearCalls = 0;
  const window = { localStorage: {
    getItem(key) { return saved.get(key) ?? null; },
    setItem(key, value) { saved.set(key, value); },
    clear() { clearCalls += 1; }
  } };
  const state = { localMode: false, loaded: true, userId: '${ids.admin}', data: { version: 1, sections: [] }, remoteDraftRecord: null, remoteDraftBackupError: '' };
  function normalizeRemoteConfig(value) { return value; }
  ${extractFunction(runtime, 'remoteDraftStorageKey')}
  ${extractFunction(runtime, 'validRemoteDraftRecord')}
  ${extractFunction(runtime, 'persistRemoteDraft')}
  ${extractFunction(runtime, 'readRemoteDraftRecord')}
  ${extractFunction(runtime, 'remoteDraftNeedsRestore')}
  const key = remoteDraftStorageKey();
  const persisted = persistRemoteDraft(false);
  const record = readRemoteDraftRecord();
  const matchesLoaded = remoteDraftNeedsRestore(record);
  state.data = { version: 1, sections: [{ key: 'discounts', product_ids: ['${ids.orphan}'] }] };
  const differs = remoteDraftNeedsRestore(record);
  const foreignRecord = readRemoteDraftRecord('${ids.orphan}');
  const beforeLocalMode = saved.size;
  state.localMode = true;
  const localModePersisted = persistRemoteDraft(false);
  return { key, persisted, record, matchesLoaded, differs, foreignRecord, beforeLocalMode, localModePersisted, finalSize: saved.size, clearCalls };
})()`, { Date, JSON, Map, String, Error });
const storage = JSON.parse(JSON.stringify(storageHarness));
assert.match(storage.key, new RegExp(`${ids.admin}$`), 'the local backup key is scoped to the authenticated user');
assert.equal(storage.persisted, true);
assert.equal(storage.record.project_ref, 'hnlbbtnfmbnbkcgegufa');
assert.equal(storage.record.user_id, ids.admin);
assert.equal(storage.record.server_saved, false);
assert.equal(storage.matchesLoaded, false, 'a matching backup does not prompt restoration');
assert.equal(storage.differs, true, 'a divergent unsaved backup is detected without automatic restoration');
assert.equal(storage.foreignRecord, null, 'a draft is never read under another user ID');
assert.equal(storage.localModePersisted, false, 'the remote draft key is not used in local preview mode');
assert.equal(storage.finalSize, storage.beforeLocalMode, 'no other storage values are cleared or changed');
assert.equal(storage.clearCalls, 0, 'localStorage.clear is never called');

const storageFailureFixedTimestamp = Date.parse('2026-12-26T00:00:00.000Z');
const StorageFailureDate = class extends Date {
  constructor(...args) { super(...(args.length ? args : [storageFailureFixedTimestamp])); }
  static now() { return storageFailureFixedTimestamp; }
};
const storageFailureHarness = vm.runInNewContext(`(() => {
  const PROJECT_REF = 'hnlbbtnfmbnbkcgegufa';
  const REMOTE_DRAFT_STORAGE_PREFIX = 'sirevya-homepage-production-draft-v1:' + PROJECT_REF + ':';
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const remoteDraftMemory = new Map();
  const key = REMOTE_DRAFT_STORAGE_PREFIX + '${ids.admin}';
  const oldRecord = { schema_version: 1, project_ref: PROJECT_REF, user_id: '${ids.admin}', saved_at: '2026-12-26T00:00:00.000Z', server_saved: false, config: { version: 1, marker: 'older-backup' } };
  const local = new Map([[key, JSON.stringify(oldRecord)]]);
  const session = new Map();
  const state = { localMode: false, loaded: true, userId: '${ids.admin}', data: { version: 1, marker: 'new-visible-edit' }, remoteDraftRecord: oldRecord,
    remoteDraftBackupCurrent: true, remoteDraftBackupPersistent: true, remoteDraftBackupStorage: 'localStorage', remoteDraftBackupError: '',
    remoteDraftPendingRestore: false, dirty: false, revision: 0 };
  const window = {
    localStorage: { getItem(key) { return local.get(key) ?? null; }, setItem() { throw new Error('QuotaExceededError'); } },
    sessionStorage: { getItem(key) { return session.get(key) ?? null; }, setItem(key, value) { session.set(key, value); } }
  };
  let status = '', tone = '';
  function scheduleConnectedPreview() {}
  function updateButtons() {}
  function updateLocalDirtyLabel() {}
  function setStatus(message, nextTone = '') { status = String(message); tone = nextTone; }
  ${extractFunction(runtime, 'remoteDraftStorageKey')}
  ${extractFunction(runtime, 'validRemoteDraftRecord')}
  ${extractFunction(runtime, 'persistRemoteDraft')}
  ${extractFunction(runtime, 'readRemoteDraftRecord')}
  ${extractFunction(runtime, 'blockLogoutWithoutDraftBackup')}
  ${extractFunction(runtime, 'markDirty')}
  markDirty();
  const recovered = readRemoteDraftRecord();
  const logoutBlocked = blockLogoutWithoutDraftBackup();
  return { status, tone, backupCurrent: state.remoteDraftBackupCurrent, backupPersistent: state.remoteDraftBackupPersistent,
    backupStorage: state.remoteDraftBackupStorage, visibleMarker: state.data.marker, recoveredMarker: recovered?.config?.marker,
    oldBackup: JSON.parse(local.get(key)).config.marker, sessionMarker: JSON.parse(session.get(key)).config.marker,
    oldSavedAt: oldRecord.saved_at, sessionSavedAt: JSON.parse(session.get(key)).saved_at, recoveredSavedAt: recovered?.saved_at, logoutBlocked };
})()`, { Date: StorageFailureDate, JSON, Map, String, Error });
const storageFailure = JSON.parse(JSON.stringify(storageFailureHarness));
assert.equal(storageFailure.tone, 'working', 'sessionStorage fallback is disclosed as temporary but recoverable');
assert.match(storageFailure.status, /sessionStorage/);
assert.match(storageFailure.status, /Producción no se ha modificado/);
assert.equal(storageFailure.backupCurrent, true, 'the fallback contains the current draft');
assert.equal(storageFailure.backupPersistent, true, 'sessionStorage is treated as persisted while this tab remains open');
assert.equal(storageFailure.backupStorage, 'sessionStorage');
assert.equal(storageFailure.visibleMarker, 'new-visible-edit', 'the unsaved in-memory editor content stays intact');
assert.equal(storageFailure.oldBackup, 'older-backup', 'a failed localStorage write does not overwrite the older local backup');
assert.equal(storageFailure.sessionMarker, 'new-visible-edit', 'the latest draft is persisted in the same user-scoped sessionStorage key');
assert.equal(storageFailure.recoveredMarker, 'new-visible-edit', 'the newest session fallback wins over an older local backup');
assert.equal(Date.parse(storageFailure.sessionSavedAt), storageFailureFixedTimestamp + 1, 'a fallback saved in the same millisecond is assigned a strictly newer timestamp');
assert.equal(storageFailure.recoveredSavedAt, storageFailure.sessionSavedAt, 'the equal-millisecond collision recovers the new session draft, not the older local record');
assert.equal(storageFailure.logoutBlocked, false, 'manual logout is allowed when sessionStorage holds the latest draft');

const memoryFailureHarness = vm.runInNewContext(`(() => {
  const PROJECT_REF = 'hnlbbtnfmbnbkcgegufa';
  const REMOTE_DRAFT_STORAGE_PREFIX = 'sirevya-homepage-production-draft-v1:' + PROJECT_REF + ':';
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const remoteDraftMemory = new Map();
  const key = REMOTE_DRAFT_STORAGE_PREFIX + '${ids.admin}';
  const oldRecord = { schema_version: 1, project_ref: PROJECT_REF, user_id: '${ids.admin}', saved_at: '2026-12-26T00:00:00.000Z', server_saved: false, config: { version: 1, marker: 'older-backup' } };
  const local = new Map([[key, JSON.stringify(oldRecord)]]);
  const state = { localMode: false, loaded: true, userId: '${ids.admin}', data: { marker: 'new-visible-edit' }, remoteDraftRecord: oldRecord,
    remoteDraftBackupCurrent: true, remoteDraftBackupPersistent: true, remoteDraftBackupStorage: 'localStorage', remoteDraftBackupError: '',
    remoteDraftPendingRestore: false, dirty: false, revision: 0 };
  const window = {
    localStorage: { getItem(key) { return local.get(key) ?? null; }, setItem() { throw new Error('QuotaExceededError'); } },
    sessionStorage: { getItem() { return null; }, setItem() { throw new Error('SecurityError'); } }
  };
  let status = '', tone = '';
  function scheduleConnectedPreview() {}
  function updateButtons() {}
  function updateLocalDirtyLabel() {}
  function setStatus(message, nextTone = '') { status = String(message); tone = nextTone; }
  ${extractFunction(runtime, 'remoteDraftStorageKey')}
  ${extractFunction(runtime, 'validRemoteDraftRecord')}
  ${extractFunction(runtime, 'persistRemoteDraft')}
  ${extractFunction(runtime, 'readRemoteDraftRecord')}
  ${extractFunction(runtime, 'blockLogoutWithoutDraftBackup')}
  ${extractFunction(runtime, 'markDirty')}
  markDirty();
  const recovered = readRemoteDraftRecord();
  const logoutBlocked = blockLogoutWithoutDraftBackup();
  const backupCurrent = state.remoteDraftBackupCurrent;
  const backupPersistent = state.remoteDraftBackupPersistent;
  const backupStorage = state.remoteDraftBackupStorage;
  const foreignRecord = readRemoteDraftRecord('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  return { status, tone, backupCurrent, backupPersistent, backupStorage, visibleMarker: state.data.marker, recoveredMarker: recovered?.config?.marker,
    oldBackup: JSON.parse(local.get(key)).config.marker, logoutBlocked, foreignRecord };
})()`, { Date, JSON, Map, String, Error });
const memoryFailure = JSON.parse(JSON.stringify(memoryFailureHarness));
assert.equal(memoryFailure.tone, 'error', 'memory-only backup is shown as an actionable error');
assert.match(memoryFailure.status, /Cierre de sesión bloqueado/);
assert.equal(memoryFailure.backupCurrent, false, 'no persistent storage is reported as a current persisted backup');
assert.equal(memoryFailure.backupPersistent, false);
assert.equal(memoryFailure.backupStorage, 'memory');
assert.equal(memoryFailure.visibleMarker, 'new-visible-edit', 'the visible in-memory edit remains recoverable');
assert.equal(memoryFailure.recoveredMarker, 'new-visible-edit', 'same-user in-memory fallback can be recovered');
assert.equal(memoryFailure.oldBackup, 'older-backup', 'neither failed write overwrites the prior local backup');
assert.equal(memoryFailure.logoutBlocked, true, 'manual logout is blocked if no persistent backup exists');
assert.equal(memoryFailure.foreignRecord, null, 'memory backup is never returned for another user ID');

async function importHarness({ record, confirmed = true, fileSize } = {}) {
  const raw = JSON.stringify(record);
  const size = fileSize ?? new TextEncoder().encode(raw).byteLength;
  const harness = await vm.runInNewContext(`(async () => {
    const PROJECT_REF = 'hnlbbtnfmbnbkcgegufa';
    const REMOTE_DRAFT_STORAGE_PREFIX = 'sirevya-homepage-production-draft-v1:' + PROJECT_REF + ':';
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const state = {
      localMode: false, loaded: true, serverAuthorized: true, saving: false, loading: false, uploading: 0,
      userId: '${ids.admin}', sessionEpoch: 3, generation: 7, session: { user: { id: '${ids.admin}' } },
      remoteDraftPendingRestore: true, remoteDraftBackupCurrent: true, remoteDraftBackupError: '',
      dirty: false, revision: 0, data: { marker: 'previous-screen' }, client: { async rpc() { rpcCalls += 1; } }
    };
    const values = new Map([['unrelated-key', 'preserve-me']]);
    const window = { confirm: () => ${confirmed}, localStorage: {
      getItem(key) { return values.get(key) ?? null; },
      setItem(key, value) { values.set(key, value); }
    } };
    let rpcCalls = 0, renderCount = 0, status = '', tone = '';
    function normalizeRemoteConfig(config) { return JSON.parse(JSON.stringify(config)); }
    function activeRemoteContext() { return state.session?.user?.id === state.userId; }
    function markDirty() {
      state.dirty = true;
      state.revision += 1;
      const key = remoteDraftStorageKey();
      const saved = { schema_version: 1, project_ref: PROJECT_REF, user_id: state.userId,
        saved_at: new Date().toISOString(), server_saved: false, config: state.data };
      window.localStorage.setItem(key, JSON.stringify(saved));
      state.remoteDraftRecord = saved;
      state.remoteDraftBackupCurrent = true;
    }
    function renderEditors() { renderCount += 1; }
    function setStatus(message, nextTone = '') { status = String(message); tone = nextTone; }
    ${extractFunction(runtime, 'remoteDraftStorageKey')}
    ${extractFunction(runtime, 'normalizeImportedRemoteDraftRecord')}
    ${extractFunction(runtime, 'importRemoteDraftFile')}
    const file = { size: ${size}, async text() { return ${JSON.stringify(raw)}; } };
    const result = await importRemoteDraftFile(file);
    const key = remoteDraftStorageKey();
    return { result, data: state.data, pending: state.remoteDraftPendingRestore, backupCurrent: state.remoteDraftBackupCurrent,
      local: JSON.parse(values.get(key) || 'null'), unrelated: values.get('unrelated-key'), rpcCalls, renderCount, status, tone };
  })()`, { Date, JSON, Map, Set, TextEncoder, String, Error, Number, Object });
  return JSON.parse(JSON.stringify(harness));
}

const importedRecord = {
  schema_version: 1, project_ref: 'hnlbbtnfmbnbkcgegufa', user_id: ids.admin,
  saved_at: '2026-12-26T00:00:00.000Z', server_saved: true,
  config: { version: 1, marker: 'imported-json', sections: [] }
};
const imported = await importHarness({ record: importedRecord });
assert.equal(imported.result, true, 'a matching downloaded JSON backup can be reapplied explicitly');
assert.equal(imported.data.marker, 'imported-json');
assert.equal(imported.pending, false);
assert.equal(imported.local.server_saved, false, 'an imported saved file becomes a local unsaved draft, never an assertion of current Production');
assert.equal(imported.local.config.marker, 'imported-json');
assert.equal(imported.unrelated, 'preserve-me', 'import changes only the project/user draft key');
assert.equal(imported.rpcCalls, 0, 'JSON import never calls an RPC or writes Production');
assert.equal(imported.renderCount, 1);
assert.match(imported.status, /Producción no se modificó/);

const foreignRecord = { ...importedRecord, user_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };
const rejectedForeign = await importHarness({ record: foreignRecord });
assert.equal(rejectedForeign.result, false, 'a backup belonging to another user is rejected');
assert.equal(rejectedForeign.data.marker, 'previous-screen', 'a foreign file cannot replace the visible configuration');
assert.equal(rejectedForeign.local, null, 'a foreign file cannot overwrite the local backup');
assert.equal(rejectedForeign.rpcCalls, 0);
assert.match(rejectedForeign.status, /proyecto y usuario autenticados/);

const cancelled = await importHarness({ record: importedRecord, confirmed: false });
assert.equal(cancelled.result, false);
assert.equal(cancelled.data.marker, 'previous-screen', 'declining the confirmation leaves the visible draft unchanged');
assert.equal(cancelled.local, null, 'declining the confirmation leaves localStorage unchanged');
assert.equal(cancelled.rpcCalls, 0);

const oversized = await importHarness({ record: importedRecord, fileSize: 2 * 1024 * 1024 + 1 });
assert.equal(oversized.result, false, 'oversized backup files are rejected before parsing');
assert.equal(oversized.data.marker, 'previous-screen');
assert.equal(oversized.rpcCalls, 0);

assert.match(runtime, /if \(saved\?\.error\) throw saved\.error/);
assert.match(runtime, /admin_save_homepage_config/);
assert.match(runtime, /admin_get_homepage_config_v2/);
assert.match(runtime, /state\.remoteDraftPendingRestore/);
assert.match(runtime, /state\.remoteDraftBackupCurrent && !state\.remoteDraftPendingRestore/);
assert.match(migration, /SECURITY DEFINER[\s\S]*?auth\.uid\(\) IS NULL OR NOT public\.is_store_admin\(\)/);
assert.match(migration, /NOT EXISTS \(SELECT 1 FROM public\.products p WHERE p\.id=\(v_subitem\.value#>>'\{\}'\)::uuid\)/);
assert.match(html, /_storefront-homepage-admin\.js\?v=20261226-draft-recovery2/);
assert.match(runtime, /Reaplicar archivo JSON/);
assert.match(runtime, /file\.text\(\)/);
assert.doesNotMatch(runtime, /\.from\(\s*['"]products['"]\s*\)/, 'the editor continues to use guarded RPCs, not direct table writes or reads');

console.log('PASS storefront_homepage_production_editor_recovery_regression: orphan reference remains rejected until explicit draft-only removal; existing references, discounts, local backup and production RPC guards are preserved.');
