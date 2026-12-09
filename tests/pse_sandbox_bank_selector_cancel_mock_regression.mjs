import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const sandboxHtml = fs.readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');

function extractFunction(source, name) {
  const marker = `function ${name}(`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `Existe ${name} en el checkout Sandbox.`);
  const open = source.indexOf('{', start);
  const close = findMatchingBrace(source, open);
  return source.slice(start, close + 1);
}

function findMatchingBrace(source, open) {
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = open; index < source.length; index += 1) {
    const ch = source[index];
    const next = source[index + 1];
    if (lineComment) {
      if (ch === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === '*' && next === '/') { blockComment = false; index += 1; }
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && next === '/') { lineComment = true; index += 1; continue; }
    if (ch === '/' && next === '*') { blockComment = true; index += 1; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}' && --depth === 0) return index;
  }
  assert.fail('No se encontró el cierre del bloque JavaScript extraído.');
}

function extractPageshowCallback(source) {
  const marker = "window.addEventListener('pageshow',event=>{";
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, 'Sandbox atiende pageshow para regresar del checkout alojado.');
  const callbackStart = source.indexOf('event=>', start);
  const open = source.indexOf('{', callbackStart);
  const close = findMatchingBrace(source, open);
  return `(${source.slice(callbackStart, close + 1)})`;
}

const storagePrefix = 'sirevya:wompi:sandbox:v2:';
const requestKey = `${storagePrefix}checkout_requests`;
const reservationKey = `${storagePrefix}reservations`;
const reservationReferenceKey = `${storagePrefix}reservation_reference`;
const reservationItemsKey = `${storagePrefix}reservation_items`;
const reservationTimeKey = `${storagePrefix}reservation_time`;
const pendingReferenceKey = `${storagePrefix}pending_reference`;
const reference = `SBX-${'A'.repeat(32)}`;
const requestId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const attemptReference = `SW-${'B'.repeat(32)}`;
const reservationTtlMs = 10 * 60 * 1000;
// Begin one minute before expiry so return/re-entry cannot hide a fresh TTL.
const startedAt = Date.now() - 9 * 60 * 1000;
const originalReservationExpiresAt = startedAt + reservationTtlMs;
const remainingHoldBeforeReturnMs = originalReservationExpiresAt - Date.now();
assert.ok(remainingHoldBeforeReturnMs > 0 && remainingHoldBeforeReturnMs <= 60_000,
  'The synthetic reservation begins near its original 10-minute expiry.');
const items = [{ id: 'PSE-SYNTHETIC-ITEM', qty: 1, color: 'Azul', size: 'M' }];
const requestRecord = {
  requestId,
  reference,
  attemptReference,
  status: 'published',
  environment: 'sandbox',
  updatedAt: Date.now(),
};
const reservationRecord = { reference, startedAt, items };
const values = new Map([
  [requestKey, JSON.stringify([requestRecord])],
  [reservationKey, JSON.stringify([reservationRecord])],
  [reservationReferenceKey, reference],
  [reservationItemsKey, JSON.stringify(items)],
  [reservationTimeKey, String(startedAt)],
  [pendingReferenceKey, reference],
]);
const storageBeforeReturn = new Map(values);
const location = new URL(`https://sirevya.com.co/sandbox/?sirevya_checkout_request_id=${requestId}&sirevya_reference=${reference}&sirevya_attempt_reference=${attemptReference}`);
let historyWrites = 0;
let pageshowHandler;
let recoveryChecks = 0;
let buttonResets = 0;
let unexpectedNetworkCalls = 0;
let formSubmits = 0;
const customerPhone = { value: '3001234567' };
const window = {
  location: { get href() { return location.href; }, set href(value) { location.href = value; } },
  history: { state: null, replaceState() { historyWrites += 1; } },
  __sirevyaWompiInProgress: true,
  addEventListener(type, callback) {
    assert.equal(type, 'pageshow');
    pageshowHandler = callback;
  },
};
const context = vm.createContext({
  Date,
  URL,
  window,
  localStorage: {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  },
  WOMPI_STORAGE_ENVIRONMENT: 'sandbox',
  WOMPI_STORAGE_PREFIX: storagePrefix,
  WOMPI_CHECKOUT_REQUESTS_KEY: requestKey,
  WOMPI_LEGACY_CHECKOUT_REQUESTS_KEY: 'jm_wompi_checkout_requests_v1',
  WOMPI_RETURN_LOOKBACK_MS: 30 * 60 * 1000,
  WOMPI_RETURN_TRANSACTION_ID_PATTERN: /^[A-Za-z0-9_-]{1,128}$/,
  wompiReturnRecordHint: null,
  getActiveReservationReference: () => values.get(reservationReferenceKey) || '',
  checkoutCart: structuredClone(items),
  $: id => id === 'customerPhone' ? customerPhone : null,
  resetWompiButton: () => { buttonResets += 1; },
  recoverWompiCheckoutState: () => { recoveryChecks += 1; return Promise.resolve(null); },
  fetch: async () => { unexpectedNetworkCalls += 1; throw new Error('Network access is not part of this mock.'); },
  document: {
    createElement(tag) {
      if (tag === 'form') return { submit() { formSubmits += 1; } };
      throw new Error(`No se permite crear ${tag} en esta regresión.`);
    },
  },
});

