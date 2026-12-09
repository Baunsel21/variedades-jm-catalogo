import assert from 'node:assert/strict';
import vm from 'node:vm';
import { patchPrivateSandboxAdminInventoryIdempotency } from '../scripts/private_sandbox_admin_inventory_idempotency_patch.mjs';

const skeleton = `<script>
async function registrarVenta(){}
function adminHistoryPageInfo(){return null;}
async function registrarMovimiento(){}
const INVENTORY_MOVEMENT_LOG_TIME_ZONE='UTC';
</script>`;
const patched = patchPrivateSandboxAdminInventoryIdempotency(skeleton);
const script = [...patched.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)][0]?.[1];
assert.ok(script, 'the patched admin handlers must be present in the script fixture');
new vm.Script(script);

function makeHarness(kind) {
  let now = '2026-12-09T23:59:58.000Z';
  let uuid = 0;
  const storage = new Map();
  const alerts = [];
  const notifications = [];
  const toasts = [];
  const requests = [];
  const serverLedger = new Map();
  const button = { disabled: false, textContent: '🔄 Registrar movimiento', dataset: {} };
  const product = { id: 'product-1', quantity: 5, variants: [] };
  const input = {
    vProducto: { value: product.id }, vCantidad: { value: '2' }, vFecha: { value: '' }, vVariant: { value: '' },
    mProducto: { value: product.id }, mCantidad: { value: '2' }, mTipo: { value: 'salida' },
    mMotivo: { value: ' conteo físico ' }, mVariante: { value: '' },
  };
  class TestDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
  }
  const localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  };
  const context = {
    localStorage,
    crypto: { randomUUID: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}` },
    Date: TestDate,
    Uint8Array,
    adminSessionUserId: 'sandbox-admin-1',
    adminAuthEpoch: 1,
    adminAuthOperationStillCurrent: () => true,
    window: { __jmInventoryMovementBusy: false },
    document: { querySelector: selector => selector.includes('registrarMovimiento') ? button : null },
    productos: [product],
    parseVariants: () => [],
    variantKey: (color, size) => `${color}|${size}`,
    availableQuantity: p => Number(p.quantity) || 0,
    availableVariantStock: (p, color, size) => Number(p.quantity) || 0,
    $: id => input[id],
    alert: message => { alerts.push(String(message)); },
    toast: message => { toasts.push(String(message)); },
    notifyPublicCatalogChanged: () => { notifications.push('catalog'); },
    cargarTodo: async () => undefined,
    console,
    sb: {
      async rpc(name, args) {
        requests.push(JSON.parse(JSON.stringify({ name, args })));
        const requestId = args.p_request_id;
        const payload = { ...args };
        delete payload.p_request_id;
        const recorded = serverLedger.get(requestId);
        if (recorded) {
          assert.equal(JSON.stringify(payload), JSON.stringify(recorded), 'an idempotent replay must use the exact original RPC payload');
          return { data: { success: true, idempotent_replay: true, id: `${kind}-committed-once` } };
        }
        serverLedger.set(requestId, JSON.parse(JSON.stringify(payload)));
        if (kind === 'sale') product.quantity -= Number(args.p_quantity);
        else if (args.p_type === 'salida') product.quantity -= Number(args.p_quantity);
        else product.quantity += Number(args.p_quantity);
        throw new Error('simulated timeout after server commit');
      },
    },
  };
  vm.createContext(context);
  vm.runInContext(script, context);
  const storageKey = `sirevya:admin:inventory:pending:v1:sandbox-admin-1:${kind}`;
  return { context, alerts, notifications, toasts, requests, storage, storageKey, product, input, setNow(value) { now = value; } };
}

async function verifySaleRetry() {
  const h = makeHarness('sale');
  await h.context.registrarVenta();
  assert.equal(h.requests.length, 1, 'the initial sale RPC must be sent once');
  assert.equal(h.product.quantity, 3, 'the simulated server committed the sale before the client timeout');
  const firstCall = h.requests[0];
  const saved = JSON.parse(h.storage.get(h.storageKey));
  assert.equal(saved.request_id, firstCall.args.p_request_id);
  assert.deepEqual(saved.payload, {
    p_product_id: 'product-1', p_quantity: 2, p_sale_date: '2026-12-09', p_color: '', p_size: '',
  }, 'the exact automatic-date sale payload must be saved before the RPC');

  h.input.vCantidad.value = '3';
  await h.context.registrarVenta();
  assert.equal(h.requests.length, 1, 'a different POS payload must be blocked while the outcome is ambiguous');
  assert.ok(h.alerts.some(message => message.includes('operación anterior sin confirmar')));

  h.input.vCantidad.value = '2';
  h.product.quantity = 1;
  h.setNow('2026-12-10T00:00:05.000Z');
  await h.context.registrarVenta();
  assert.equal(h.requests.length, 2, 'the matching sale must retry once with the same idempotency key');
  assert.deepEqual(h.requests[1], firstCall, 'the POS retry must reuse the exact request_id and all RPC arguments, including the original automatic date');
  assert.equal(h.product.quantity, 1, 'idempotent replay must not deduct stock a second time');
  assert.equal(h.storage.has(h.storageKey), false, 'confirmed POS success must clear the pending request state');
  assert.equal(h.notifications.length, 1);
}

async function verifyMovementRetry() {
  const h = makeHarness('movement');
  await h.context.registrarMovimiento();
  assert.equal(h.requests.length, 1, 'the initial movement RPC must be sent once');
  assert.equal(h.product.quantity, 3, 'the simulated server committed the movement before the client timeout');
  const firstCall = h.requests[0];
  const saved = JSON.parse(h.storage.get(h.storageKey));
  assert.equal(saved.request_id, firstCall.args.p_request_id);
  assert.deepEqual(saved.payload, {
    p_product_id: 'product-1', p_type: 'salida', p_quantity: 2, p_motive: 'conteo físico', p_color: '', p_size: '',
  }, 'the exact normalized movement RPC payload must be saved before the call');

  h.input.mMotivo.value = 'ajuste diferente';
  await h.context.registrarMovimiento();
  assert.equal(h.requests.length, 1, 'a different movement payload must be blocked while the outcome is ambiguous');
  assert.ok(h.alerts.some(message => message.includes('operación anterior sin confirmar')));

  h.input.mMotivo.value = ' conteo físico ';
  h.product.quantity = 0;
  await h.context.registrarMovimiento();
  assert.equal(h.requests.length, 2, 'the matching movement must retry even after available stock changed');
  assert.deepEqual(h.requests[1], firstCall, 'the movement retry must reuse the exact request_id and RPC payload');
  assert.equal(h.product.quantity, 0, 'idempotent replay must not apply the movement a second time');
  assert.equal(h.storage.has(h.storageKey), false, 'confirmed movement success must clear the pending request state');
  assert.equal(h.notifications.length, 1);
}

await verifySaleRetry();
await verifyMovementRetry();
console.log('PASS private_sandbox_admin_inventory_idempotency_mock_regression: POS y movimiento conservan clave/payload tras timeout ambiguo, bloquean cambios y limpian el estado tras replay confirmado.');
