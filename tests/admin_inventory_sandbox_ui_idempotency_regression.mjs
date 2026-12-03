import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const panelPath = path.join(root, 'sandbox/admin.sandbox-test.html');
const panel = readFileSync(panelPath, 'utf8');

const scripts = [...panel.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  .filter(([, attrs]) => !/\bsrc\s*=|application\/(?:ld\+json|json)/i.test(attrs))
  .map(([, , body]) => body);
assert.ok(scripts.length > 0, 'la vista privada debe contener JavaScript ejecutable');
for (const [index, source] of scripts.entries()) {
  assert.doesNotThrow(() => new vm.Script(source), `script inline #${index + 1} debe compilar`);
}

const saleAt = panel.indexOf('async function registrarVenta()');
const saleEnd = panel.indexOf('\nfunction adminHistoryPageInfo', saleAt);
assert.ok(saleAt >= 0 && saleEnd > saleAt, 'debe existir el manejador POS completo');
const sale = panel.slice(saleAt, saleEnd);
assert.match(sale, /if\(window\.__jmInventorySaleBusy\)return/);
assert.match(sale, /p_request_id:requestId/);
assert.match(sale, /beginAdminOperation\('sale',signature\)/);
assert.match(sale, /typeof result\.success!=='boolean'/);
assert.match(sale, /finishAdminOperation\('sale',requestId\)/);
assert.doesNotMatch(sale, /sb\.from\(['"]products['"]\)\.update/);

const movementAt = panel.indexOf('async function registrarMovimiento()');
const movementEnd = panel.indexOf('\nconst INVENTORY_MOVEMENT_LOG_TIME_ZONE', movementAt);
assert.ok(movementAt >= 0 && movementEnd > movementAt, 'debe existir el manejador de movimientos completo');
const movement = panel.slice(movementAt, movementEnd);
assert.match(movement, /if\(window\.__jmInventoryMovementBusy\)return/);
assert.match(movement, /p_request_id:requestId/);
assert.match(movement, /beginAdminOperation\('movement',signature\)/);
assert.match(movement, /typeof result\.success!=='boolean'/);
assert.doesNotMatch(movement, /sb\.from\(['"]products['"]\)\.update/);

const helperStart = panel.indexOf('function createAdminOperationUuid()');
const helperEnd = panel.indexOf('\nfunction refreshSalePreview()', helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, 'deben existir helpers de clave idempotente');
const helperSource = panel.slice(helperStart, helperEnd);
const storage = new Map();
let generated = 0;
const context = {
  window: { crypto: { randomUUID: () => `00000000-0000-4000-8000-${String(++generated).padStart(12, '0')}` } },
  sessionStorage: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  },
  Uint8Array,
};
vm.runInNewContext(helperSource, context);
const first = context.beginAdminOperation('sale', 'payload-a');
assert.equal(first.retry, false);
const same = context.beginAdminOperation('sale', 'payload-a');
assert.equal(same.requestId, first.requestId, 'reintento idéntico reutiliza request_id');
assert.equal(same.retry, true);
const reloadedContext = {
  window: { crypto: { randomUUID: () => 'ffffffff-ffff-4fff-8fff-ffffffffffff' } },
  sessionStorage: context.sessionStorage,
  Uint8Array,
};
vm.runInNewContext(helperSource, reloadedContext);
const afterReload = reloadedContext.beginAdminOperation('sale', 'payload-a');
assert.equal(afterReload.requestId, first.requestId, 'recargar la vista conserva el request_id pendiente');
assert.equal(afterReload.retry, true);
assert.equal(context.beginAdminOperation('sale', 'payload-b').blocked, true, 'no permite cambiar payload con una operación ambigua pendiente');
context.finishAdminOperation('sale', first.requestId);
const next = context.beginAdminOperation('sale', 'payload-b');
assert.notEqual(next.requestId, first.requestId, 'una operación nueva obtiene una clave distinta');

console.log('PASS: scripts de la vista privada compilan; venta y movimiento usan request_id, bloquean doble envío y no escriben productos directamente; reintento ambiguo reutiliza la misma clave.');
