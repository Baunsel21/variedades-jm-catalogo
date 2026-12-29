import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = process.cwd();
const runtime = fs.readFileSync(`${root}/admin/_assets/_storefront-homepage-admin.js`, 'utf8');
const migration = fs.readFileSync(`${root}/supabase/migrations/20261210200000_homepage_video_and_promo_compare_prices.sql`, 'utf8');
const html = fs.readFileSync(`${root}/admin-homepage.html`, 'utf8');
const css = fs.readFileSync(`${root}/admin/_assets/_storefront-homepage-admin.css`, 'utf8');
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

function buttonStateHarness(overrides = {}) {
  const code = `(() => {
    const state = Object.assign({ localMode: false, serverAuthorized: true, loaded: true, saving: false,
      uploading: 0, session: { user: { id: '${ids.admin}' } }, remoteDraftPendingRestore: false, dirty: true,
      localDraftPersisted: false }, ${JSON.stringify(overrides)});
    function mockNode() { return { hidden: false, disabled: false, title: '', textContent: '',
      classList: { toggle() {} } }; }
    const saveButton = mockNode(), localSaveButton = mockNode(), reloadButton = mockNode(), logoutButton = mockNode();
    const nodes = { 'session-label': mockNode(), 'dirty-label': mockNode() };
    function $(id) { return nodes[id]; }
    function updateLocalDirtyLabel() {}
    ${extractFunction(runtime, 'updateButtons')}
    updateButtons();
    return { saveHidden: saveButton.hidden, saveDisabled: saveButton.disabled, saveTitle: saveButton.title,
      localSaveHidden: localSaveButton.hidden, localSaveDisabled: localSaveButton.disabled,
      dirtyLabel: nodes['dirty-label'].textContent };
  })()`;
  return JSON.parse(JSON.stringify(vm.runInNewContext(code, { Object, String })));
}

const buttonReady = buttonStateHarness();
assert.equal(buttonReady.saveHidden, false);
assert.equal(buttonReady.saveDisabled, false, 'Guardar Producción is enabled only for an authorized, loaded, dirty draft');
const buttonBackupPending = buttonStateHarness({ remoteDraftPendingRestore: true });
assert.equal(buttonBackupPending.saveDisabled, true, 'a pending older backup blocks the production-save button');
assert.match(buttonBackupPending.saveTitle, /renovar respaldo|Reaplicar respaldo anterior/);
assert.match(buttonBackupPending.dirtyLabel, /pendiente de decisión/);
assert.equal(buttonStateHarness({ dirty: false }).saveDisabled, true, 'a clean draft cannot be saved');
assert.equal(buttonStateHarness({ serverAuthorized: false }).saveDisabled, true, 'authorization is required');
assert.equal(buttonStateHarness({ loaded: false }).saveDisabled, true, 'configuration must be loaded');
assert.equal(buttonStateHarness({ saving: true }).saveDisabled, true, 'a concurrent save disables the button');
assert.equal(buttonStateHarness({ uploading: 1 }).saveDisabled, true, 'an active upload disables the button');
assert.equal(buttonStateHarness({ session: null }).saveDisabled, true, 'a live admin session is required');
const localButtonState = buttonStateHarness({ localMode: true });
assert.equal(localButtonState.saveHidden, true, 'local preview never shows the Production save button');
assert.equal(localButtonState.localSaveHidden, false);

