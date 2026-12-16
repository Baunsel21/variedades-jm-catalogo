import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

function extractFunction(source, signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, 'missing ' + signature);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.fail('unclosed ' + signature);
}

const save = extractFunction(admin, 'async function guardarProducto(');
const clear = extractFunction(admin, 'function limpiarProducto()');

assert.match(save, /guardarProducto\._sirevyaSaveState/);
assert.match(save, /if\(saveState\.inFlight\)/, 'a second save must be rejected while the first is pending');
assert.match(save, /saveControls\.forEach\(button=>\{button\.disabled=true;\}\)/, 'save and clear controls must be disabled during persistence');
assert.match(save, /finally\{[\s\S]*saveState\.inFlight=false[\s\S]*saveControlStates\.forEach/, 'busy state and controls must always be restored');
assert.match(clear, /saveState\?\.inFlight&&!saveState\.internalClear/, 'manual clear must be blocked while saving');
assert.match(save, /purchaseCost<0/, 'negative purchase cost must be rejected');
assert.match(save, /cost_price:purchaseCost/, 'only the validated purchase cost is persisted');
assert.match(save, /saveState\.internalClear=true;try\{limpiarProducto\(\)\}/, 'successful save may clear its own editor');

function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}

function createContext(purchaseCost) {
  const user = deferred();
  const userStarted = deferred();
  const messages = [];
  const buttons = [{ disabled: false }, { disabled: false }];
  let getUserCalls = 0;
  let authorized = true;
  let context;
  const fields = {
    pNombre: { value: 'Producto de prueba' },
    pVenta: { value: '50000' },
    pCompra: { value: String(purchaseCost), focus() {} },
    pFoto: { files: [] },
    pGuiaTallasFoto: { files: [] },
    pColores: { value: '' },
    pTallas: { value: '' },
    pCantidad: { value: '1' },
    pCategoria: { value: 'Corsets' },
    pUbicacion: { value: '' },
    pDescripcion: { value: '' },
    pGuiaTallas: { value: '' },
  };
  context = vm.createContext({
    adminSessionUserId: 'account-A',
    adminAuthEpoch: 10,
    adminSessionAuthorized: true,
    editingProductImageLoadToken: 3,
    adminAuthOperationStillCurrent: (userId, epoch) =>
      authorized && context.adminSessionUserId === userId && context.adminAuthEpoch === epoch,
    editingId: 'product-A',
    editingSizeGuideImagePath: '',
    sizeGuideImageRemoveRequested: false,
    productos: [{ id: 'product-A', image_url: 'hero.webp', size_guide_image: '' }],
    variantDraft: [],
    variantMemory: [],
    variantEditorCollisionError: '',
    sb: {
      auth: {
        getUser() {
          getUserCalls++;
          userStarted.resolve();
          return user.promise;
        },
      },
    },
    document: {
      querySelectorAll(selector) {
        return selector.startsWith('button[') ? buttons : [];
      },
      querySelector() { return null; },
    },
    $: id => fields[id] || null,
    collectVariantDraft: () => [],
    hiddenAdminVariantsWithData: () => [],
    selectedVariantFiles: () => ({}),
    totalVariantStock: () => 1,
    prepareProductImageForUpload: async () => {},
    normalizeVariantHex: () => '',
    toast: message => messages.push(String(message)),
    alert: message => messages.push(String(message)),
    confirm: () => true,
    console: { debug() {}, error() {}, log() {}, warn() {} },
  });
  vm.runInContext(clear + '\n' + save, context);
  return {
    context, user, userStarted, messages, buttons, fields,
    getUserCalls: () => getUserCalls,
    expireSession() {
      authorized = false;
      context.adminAuthEpoch++;
      context.adminSessionAuthorized = false;
      context.adminSessionUserId = '';
    },
  };
}

const invalid = createContext(-1);
assert.equal(await invalid.context.guardarProducto(), false);
assert.equal(invalid.getUserCalls(), 0);
assert.ok(invalid.messages.some(message => message.includes('no negativo')));

const fixture = createContext(12000);
const firstSave = fixture.context.guardarProducto();
await fixture.userStarted.promise;
assert.equal(fixture.getUserCalls(), 1);
assert.ok(fixture.buttons.every(button => button.disabled), 'save/clear controls are disabled during the pending save');
assert.equal(await fixture.context.guardarProducto(), false, 'second submission is rejected');
assert.equal(fixture.context.limpiarProducto(), false, 'manual clear is rejected');
assert.equal(fixture.context.editingId, 'product-A', 'the active editor is preserved');
fixture.expireSession();
fixture.user.resolve({ data: { user: { id: 'account-A' } }, error: null });
assert.equal(await firstSave, false, 'a save from a stale session is still discarded');
assert.equal(fixture.context.guardarProducto._sirevyaSaveState.inFlight, false, 'the lock is released after completion');
assert.ok(fixture.buttons.every(button => !button.disabled), 'controls are restored after completion');

console.log('admin_product_save_lock_regression: PASS');
