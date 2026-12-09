import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { patchPrivateSandboxR2CleanupRetry } from '../scripts/private_sandbox_admin_r2_cleanup_retry_patch.mjs';

const rootAdmin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const privateAdmin = patchPrivateSandboxR2CleanupRetry(rootAdmin);
assert.ok(privateAdmin.includes('queuePendingR2ProductCleanup(productId,p.name)'),
  'a successfully deleted product is queued before asynchronous R2 cleanup');
assert.ok(privateAdmin.includes('updatePendingR2ProductCleanup(id,cleanupError)'),
  'failed R2 cleanup persists an error and retry state');
assert.ok(privateAdmin.includes('retryPendingR2ProductCleanups(isCurrent)'),
  'a later successful authenticated admin load retries queued product cleanup');
assert.ok(privateAdmin.includes('SIREVYA_PENDING_R2_PRODUCT_CLEANUP_KEY'),
  'the queue is persisted in local storage across page reloads');
assert.ok(privateAdmin.includes('deleteProductImagesFromR2(row.productId, isCurrent)'),
  'each retry calls the authenticated Worker product cleanup route');
assert.ok((privateAdmin.match(/no se pudo guardar la tarea de reintento R2 en este navegador/gi)||[]).length >= 2,
  'immediate cleanup failure and partial success distinguish a persisted retry from localStorage failure');
assert.ok(rootAdmin.includes('async function borrarProducto(id){'),
  'the public root admin source remains the unchanged source file');

const helperStart = privateAdmin.indexOf('const SIREVYA_PENDING_R2_PRODUCT_CLEANUP_KEY');
const helperEnd = privateAdmin.indexOf('async function borrarProducto(id){', helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, 'the generated private admin contains the complete retry helper block');
const helperCode = privateAdmin.slice(helperStart, helperEnd);

let clock = 1_800_000_000_000;
class FakeDate extends Date { static now() { return clock; } }
const storage = new Map();
let deleteCalls = 0;
let deleteResult = { ok: true, deleted: 2, pending: [] };
const context = vm.createContext({
  localStorage: {
    getItem(key) { return storage.has(key) ? storage.get(key) : null; },
    setItem(key, value) { storage.set(key, String(value)); }
  },
  Date: FakeDate,
  adminSessionUserId: 'sandbox-admin',
  adminAuthEpoch: 1,
  deleteProductImagesFromR2: async (productId, isCurrent) => {
    assert.equal(isCurrent(), true);
    deleteCalls += 1;
    return structuredClone(deleteResult);
  },
  toast() {},
  console: { warn() {}, info() {} }
});
vm.runInContext(helperCode, context);

const id = '123e4567-e89b-42d3-a456-426614174000';
assert.equal(vm.runInContext(`queuePendingR2ProductCleanup('${id}', 'Producto eliminado')`, context), true);
assert.equal(vm.runInContext('readPendingR2ProductCleanups().length', context), 1);
assert.equal(vm.runInContext(`queuePendingR2ProductCleanup('not-a-uuid', 'no válido')`, context), false,
  'the persistent queue rejects unsafe product identifiers');
assert.equal(await vm.runInContext('retryPendingR2ProductCleanups(() => true)', context), false,
  'a queued cleanup is not raced against the original deletion request before the cooldown');
assert.equal(deleteCalls, 0);

clock += 11 * 60 * 1000;
assert.equal(await vm.runInContext('retryPendingR2ProductCleanups(() => true)', context), true,
  'a new eligible admin session retries the worker cleanup');
assert.equal(deleteCalls, 1);
assert.equal(vm.runInContext('readPendingR2ProductCleanups().length', context), 0,
  'a confirmed Worker cleanup clears the persistent task');