function recoveryDecisionHarness({ action, confirmed, persistResult = true, dirty = true }) {
  const scenario = JSON.stringify({ action, confirmed, persistResult, dirty });
  const code = `(() => {
    const scenario = ${scenario};
    const oldBackup = { schema_version: 1, user_id: '${ids.admin}', saved_at: '2026-12-26T00:00:00.000Z',
      server_saved: false, config: { marker: 'older-backup' } };
    const state = { localMode: false, loaded: true, serverAuthorized: true, userId: '${ids.admin}',
      session: { user: { id: '${ids.admin}' } }, sessionEpoch: 1, generation: 2, dirty: scenario.dirty,
      revision: 4, data: { marker: 'loaded-production-config' }, remoteDraftRecord: oldBackup,
      remoteDraftPendingRestore: true, remoteDraftBackupCurrent: true, client: { rpc() { rpcCalls += 1; } } };
    const window = { confirm() { confirmCalls += 1; return scenario.confirmed; } };
    let rpcCalls = 0, confirmCalls = 0, persistCalls = 0, markDirtyCalls = 0, renderCalls = 0, updateCalls = 0, status = '', tone = '';
    function normalizeRemoteConfig(value) { return JSON.parse(JSON.stringify(value)); }
    function readRemoteDraftRecord() { return state.remoteDraftRecord; }
    function markDirty() { markDirtyCalls += 1; state.dirty = true; state.revision += 1; state.remoteDraftBackupCurrent = true; }
    function persistRemoteDraft(serverSaved) {
      persistCalls += 1;
      if (!scenario.persistResult) return false;
      state.remoteDraftRecord = { ...state.remoteDraftRecord, server_saved: !!serverSaved,
        saved_at: '2026-12-27T00:00:00.000Z', config: JSON.parse(JSON.stringify(state.data)) };
      state.remoteDraftBackupCurrent = true;
      return true;
    }
    function renderEditors() { renderCalls += 1; }
    function updateButtons() { updateCalls += 1; }
    function setStatus(message, nextTone = '') { status = String(message); tone = nextTone; }
    ${extractFunction(runtime, 'restoreRemoteDraft')}
    ${extractFunction(runtime, 'keepLoadedConfigAndReplaceRemoteDraft')}
    if (scenario.action === 'restore') restoreRemoteDraft();
    else keepLoadedConfigAndReplaceRemoteDraft();
    return { data: state.data, pending: state.remoteDraftPendingRestore, dirty: state.dirty,
      backup: state.remoteDraftRecord.config, backupSavedAt: state.remoteDraftRecord.saved_at,
      rpcCalls, confirmCalls, persistCalls, markDirtyCalls, renderCalls, updateCalls, status, tone };
  })()`;
  return JSON.parse(JSON.stringify(vm.runInNewContext(code, { JSON, Object, String })));
}

const cancelledRestore = recoveryDecisionHarness({ action: 'restore', confirmed: false, dirty: true });
assert.equal(cancelledRestore.pending, true);
assert.equal(cancelledRestore.data.marker, 'loaded-production-config', 'canceling restore leaves the visible configuration untouched');
assert.equal(cancelledRestore.backup.marker, 'older-backup', 'canceling restore preserves the previous backup');
assert.equal(cancelledRestore.markDirtyCalls, 0);
assert.equal(cancelledRestore.rpcCalls, 0, 'a recovery decision never writes to Production');
const restoredBackup = recoveryDecisionHarness({ action: 'restore', confirmed: true, dirty: true });
assert.equal(restoredBackup.pending, false, 'the pending decision clears only after explicit restore confirmation');
assert.equal(restoredBackup.data.marker, 'older-backup');
assert.equal(restoredBackup.dirty, true, 'restoring a draft remains unsaved until the separate Production save action');
assert.equal(restoredBackup.markDirtyCalls, 1);
assert.equal(restoredBackup.rpcCalls, 0);
const cancelledKeep = recoveryDecisionHarness({ action: 'keep', confirmed: false, dirty: false });
assert.equal(cancelledKeep.pending, true, 'canceling keep preserves the pending decision');
assert.equal(cancelledKeep.backup.marker, 'older-backup');
assert.equal(cancelledKeep.persistCalls, 0, 'canceling does not replace the older backup');
assert.equal(cancelledKeep.rpcCalls, 0);
const keptLoaded = recoveryDecisionHarness({ action: 'keep', confirmed: true, dirty: false });
assert.equal(keptLoaded.pending, false, 'the pending decision clears after confirming the loaded configuration');
assert.equal(keptLoaded.data.marker, 'loaded-production-config', 'keep preserves the configuration already loaded in the editor');
assert.equal(keptLoaded.backup.marker, 'loaded-production-config', 'the replacement browser backup matches the visible configuration');
assert.equal(keptLoaded.persistCalls, 1);
assert.equal(keptLoaded.rpcCalls, 0, 'renewing a local backup does not call a Production RPC');
const failedKeep = recoveryDecisionHarness({ action: 'keep', confirmed: true, persistResult: false, dirty: false });
assert.equal(failedKeep.pending, true, 'a failed backup replacement restores the pending-decision guard');
assert.equal(failedKeep.backup.marker, 'older-backup', 'failed persistence leaves the older backup intact');
assert.equal(failedKeep.rpcCalls, 0);