const localFunctions = [
  'readWompiCheckoutRequestRecords',
  'writeWompiCheckoutRequestRecords',
  'findWompiCheckoutRequestRecord',
  'storeWompiCheckoutRequestRecord',
  'selectWompiCheckoutRequest',
  'latestRecoverableWompiRequest',
  'isVerifiableWompiReturnRecord',
  'captureWompiRedirectTransactionId',
].map(name => extractFunction(sandboxHtml, name)).join('\n');
vm.runInContext(localFunctions, context);
vm.runInContext(`window.addEventListener('pageshow', ${extractPageshowCallback(sandboxHtml)});`, context);
assert.equal(typeof pageshowHandler, 'function', 'El callback real pageshow de Sandbox queda capturado.');

// Cancelar/volver del selector PSE puede regresar por el historial sin ID de
// transacción: sólo se conservan las claves opacas del checkout ya publicado.
assert.equal(new URL(location.href).searchParams.has('id'), false, 'El retorno de cancelación no afirma que exista una transacción pagada.');
pageshowHandler({ persisted: true });
assert.equal(recoveryChecks, 1, 'Volver desde el selector lleva al chequeo de recuperación, no a un nuevo pago automático.');
assert.equal(customerPhone.value, '', 'El retorno no reutiliza el dato del checkout desde la página restaurada.');
assert.equal(window.__sirevyaWompiInProgress, false, 'El guard transitorio se limpia al volver.');
assert.equal(buttonResets, 1, 'El botón se restablece sin repetir el submit.');
assert.equal(historyWrites, 0, 'Un retorno sin transaction_id no se disfraza como retorno de pago verificado.');
assert.equal(unexpectedNetworkCalls, 0, 'No se llama a Wompi ni a servicios remotos desde el mock.');
assert.equal(formSubmits, 0, 'Volver/cancelar no vuelve a enviar el formulario de pago.');
assert.deepEqual([...values], [...storageBeforeReturn], 'La referencia, el request publicado y la reserva original quedan intactos.');
const reservationAfterReturn = JSON.parse(values.get(reservationKey)).find(row => row.reference === reference);
assert.equal(reservationAfterReturn.startedAt, startedAt, 'El retorno conserva el inicio original del hold.');
assert.equal(reservationAfterReturn.startedAt + reservationTtlMs, originalReservationExpiresAt,
  'El retorno conserva el mismo vencimiento absoluto de diez minutos.');
assert.ok(originalReservationExpiresAt - Date.now() > 0 && originalReservationExpiresAt - Date.now() <= remainingHoldBeforeReturnMs,
  'El tiempo restante puede disminuir, pero no vuelve a diez minutos.');

const reentry = context.selectWompiCheckoutRequest(reference);
assert.equal(reentry.requestId, requestId, 'Reabrir el checkout reutiliza el request id ya publicado.');
assert.equal(reentry.record.reference, reference, 'Reabrir mantiene la misma referencia de reserva.');
assert.equal(reentry.requiresNewReference, undefined, 'Un request publicado no fuerza una referencia nueva.');
assert.equal(JSON.parse(values.get(requestKey)).length, 1, 'El retorno no duplica el registro local del checkout.');
assert.equal(JSON.parse(values.get(reservationKey)).length, 1, 'El retorno no crea una segunda reserva local.');
assert.equal(values.get(reservationReferenceKey), reference, 'El puntero de reserva conserva la referencia original.');
assert.equal(JSON.parse(values.get(reservationKey))[0].startedAt + reservationTtlMs, originalReservationExpiresAt,
  'La reentrada conserva el vencimiento original y no crea un hold nuevo.');
assert.equal(unexpectedNetworkCalls, 0, 'La reentrada mock tampoco inicia una llamada al proveedor.');
assert.equal(formSubmits, 0, 'La reentrada no realiza pago mientras no haya nueva confirmación explícita.');

console.log('PASS pse_sandbox_bank_selector_cancel_mock_regression: conserva referencia, request y vencimiento original del hold de 10 min; no paga ni accede a red.');