const failedId = '223e4567-e89b-42d3-a456-426614174000';
vm.runInContext(`queuePendingR2ProductCleanup('${failedId}', 'Otro producto')`, context);
clock += 11 * 60 * 1000;
vm.runInContext('adminAuthEpoch = 2', context);
deleteResult = { ok: false, deleted: 0, pending: [{ key: 'products/demo/gallery/a.webp', error: 'R2 unavailable' }] };
assert.equal(await vm.runInContext('retryPendingR2ProductCleanups(() => true)', context), false,
  'a partial/failed Worker response leaves the task queued');
let pendingRows = vm.runInContext('readPendingR2ProductCleanups()', context);
assert.equal(pendingRows.length, 1);
assert.equal(pendingRows[0].attempts, 1);
assert.match(pendingRows[0].lastError, /R2 unavailable/);
const callsAfterFailure = deleteCalls;

clock += 11 * 60 * 1000;
assert.equal(await vm.runInContext('retryPendingR2ProductCleanups(() => true)', context), false,
  'the same admin session does not start duplicate retries');
assert.equal(deleteCalls, callsAfterFailure);

vm.runInContext('adminAuthEpoch = 3', context);
deleteResult = { ok: true, deleted: 1, pending: [] };
assert.equal(await vm.runInContext('retryPendingR2ProductCleanups(() => true)', context), true,
  'a later authenticated session can retry and clear the remaining task');
assert.equal(vm.runInContext('readPendingR2ProductCleanups().length', context), 0);


const blockedStorage = vm.createContext({
  localStorage: { getItem() { return null; }, setItem() { throw new Error('storage quota exceeded'); } },
  Date: FakeDate
});
vm.runInContext(helperCode, blockedStorage);
assert.equal(vm.runInContext(`queuePendingR2ProductCleanup('${id}', 'Producto eliminado')`, blockedStorage), false,
  'the local queue reports when browser storage cannot persist a retry task');
assert.equal(vm.runInContext('readPendingR2ProductCleanups().length', blockedStorage), 0,
  'a blocked storage write is not mistaken for a durable retry');

let removalStorageFail = false;
const removalStorage = new Map();
let confirmedCleanupCalls = 0;
const removalContext = vm.createContext({
  localStorage: {
    getItem(key) { return removalStorage.has(key) ? removalStorage.get(key) : null; },
    setItem(key, value) {
      if (removalStorageFail) throw new Error('storage temporarily unavailable');
      removalStorage.set(key, String(value));
    }
  },
  Date: FakeDate,
  adminSessionUserId: 'sandbox-admin',
  adminAuthEpoch: 11,
  deleteProductImagesFromR2: async () => {
    confirmedCleanupCalls += 1;
    return { ok: true, deleted: 1, pending: [] };
  },
  toast() {},
  console: { warn() {}, info() {} }
});
vm.runInContext(helperCode, removalContext);
const removalFailureId = '323e4567-e89b-42d3-a456-426614174000';
assert.equal(vm.runInContext(`queuePendingR2ProductCleanup('${removalFailureId}', 'Cola local')`, removalContext), true);
clock += 11 * 60 * 1000;
removalStorageFail = true;
assert.equal(await vm.runInContext('retryPendingR2ProductCleanups(() => true)', removalContext), false,
  'a confirmed Worker cleanup is not reported complete while the local retry record cannot be removed');
assert.equal(confirmedCleanupCalls, 1);
assert.equal(vm.runInContext('readPendingR2ProductCleanups().length', removalContext), 1,
  'the pending retry task remains stored after a failed local removal');
removalStorageFail = false;
vm.runInContext('adminAuthEpoch = 12', removalContext);
assert.equal(await vm.runInContext('retryPendingR2ProductCleanups(() => true)', removalContext), true,
  'a later authenticated session safely repeats the idempotent Worker cleanup and removes the local task');
assert.equal(confirmedCleanupCalls, 2);
assert.equal(vm.runInContext('readPendingR2ProductCleanups().length', removalContext), 0);

console.log('PASS admin_r2_product_cleanup_retry_regression: durable local cleanup queue, UUID validation, cooldown, auth-session fencing, retry persistence on partial failure, and clearing after Worker confirmation.');
