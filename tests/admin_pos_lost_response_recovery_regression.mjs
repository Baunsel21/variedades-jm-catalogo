// Prueba integrada de registrarVenta() (admin.html) para el escenario:
// venta confirmada en servidor -> respuesta perdida -> recarga del administrador
// -> stock cero -> reintento idéntico recupera el resultado original (sin segunda
// venta ni segundo descuento). También cubre el payload diferente bloqueado y la
// venta nueva con stock cero bloqueada localmente.
// No usa Supabase, ni datos reales, ni la RPC canónica: simula la RPC idempotente.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

function sliceFunction(source, startMarker, name) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `missing ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.fail(`unclosed ${name}`);
}

const constantLine = "const SIREVYA_ADMIN_POS_PENDING_KEY='sirevya_admin_pos_pending_sale_v1';";
assert.ok(admin.includes(constantLine));
const pieces = [
  sliceFunction(admin, 'function orderDateKeyColombia(', 'orderDateKeyColombia'),
  constantLine,
  sliceFunction(admin, 'function createAdminPosRequestId(', 'createAdminPosRequestId'),
  sliceFunction(admin, 'function readAdminPosPendingRequest(', 'readAdminPosPendingRequest'),
  sliceFunction(admin, 'function adminPosPendingMatchesRequest(', 'adminPosPendingMatchesRequest'),
  sliceFunction(admin, 'function getOrCreateAdminPosPendingRequest(', 'getOrCreateAdminPosPendingRequest'),
  sliceFunction(admin, 'function clearAdminPosPendingRequest(', 'clearAdminPosPendingRequest'),
  sliceFunction(admin, 'function parseVariants(', 'parseVariants'),
  sliceFunction(admin, 'function variantKey(', 'variantKey'),
  sliceFunction(admin, 'function normalizeVariantText(', 'normalizeVariantText'),
  sliceFunction(admin, 'function availableVariants(', 'availableVariants'),
  sliceFunction(admin, 'function availableVariantStock(', 'availableVariantStock'),
  sliceFunction(admin, 'function availableQuantity(', 'availableQuantity'),
  sliceFunction(admin, 'async function registrarVenta(', 'registrarVenta'),
].join('\n');

// Orden estático: la validación de existencias no puede ejecutarse antes de
// consultar la solicitud pendiente dentro de registrarVenta().
const venta = sliceFunction(admin, 'async function registrarVenta(', 'registrarVenta');
const pendingIndex = venta.indexOf('readAdminPosPendingRequest()');
assert.notEqual(pendingIndex, -1, 'registrarVenta debe consultar primero la solicitud pendiente');
assert.ok(venta.indexOf('availableVariantStock(p,color,size)<q') > pendingIndex,
  'la validación de stock por variante debe ocurrir solo sin solicitud pendiente');
assert.ok(venta.indexOf('availableQuantity(p)<q') > pendingIndex,
  'la validación de cantidad debe ocurrir solo sin solicitud pendiente');
assert.ok(!venta.includes('availableVariants(p).find('),
  'la variante de la venta no puede resolverse desde la disponibilidad (stock cero rompe el reintento)');

class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
  setItem(key, value) { this.map.set(key, String(value)); }
  removeItem(key) { this.map.delete(key); }
}

// Servidor simulado: libro de idempotencia + stock. La misma lógica que la RPC
// idempotente (Sandbox): replay por request_id, descuento una sola vez.
function makeServer({ productId, color, size, stock }) {
  const server = {
    ledger: new Map(),
    sales: [],
    stock: { [productId]: { [color + '||' + size]: stock } },
    calls: [],
    loseNextResponse: false,
    rpc: async (fn, args) => {
      server.calls.push({ fn, args: { ...args } });
      if (fn !== 'admin_register_inventory_sale_idempotent') {
        throw new Error(`RPC inesperada: ${fn}`);
      }
      const existing = server.ledger.get(args.p_request_id);
      if (existing) {
        if (existing.product_id !== String(args.p_product_id) || existing.quantity !== Number(args.p_quantity)
          || existing.color !== args.p_color || existing.size !== args.p_size || existing.sale_date !== args.p_sale_date) {
          return { data: [{ success: false, code: 'IDEMPOTENCY_KEY_REUSED', message: 'La clave de idempotencia ya se usó con otro payload.' }], error: null };
        }
        if (server.loseNextResponse) { server.loseNextResponse = false; throw new Error('TypeError: Failed to fetch'); }
        return { data: [{ success: true, replayed: true, sale_id: existing.sale_id }], error: null };
      }
      const key = args.p_color + '||' + args.p_size;
      const bucket = server.stock[String(args.p_product_id)];
      const available = bucket?.[key] ?? 0;
      if (available < Number(args.p_quantity)) {
        return { data: [{ success: false, code: 'INSUFFICIENT_STOCK', message: 'Stock insuficiente.' }], error: null };
      }
      bucket[key] = available - Number(args.p_quantity);
      const sale_id = `sale-${server.sales.length + 1}`;
      server.sales.push({ sale_id, request_id: args.p_request_id });
      server.ledger.set(args.p_request_id, { product_id: String(args.p_product_id), quantity: Number(args.p_quantity), color: args.p_color, size: args.p_size, sale_date: args.p_sale_date, sale_id });
      if (server.loseNextResponse) { server.loseNextResponse = false; throw new Error('TypeError: Failed to fetch'); }
      return { data: [{ success: true, replayed: false, sale_id }], error: null };
    },
  };
  return server;
}

const PRODUCT = {
  id: 'p-blusa',
  quantity: 5,
  availableQuantity: 5,
  variants: JSON.stringify([{ color: 'Rojo', size: 'M', stock: 5, image_path: '' }]),
};

function makeAdmin({ server, storage, fields }) {
  const alerts = [];
  const toasts = [];
  const elements = {
    vProducto: { value: fields.product_id },
    vCantidad: { value: String(fields.quantity) },
    vFecha: { value: fields.sale_date_input || '' },
    vVariant: { value: fields.variant },
    toast: { textContent: '', classList: { add() {}, remove() {} } },
  };
  let counter = 0;
  const context = vm.createContext({
    console,
    localStorage: storage,
    document: undefined,
    window: {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    Intl,
    Date,
    Uint8Array,
    crypto: { randomUUID: () => `00000000-0000-4000-8000-${String(counter++).padStart(12, '0')}` },
    normalizeAdminColorName: value => String(value ?? '').trim().toLowerCase(),
    normalizeVariantHex: value => String(value || '').trim(),
    $: id => elements[id] || null,
    productos: [{ ...PRODUCT }],
    alert: message => { alerts.push(String(message)); },
    toast: message => { toasts.push(String(message)); },
    notifyPublicCatalogChanged: () => {},
    updateAdminPosPendingNotice: () => {},
    cargarTodo: async () => {},
    refreshSalesHistory: async () => {},
    salesHistoryLoaded: false,
    sb: { rpc: (fn, args) => server.rpc(fn, args) },
  });
  vm.runInContext(pieces, context);
  return { context, alerts, toasts, elements };
}

const KEY = 'sirevya_admin_pos_pending_sale_v1';

// "Recarga del administrador": el catálogo queda con stock cero tras la venta
// confirmada en el servidor, pero localStorage conserva la solicitud pendiente.
function zeroStock(fields) {
  return {
    ...fields,
    product: { ...PRODUCT, quantity: 0, availableQuantity: 0, availableVariants: [{ color: 'Rojo', size: 'M', stock: 0 }] },
  };
}

const baseFields = { product_id: 'p-blusa', quantity: 1, sale_date_input: '2026-12-27', variant: 'rojo||m' };

// (a) Venta confirmada en el servidor, pero la respuesta se pierde.
const storage = new MemoryStorage();
const server = makeServer({ productId: 'p-blusa', color: 'Rojo', size: 'M', stock: 1 });
server.loseNextResponse = true;
const first = makeAdmin({ server, storage, fields: baseFields });
const firstResult = await first.context.registrarVenta();
assert.equal(firstResult, undefined, 'la primera llamada no debe devolver éxito: no hubo respuesta');
assert.match(first.alerts.at(-1), /No se pudo confirmar la venta\. El intento se conserva/);
assert.equal(server.sales.length, 1, 'el servidor registró la venta aunque el navegador no la vio');
assert.equal(server.stock['p-blusa']['Rojo||M'], 0);
const pendingRaw = storage.getItem(KEY);
assert.ok(pendingRaw, 'la solicitud pendiente debe conservarse tras la respuesta perdida');
const pending = JSON.parse(pendingRaw);
assert.equal(pending.request_id, server.sales[0].request_id, 'la clave pendiente es la misma que el servidor registró');

// (b) Recarga: stock cero en el catálogo; reintento idéntico -> recupera el resultado.
const fieldsAfterReload = zeroStock(baseFields);
const reload = makeAdmin({ server, storage, fields: fieldsAfterReload });
reload.context.productos = [{ ...fieldsAfterReload.product }];
const replayResult = await reload.context.registrarVenta();
assert.equal(replayResult, true, 'el reintento idéntico con stock cero debe llegar a la RPC y confirmarse');
assert.equal(server.calls.length, 2, 'el reintento debe llamar a la RPC idempotente');
assert.equal(server.calls[1].args.p_request_id, pending.request_id, 'el reintento usa el mismo request_id');
assert.equal(server.calls[1].args.p_sale_date, '2026-12-27');
assert.equal(server.sales.length, 1, 'no puede registrarse una segunda venta');
assert.equal(server.stock['p-blusa']['Rojo||M'], 0, 'no puede descontarse inventario otra vez');
assert.equal(storage.getItem(KEY), null, 'tras confirmar, la solicitud pendiente se libera');

// (c) Payload diferente mientras hay una operación pendiente -> bloqueado sin RPC.
const storageC = new MemoryStorage();
const serverC = makeServer({ productId: 'p-blusa', color: 'Rojo', size: 'M', stock: 3 });
storageC.setItem(KEY, JSON.stringify({ product_id: 'p-blusa', quantity: 1, color: 'Rojo', size: 'M', sale_date_input: '2026-12-27', sale_date: '2026-12-27', request_id: '11111111-1111-4111-8111-111111111111' }));
const blockedCases = [
  { ...baseFields, quantity: 2 },
  { ...baseFields, product_id: 'p-otra' },
  { ...baseFields, variant: 'rojo||l' },
  { ...baseFields, variant: '' },
  { ...baseFields, sale_date_input: '2026-12-26' },
];
for (const blocked of blockedCases) {
  const adminBlocked = makeAdmin({ server: serverC, storage: storageC, fields: blocked });
  const result = await adminBlocked.context.registrarVenta();
  assert.equal(result, undefined, `payload distinto debe bloquearse: ${JSON.stringify(blocked)}`);
  assert.match(adminBlocked.alerts.at(-1), /Restaura exactamente el producto, cantidad, variante y fecha|Selecciona /);
}
assert.equal(serverC.calls.length, 0, 'un payload distinto no puede llegar a la RPC');
assert.ok(storageC.getItem(KEY), 'el bloqueo no libera la operación pendiente');

// (d) Venta nueva (sin pendiente) con stock cero -> bloqueada localmente, sin RPC.
const storageD = new MemoryStorage();
const serverD = makeServer({ productId: 'p-blusa', color: 'Rojo', size: 'M', stock: 0 });
const adminD = makeAdmin({ server: serverD, storage: storageD, fields: baseFields });
adminD.context.productos = [zeroStock(baseFields).product];
assert.equal(await adminD.context.registrarVenta(), undefined);
assert.match(adminD.alerts.at(-1), /no está disponible o está reservada/);
assert.equal(serverD.calls.length, 0, 'sin pendiente, el stock se valida localmente antes de la RPC');
assert.equal(storageD.getItem(KEY), null, 'una venta nueva bloqueada no crea una solicitud pendiente');

// (e) Venta nueva sin variantes con stock cero -> bloqueada por cantidad.
const storageE = new MemoryStorage();
const serverE = makeServer({ productId: 'p-sin', color: '', size: '', stock: 0 });
const adminE = makeAdmin({ server: serverE, storage: storageE, fields: { product_id: 'p-sin', quantity: 1, sale_date_input: '2026-12-27', variant: '' } });
adminE.context.productos = [{ id: 'p-sin', quantity: 0, availableQuantity: 0, variants: '' }];
assert.equal(await adminE.context.registrarVenta(), undefined);
assert.match(adminE.alerts.at(-1), /no está disponible o está reservada/);
assert.equal(serverE.calls.length, 0);

console.log('PASS admin_pos_lost_response_recovery_regression: respuesta perdida + stock cero + reintento idéntico recupera el resultado sin segunda venta ni descuento; payload distinto y ventas nuevas sin stock quedan bloqueados.');