async function saveRpcHarness(overrides = {}) {
  const scenario = { kind: 'success', pending: false, dirty: true, authorized: true, loaded: true, session: true, ...overrides };
  const payload = { version: 1, marker: 'synthetic-homepage-config' };
  const code = `(async () => {
    const scenario = ${JSON.stringify(scenario)};
    const payload = ${JSON.stringify(payload)};
    const calls = [];
    const state = { localMode: false, loaded: scenario.loaded, serverAuthorized: scenario.authorized,
      saving: false, loading: false, uploading: 0, dirty: scenario.dirty,
      remoteDraftPendingRestore: scenario.pending, remoteDraftBackupCurrent: true,
      session: scenario.session ? { user: { id: '${ids.admin}' } } : null, userId: '${ids.admin}',
      sessionEpoch: 5, generation: 8, revision: 11, data: payload,
      client: { async rpc(name, args) {
        calls.push({ name, args: args || null });
        if (name === 'admin_save_homepage_config') {
          if (scenario.kind === 'save-error') return { error: new Error('synthetic RPC failure') };
          if (scenario.kind === 'malformed') return { data: null };
          if (scenario.kind === 'mismatch') return { data: { version: 1, marker: 'server-returned-different-config' } };
          return { data: payload };
        }
        if (name === 'admin_get_homepage_config_v2') {
          if (scenario.kind === 'readback-mismatch') return { data: { version: 1, marker: 'synthetic-readback-mismatch' } };
          return { data: payload };
        }
        return { error: new Error('unexpected synthetic RPC') };
      } } };
    let status = '', tone = '', persistedSavedBackup = false, renderCalls = 0, updateCalls = 0;
    const previewBuildMarked = true;
    function assertProductionTarget() {}
    function activeRemoteContext() { return state.session?.user?.id === state.userId; }
    function buildRemotePayload() { return JSON.parse(JSON.stringify(payload)); }
    function normalizeRemoteConfig(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('respuesta sintética debe ser un objeto');
      return JSON.parse(JSON.stringify(value));
    }
    function updateButtons() { updateCalls += 1; }
    function setStatus(message, nextTone = '') { status = String(message); tone = nextTone; }
    function persistRemoteDraft(serverSaved) { persistedSavedBackup = !!serverSaved; return true; }
    function renderEditors() { renderCalls += 1; }
    ${extractFunction(runtime, 'saveRemoteConfig')}
    await saveRemoteConfig();
    return { calls, dirty: state.dirty, pending: state.remoteDraftPendingRestore, saving: state.saving,
      status, tone, persistedSavedBackup, renderCalls, updateCalls, data: state.data };
  })()`;
  const result = await vm.runInNewContext(code, { JSON, Object, String, Error, Promise });
  return JSON.parse(JSON.stringify(result));
}

