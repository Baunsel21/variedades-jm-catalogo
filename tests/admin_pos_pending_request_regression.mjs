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
assert.ok(admin.includes(constantLine), 'falta la clave de localStorage del POS pendiente');
const pieces = [
  sliceFunction(admin, 'function orderDateKeyColombia(', 'orderDateKeyColombia'),
  constantLine,
  sliceFunction(admin, 'function createAdminPosRequestId(', 'createAdminPosRequestId'),
  sliceFunction(admin, 'function readAdminPosPendingRequest(', 'readAdminPosPendingRequest'),
  sliceFunction(admin, 'function adminPosPendingMatchesRequest(', 'adminPosPendingMatchesRequest'),
  sliceFunction(admin, 'function getOrCreateAdminPosPendingRequest(', 'getOrCreateAdminPosPendingRequest'),
  sliceFunction(admin, 'function clearAdminPosPendingRequest(', 'clearAdminPosPendingRequest'),
].join('\n');

// Guarda estática: la fecha de venta no puede depender de la fecha UTC del navegador.
const saleDateAssignments = admin.match(/\$\("vFecha"\)\.value=[^;]+;/g) || [];
assert.ok(saleDateAssignments.length > 0, 'no se encontró la fecha por defecto del formulario de venta');
for (const assignment of saleDateAssignments) {
  assert.ok(assignment.includes('orderDateKeyColombia('), `la fecha de venta usa UTC: ${assignment}`);
  assert.ok(!assignment.includes('toISOString'), `la fecha de venta usa UTC: ${assignment}`);
}

class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
  setItem(key, value) { this.map.set(key, String(value)); }
  removeItem(key) { this.map.delete(key); }
}

function makeContext({ now = '2026-12-28T01:00:00Z', storageFails = false, uuid } = {}) {
  const storage = new MemoryStorage();
  if (storageFails) storage.setItem = () => { throw new Error('quota'); };
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return new RealDate(now).getTime(); }
  }
  let counter = 0;
  const context = {
    localStorage: storage,
    Date: FixedDate,
    crypto: uuid === null
      ? { getRandomValues: bytes => { for (let i = 0; i < bytes.length; i += 1) bytes[i] = (counter * 37 + i * 11) & 0xff; counter += 1; return bytes; } }
      : { randomUUID: () => uuid || `00000000-0000-4000-8000-${String(counter++).padStart(12, '0')}` },
  };
  vm.createContext(context);
  vm.runInContext(pieces, context);
  return { context, storage };
}

// 1. 20:00 del 27-dic en Bogotá (01:00 UTC del 28): la venta se fecha el 27, no el 28.
const first = makeContext();
const created = first.context.getOrCreateAdminPosPendingRequest({ product_id: 'p1', quantity: 2, sale_date_input: '', color: '', size: '' });
assert.equal(created.sale_date, '2026-12-27', 'la fecha por defecto debe ser la de Colombia, no la UTC');
assert.match(created.request_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, 'request_id debe ser UUID v4');

// 2. El mismo payload reutiliza exactamente la misma clave tras recargar el formulario.
const again = first.context.getOrCreateAdminPosPendingRequest({ product_id: 'p1', quantity: 2, sale_date_input: '', color: '', size: '' });
assert.equal(again.request_id, created.request_id, 'un reintento idéntico no puede generar otra clave');
assert.equal(again.sale_date, '2026-12-27');

// 3. Otro payload con una venta pendiente se rechaza (evita duplicar inventario).
assert.throws(
  () => first.context.getOrCreateAdminPosPendingRequest({ product_id: 'p1', quantity: 3, sale_date_input: '', color: '', size: '' }),
  /Restaura exactamente el producto/,
  'otra cantidad debe bloquearse hasta confirmar la venta pendiente',
);
assert.throws(
  () => first.context.getOrCreateAdminPosPendingRequest({ product_id: 'p2', quantity: 2, sale_date_input: '', color: '', size: '' }),
  /Restaura exactamente/,
  'otro producto debe bloquearse hasta confirmar la venta pendiente',
);

// 4. Una fecha explícita del formulario se respeta.
const explicitDate = makeContext();
const dated = explicitDate.context.getOrCreateAdminPosPendingRequest({ product_id: 'p1', quantity: 1, sale_date_input: '2026-12-20', color: '', size: '' });
assert.equal(dated.sale_date, '2026-12-20');

// 5. Solo se libera la clave de la operación confirmada.
assert.equal(first.context.clearAdminPosPendingRequest('otra-clave'), true);
assert.ok(first.storage.getItem('sirevya_admin_pos_pending_sale_v1'), 'una clave ajena no debe borrar la pendiente');
assert.equal(first.context.clearAdminPosPendingRequest(created.request_id), true);
assert.equal(first.storage.getItem('sirevya_admin_pos_pending_sale_v1'), null);

// 6. Estado local ilegible: no se envía otra venta.
const corrupt = makeContext();
corrupt.storage.setItem('sirevya_admin_pos_pending_sale_v1', '{no-json');
assert.throws(() => corrupt.context.getOrCreateAdminPosPendingRequest({ product_id: 'p1', quantity: 1, sale_date_input: '', color: '', size: '' }), /ilegible/);

// 7. Si localStorage falla, no se envía la venta.
const failing = makeContext({ storageFails: true });
assert.throws(() => failing.context.getOrCreateAdminPosPendingRequest({ product_id: 'p1', quantity: 1, sale_date_input: '', color: '', size: '' }), /No se envió la venta/);

// 8. Navegador sin randomUUID: usa getRandomValues con UUID v4 válido.
const legacy = makeContext({ uuid: null });
const legacyRequest = legacy.context.getOrCreateAdminPosPendingRequest({ product_id: 'p1', quantity: 1, sale_date_input: '', color: '', size: '' });
assert.match(legacyRequest.request_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

console.log('PASS admin_pos_pending_request_regression: fecha de Bogotá, reintento con la misma clave, bloqueo de payload distinto y liberación selectiva.');
