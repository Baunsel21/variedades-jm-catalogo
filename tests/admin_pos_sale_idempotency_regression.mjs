import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { patchPrivateSandboxPosSaleIdempotency } from '../scripts/private_sandbox_admin_pos_sale_idempotency_patch.mjs';

const rootAdmin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const privateAdmin = patchPrivateSandboxPosSaleIdempotency(rootAdmin);

assert.ok(rootAdmin.includes('async function registrarVenta(){'), 'root admin remains the original source');
assert.ok(privateAdmin.includes('p_request_id:requestId'), 'POS RPC receives a stable idempotency key');
assert.ok(privateAdmin.includes('if(adminPosSaleSubmitting)return false'), 'double clicks are rejected while a sale is being submitted');
assert.ok(privateAdmin.includes("button.disabled=true;button.textContent='Registrando…'"), 'submit button is visibly locked while the request is in flight');
assert.ok(privateAdmin.includes('ADMIN_POS_SALE_PENDING_KEY'), 'pending POS request is persisted in sessionStorage');
assert.ok(privateAdmin.includes('idempotent_replay'), 'a successful replay is reported without a second inventory deduction');
const saleStart = privateAdmin.indexOf('async function registrarVenta(){');
const saleEnd = privateAdmin.indexOf('\nfunction adminHistoryPageInfo', saleStart);
assert.ok(saleStart >= 0 && saleEnd > saleStart, 'POS sale handler boundaries are present');
const saleHandler = privateAdmin.slice(saleStart, saleEnd);
assert.ok(saleHandler.indexOf('clearAdminPosSaleRequestId(requestId)') < saleHandler.indexOf('notifyPublicCatalogChanged()'),
  'the pending request key is cleared only after server success');

const helperStart = privateAdmin.indexOf("const ADMIN_POS_SALE_PENDING_KEY =");
const helperEnd = privateAdmin.indexOf('async function registrarVenta(){', helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart);
const helpers = privateAdmin.slice(helperStart, helperEnd);

const storage = Object.create(null);
let randomCounter = 0;
function makeContext({ userId = 'admin-user', failStorage = false, uuidAvailable = true } = {}) {
  const context = vm.createContext({
    adminSessionUserId: userId,
    console: { warn() {} }
  });
  // Install browser shims after context creation so Node's optional Web Storage
  // globals cannot shadow the deterministic test doubles on hosted runners.
  context.sessionStorage = {
    getItem(key) { return Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : null; },
    setItem(key, value) { if (failStorage) throw new Error('quota'); storage[key] = String(value); },
    removeItem(key) { if (failStorage) throw new Error('quota'); delete storage[key]; }
  };
  context.crypto = uuidAvailable
    ? { randomUUID() { randomCounter += 1; return '123e4567-e89b-42d3-a456-' + String(randomCounter).padStart(12,'0'); } }
    : undefined;
  return context;
}

const payload = {
  p_product_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  p_quantity: 2,
  p_sale_date: '2026-12-09',
  p_color: 'Negro',
  p_size: 'M'
};
const first = makeContext();
vm.runInContext(helpers, first);
const requestId = first.getAdminPosSaleRequestId(payload);
assert.match(requestId, /^[0-9a-f-]{36}$/i);
assert.equal(JSON.parse(storage['sirevya_admin_pos_sale_pending_v1']).requestId, requestId);

const afterReload = makeContext();
vm.runInContext(helpers, afterReload);
assert.equal(afterReload.getAdminPosSaleRequestId(payload), requestId,
  'retry after reload reuses the exact original request_id');

afterReload.clearAdminPosSaleRequestId(requestId);
assert.equal(Object.prototype.hasOwnProperty.call(storage, 'sirevya_admin_pos_sale_pending_v1'), false,
  'confirmed server success clears only the matching pending request');

for (const key of Object.keys(storage)) delete storage[key];
const implicitDatePayload = { ...payload, p_sale_date: '2026-12-09' };
const implicitDateFirst = makeContext();
vm.runInNewContext(helpers, implicitDateFirst);
const implicitDateRequestId = implicitDateFirst.getAdminPosSaleRequestId(implicitDatePayload, { implicitDate: true });
const storedImplicit = JSON.parse(storage['sirevya_admin_pos_sale_pending_v1']);
assert.equal(storedImplicit.implicitDate, true);
assert.equal(storedImplicit.payload.p_sale_date, '2026-12-09',
  'the exact automatically selected business date is stored with the pending POS request');

const nextDayRetryPayload = { ...payload, p_sale_date: '2026-12-10' };
const implicitDateRetry = makeContext();
vm.runInNewContext(helpers, implicitDateRetry);
assert.equal(implicitDateRetry.getAdminPosSaleRequestId(nextDayRetryPayload, { implicitDate: true }), implicitDateRequestId,
  'a reload on the next calendar day must reuse the original POS request rather than changing the implicit date');
assert.equal(nextDayRetryPayload.p_sale_date, '2026-12-09',
  'the retry restores the original date before calculating the idempotency fingerprint');


assert.throws(() => afterReload.getAdminPosSaleRequestId({ ...payload, p_quantity: 3 }),
  /venta anterior sin confirmación/,
  'a changed sale payload cannot silently get a new key while the prior request is uncertain');
assert.throws(() => implicitDateRetry.getAdminPosSaleRequestId(
  { ...nextDayRetryPayload, p_product_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
  { implicitDate: true }
), /venta anterior sin confirmación/,
  'an implicit-date retry still blocks a different product or sale identity');

implicitDateRetry.clearAdminPosSaleRequestId(implicitDateRequestId);
assert.equal(Object.prototype.hasOwnProperty.call(storage, 'sirevya_admin_pos_sale_pending_v1'), false,
  'confirmed success also clears the matching implicit-date retry task');

const noStorageContext = makeContext({ failStorage: true });
vm.runInContext(helpers, noStorageContext);
assert.throws(() => noStorageContext.getAdminPosSaleRequestId(payload), /No se pudo guardar el identificador seguro/,
  'the sale fails closed when the pending request cannot be persisted');

const noCryptoContext = makeContext({ uuidAvailable: false });
vm.runInContext(helpers, noCryptoContext);
assert.throws(() => noCryptoContext.getAdminPosSaleRequestId(payload), /generador seguro de identificadores/,
  'the sale fails closed if secure UUID generation is unavailable');

for (const key of Object.keys(storage)) delete storage[key];
const otherUser = makeContext({ userId: 'different-admin' });
vm.runInContext(helpers, otherUser);
const otherId = otherUser.getAdminPosSaleRequestId(payload);
assert.notEqual(otherId, requestId, 'a new admin user gets a distinct idempotency key after the previous confirmed request is cleared');

console.log('PASS admin_pos_sale_idempotency_regression: pending request persisted across reload, same payload reuses request_id, changed payload is blocked, double-submit guard, storage/crypto failure close safely.');
