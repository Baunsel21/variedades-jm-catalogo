import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { patchPrivateSandboxAdminSaveConfirmation } from '../scripts/private_sandbox_admin_save_confirmation_patch.mjs';
import { patchPrivateSandboxAdminCreateGuard } from '../scripts/private_sandbox_admin_create_guard_patch.mjs';

const rootAdminSource = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const patchedAdminSource = patchPrivateSandboxAdminCreateGuard(patchPrivateSandboxAdminSaveConfirmation(rootAdminSource));
assert.doesNotMatch(rootAdminSource, /privateSandboxProductSaveInFlight/,
  'the root/Production admin source must not receive the private Sandbox reentry guard');

function extractFunction(source, name) {
  const marker = `async function ${name}(`;
  let start = source.indexOf(marker);
  assert.notEqual(start, -1, `missing function ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (lineComment) {
      if (char === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') { blockComment = false; index += 1; }
      continue;
    }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = '';
      continue;
    }
    if (char === '/' && next === '/') { lineComment = true; index += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; index += 1; continue; }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.fail(`unclosed function ${name}`);
}

const saveFunctionSource = extractFunction(patchedAdminSource, 'guardarProducto');
function makeHarness(outcome) {
  const alerts = [];
  const toasts = [];
  const writes = [];
  let cleanupCount = 0;
  const store = { product: { id: 'product-1', name: 'Antes' } };
  const fields = new Map();
  const field = (value = '') => ({ value, files: [], setCustomValidity() {}, reportValidity() {}, focus() {} });
  for (const [id, value] of Object.entries({
    pNombre: 'Producto sintético', pCategoria: 'Sandbox', pColores: '', pTallas: '', pCantidad: '2',
    pCompra: '0', pVenta: '1000', pUbicacion: '', pDescripcion: '', pGuiaTallas: '', pFoto: '', pGuiaTallasFoto: ''
  })) fields.set(id, field(value));
  const context = vm.createContext({
    adminSessionUserId: 'admin-1', adminAuthEpoch: 4, editingProductImageLoadToken: 9, editingId: 'product-1',
    privateSandboxProductSaveInFlight: false,
    adminAuthOperationStillCurrent: () => true,
    variantEditorCollisionError: '', variantDraft: [], variantMemory: [], variantPhotoPreparedFiles: new Map(),
    editingSizeGuideImagePath: '', sizeGuideImageRemoveRequested: false,
    productos: [{ id: 'product-1', name: 'Antes', category: 'Sandbox', image_url: '', size_guide_image: '', variants: [] }],
    document: {
      querySelectorAll: () => [],
      querySelector: () => null
    },
    $: id => {
      if (!fields.has(id)) fields.set(id, field());
      return fields.get(id);
    },
    alert: message => { alerts.push(String(message)); },
    toast: message => { toasts.push(String(message)); },
    confirm: () => true,
    normalizeVariantHex: value => String(value || ''),
    normalizeVariantText: value => String(value || '').trim(),
    variantKey: (color, size) => `${String(color || '').toLowerCase()}||${String(size || '').toLowerCase()}`,
    parseVariants: value => Array.isArray(value) ? value : [],
    collectVariantDraft: () => [],
    hiddenAdminVariantsWithData: () => [],
    selectedVariantFiles: () => ({}),
    prepareProductImageForUpload: async () => {},
    totalVariantStock: rows => rows.reduce((sum, row) => sum + (Number(row.stock) || 0), 0),
    imageObjectKey: value => String(value || '').trim(),
    adminAuthOperationStillCurrent: () => true,
    notifyPublicCatalogChanged() {},
    limpiarProducto() { cleanupCount += 1; },
    cargarTodo: async () => {},
    show() {},
    renderVariantEditor() {},
    sb: {
      auth: { getUser: async () => ({ data: { user: { id: 'admin-1' } }, error: null }) },
      from(table) {
        assert.equal(table, 'products');
        const query = {
          update(payload) { writes.push(payload); return query; },
          eq(column, id) { assert.equal(column, 'id'); assert.equal(id, 'product-1'); return query; },
          select(columns) { assert.equal(columns, 'id'); return query; },
          async maybeSingle() {
            if (outcome === 'success') {
              store.product = { ...store.product, ...writes.at(-1) };
              return { data: { id: 'product-1' }, error: null };
            }
            if (outcome === 'applied-no-row') {
              store.product = { ...store.product, ...writes.at(-1) };
              return { data: null, error: null };
            }
            if (outcome === 'rls-error') return { data: null, error: { code: '42501', message: 'permission denied by row-level security' } };
            return { data: null, error: null };
          }
        };
        return query;
      }
    }
  });
  vm.runInContext(saveFunctionSource, context);
  return { context, alerts, toasts, writes, store, fields, cleanupCount: () => cleanupCount };
}

const success = makeHarness('success');
await vm.runInContext('guardarProducto(false)', success.context);
assert.equal(success.toasts[0], 'Producto actualizado correctamente');
assert.equal(success.alerts.length, 0);
assert.equal(success.writes.length, 1);
assert.equal(success.cleanupCount(), 1, 'a confirmed product update may clear the form');

for (const outcome of ['no-row', 'rls-error']) {
  const failed = makeHarness(outcome);
  await vm.runInContext('guardarProducto(false)', failed.context);
  assert.equal(failed.toasts.length, 0, `${outcome} must never report success`);
  assert.equal(failed.alerts.length, 1, `${outcome} must surface a reviewable error`);
  assert.equal(failed.cleanupCount(), 0, `${outcome} must preserve the editor form`);
  assert.equal(failed.context.editingId, 'product-1', `${outcome} must stay in edit mode`);
  assert.equal(failed.fields.get('pNombre').value, 'Producto sintético', `${outcome} must retain the user's product data`);
}

const ambiguous = makeHarness('applied-no-row');
await vm.runInContext('guardarProducto(false)', ambiguous.context);
assert.equal(ambiguous.store.product.name, 'Producto sintético',
  'the simulated update may persist even though the response contains no row');
assert.equal(ambiguous.toasts.length, 0, 'an ambiguous response must not display success');
assert.match(ambiguous.alerts[0], /pudo haberse aplicado/,
  'the user must be warned that a failed confirmation may follow a committed update');
assert.match(ambiguous.alerts[0], /No lo crees de nuevo/,
  'the existing retry guidance must prevent duplicate product creation');
assert.equal(ambiguous.cleanupCount(), 0, 'an ambiguous committed update must retain the editor form');
assert.equal(ambiguous.context.editingId, 'product-1', 'an ambiguous update must remain an edit, not become a new product');
assert.equal(ambiguous.fields.get('pNombre').value, 'Producto sintético',
  "an ambiguous update must preserve the user's product data for review");

function makeCreateHarness(options = {}) {
  const alerts = [];
  const toasts = [];
  const insertPayloads = [];
  let cleanupCount = 0;
  let signalInsertStarted;
  const insertStarted = new Promise(resolve => { signalInsertStarted = resolve; });
  const fields = new Map();
  const field = (value = '') => ({ value, files: [], textContent: '', setCustomValidity() {}, reportValidity() {}, focus() {} });
  for (const [id, value] of Object.entries({
    pNombre: 'Producto nuevo', pCategoria: 'Sandbox', pColores: '', pTallas: '', pCantidad: '2',
    pCompra: '0', pVenta: '1000', pUbicacion: '', pDescripcion: '', pGuiaTallas: '', pFoto: '', pGuiaTallasFoto: ''
  })) fields.set(id, field(value));

  let context;
  context = vm.createContext({
    adminSessionUserId: 'admin-1', adminAuthEpoch: 4, editingProductImageLoadToken: 9, editingId: null,
    privateSandboxProductSaveInFlight: false,
    adminAuthOperationStillCurrent: () => true,
    variantEditorCollisionError: '', variantDraft: [], variantMemory: [], variantPhotoPreparedFiles: new Map(),
    editingSizeGuideImagePath: '', sizeGuideImageRemoveRequested: false, productos: [],
    document: {
      querySelectorAll: () => [],
      querySelector: selector => selector === '#variantEditorRows .variantAdminStock' ? null : {}
    },
    $: id => {
      if (!fields.has(id)) fields.set(id, field());
      return fields.get(id);
    },
    alert: message => { alerts.push(String(message)); },
    toast: message => { toasts.push(String(message)); },
    confirm: () => true,
    normalizeVariantHex: value => String(value || ''),
    normalizeVariantText: value => String(value || '').trim(),
    variantKey: (color, size) => `${String(color || '').toLowerCase()}||${String(size || '').toLowerCase()}`,
    parseVariants: value => Array.isArray(value) ? value : [],
    collectVariantDraft: () => [],
    hiddenAdminVariantsWithData: () => [],
    selectedVariantFiles: () => ({}),
    prepareProductImageForUpload: async () => {},
    totalVariantStock: rows => rows.reduce((sum, row) => sum + (Number(row.stock) || 0), 0),
    imageObjectKey: value => String(value || '').trim(),
    nextCode: async () => 'SBX-001',
    categoryPrefix: () => 'SBX',
    esErrorCodigoDuplicado: () => false,
    notifyPublicCatalogChanged() {},
    limpiarProducto() { cleanupCount += 1; context.editingId = null; },
    cargarTodo: async () => {},
    show() {},
    renderVariantEditor() {},
    sb: {
      auth: { getUser: async () => ({ data: { user: { id: 'admin-1' } }, error: null }) },
      from(table) {
        assert.equal(table, 'products');
        const query = {
          insert(payload) { insertPayloads.push(payload); return query; },
          select() { return query; },
          async single() {
            const attempt = insertPayloads.length;
            if (attempt === 1) signalInsertStarted();
            if (typeof options.onInsert === 'function') return options.onInsert(insertPayloads.at(-1), attempt);
            return { data: { id: `created-${attempt}` }, error: null };
          }
        };
        return query;
      }
    }
  });
  vm.runInContext(saveFunctionSource, context);
  return { context, alerts, toasts, insertPayloads, insertStarted, cleanupCount: () => cleanupCount };
}

let releaseConcurrentInsert;
const concurrentInsertGate = new Promise(resolve => { releaseConcurrentInsert = resolve; });
const concurrentCreate = makeCreateHarness({
  async onInsert(_payload, attempt) {
    if (attempt === 1) await concurrentInsertGate;
    return { data: { id: `created-${attempt}` }, error: null };
  }
});
const firstCreate = vm.runInContext('guardarProducto(false)', concurrentCreate.context);
await concurrentCreate.insertStarted;
const reentrantCreateResult = await vm.runInContext('guardarProducto(false)', concurrentCreate.context);
assert.equal(reentrantCreateResult, false, 'a second submit during an in-flight create must be rejected');
assert.equal(concurrentCreate.insertPayloads.length, 1, 'concurrent clicks must not issue a second products insert');
assert.ok(concurrentCreate.toasts.some(message => /Ya hay un guardado de producto en curso/.test(message)),
  'the rejected reentry must explain that a product save is already running');
releaseConcurrentInsert();
await firstCreate;
assert.equal(concurrentCreate.context.privateSandboxProductSaveInFlight, false,
  'a confirmed create must release the private reentry guard');
assert.equal(concurrentCreate.cleanupCount(), 1);
await vm.runInContext('guardarProducto(false)', concurrentCreate.context);
assert.equal(concurrentCreate.insertPayloads.length, 2,
  'a later intentional create must succeed after the previous save releases the guard');

const failedThenRetried = makeCreateHarness({
  async onInsert(_payload, attempt) {
    if (attempt === 1) return { data: null, error: { message: 'synthetic insert failure' } };
    return { data: { id: `created-${attempt}` }, error: null };
  }
});
await vm.runInContext('guardarProducto(false)', failedThenRetried.context);
assert.equal(failedThenRetried.context.privateSandboxProductSaveInFlight, false,
  'a failed insert must release the private reentry guard');
assert.match(failedThenRetried.alerts[0], /synthetic insert failure/);
await vm.runInContext('guardarProducto(false)', failedThenRetried.context);
assert.equal(failedThenRetried.insertPayloads.length, 2,
  'a new attempt must be possible after the earlier insert fails');
assert.equal(failedThenRetried.context.privateSandboxProductSaveInFlight, false);

console.log('PASS private_sandbox_admin_save_confirmation_behavior_regression: confirmed-row updates, ambiguous/error preservation, concurrent create reentry rejection, and guard release after success/failure.');