const blockedPendingSave = await saveRpcHarness({ pending: true });
assert.equal(blockedPendingSave.calls.length, 0, 'a direct save invocation is blocked while a previous backup decision is pending');
assert.equal(blockedPendingSave.dirty, true);
const blockedCleanSave = await saveRpcHarness({ dirty: false });
assert.equal(blockedCleanSave.calls.length, 0, 'a direct save invocation is blocked when there are no changes');
const blockedUnauthorizedSave = await saveRpcHarness({ authorized: false });
assert.equal(blockedUnauthorizedSave.calls.length, 0, 'a direct save invocation cannot bypass server authorization');
const malformedSaveResponse = await saveRpcHarness({ kind: 'malformed' });
assert.deepEqual(malformedSaveResponse.calls.map(call => call.name), ['admin_save_homepage_config']);
assert.equal(malformedSaveResponse.dirty, true, 'a malformed RPC response preserves unsaved changes');
assert.match(malformedSaveResponse.status, /respuesta inválida/);
assert.equal(malformedSaveResponse.persistedSavedBackup, false);
const mismatchedSaveResponse = await saveRpcHarness({ kind: 'mismatch' });
assert.deepEqual(mismatchedSaveResponse.calls.map(call => call.name), ['admin_save_homepage_config'], 'a mismatched save response is rejected before the readback RPC');
assert.equal(mismatchedSaveResponse.dirty, true);
assert.match(mismatchedSaveResponse.status, /no coincide con la configuración enviada/);
assert.equal(mismatchedSaveResponse.persistedSavedBackup, false);
const readbackMismatch = await saveRpcHarness({ kind: 'readback-mismatch' });
assert.deepEqual(readbackMismatch.calls.map(call => call.name), ['admin_save_homepage_config', 'admin_get_homepage_config_v2']);
assert.equal(readbackMismatch.dirty, true, 'a differing persisted readback keeps the draft dirty');
assert.match(readbackMismatch.status, /lectura posterior no coincide/);
assert.equal(readbackMismatch.persistedSavedBackup, false);
const successfulSave = await saveRpcHarness();
assert.deepEqual(successfulSave.calls.map(call => call.name), ['admin_save_homepage_config', 'admin_get_homepage_config_v2']);
assert.deepEqual(successfulSave.calls[0].args, { p_config: { version: 1, marker: 'synthetic-homepage-config' } });
assert.equal(successfulSave.dirty, false, 'dirty clears only after the RPC response and subsequent readback both match');
assert.equal(successfulSave.saving, false);
assert.equal(successfulSave.persistedSavedBackup, true);
assert.equal(successfulSave.renderCalls, 1);

assert.match(runtime, /if \(saved\?\.error\) throw saved\.error/);
assert.match(runtime, /admin_save_homepage_config/);
assert.match(runtime, /admin_get_homepage_config_v2/);
assert.match(runtime, /state\.remoteDraftPendingRestore/);
assert.match(runtime, /state\.remoteDraftBackupCurrent && !state\.remoteDraftPendingRestore/);
assert.match(migration, /SECURITY DEFINER[\s\S]*?auth\.uid\(\) IS NULL OR NOT public\.is_store_admin\(\)/);
assert.match(migration, /NOT EXISTS \(SELECT 1 FROM public\.products p WHERE p\.id=\(v_subitem\.value#>>'\{\}'\)::uuid\)/);
assert.match(html, /_storefront-homepage-admin\.js\?v=20261229-category-toggle-switch1/);
assert.match(runtime, /Reaplicar archivo JSON/);
assert.match(runtime, /file\.text\(\)/);
assert.doesNotMatch(runtime, /\.from\(\s*['"]products['"]\s*\)/, 'the editor continues to use guarded RPCs, not direct table writes or reads');

console.log('PASS storefront_homepage_production_editor_recovery_regression: orphan reference remains rejected until explicit draft-only removal; existing references, discounts, local backup and production RPC guards are preserved.');

assert.match(html, /id="backup-decision-notice" class="backup-decision-notice" role="alert" hidden/,
  'A pending backup decision is surfaced immediately below the sticky save toolbar');
assert.match(runtime, /backupNotice\.hidden = state\.localMode \|\| !state\.remoteDraftPendingRestore/,
  'The backup decision notice is visible only when a connected editor has an unresolved previous backup');
assert.match(runtime, /panel\.id = 'remote-draft-panel'/,
  'The toolbar notice links directly to the existing backup decision controls');
assert.match(css, /\.backup-decision-notice\[hidden\]\{display:none\}/,
  'The notice respects its hidden state and does not occupy space when no decision is pending');
