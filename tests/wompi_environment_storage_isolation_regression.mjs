import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const production = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const sandbox = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const prodPrefix = 'sirevya:wompi:production:v2:';
const sandboxPrefix = 'sirevya:wompi:sandbox:v2:';
const legacyRequestsKey = 'jm_wompi_checkout_requests_v1';
const prodRequestsKey = `${prodPrefix}checkout_requests`;
const sandboxRequestsKey = `${sandboxPrefix}checkout_requests`;

assert.match(production, /const WOMPI_STORAGE_ENVIRONMENT='production'/);
assert.match(sandbox, /const WOMPI_STORAGE_ENVIRONMENT='sandbox'/);
assert.match(production, /const WOMPI_STORAGE_PREFIX='sirevya:wompi:production:v2:'/);
assert.match(sandbox, /const WOMPI_STORAGE_PREFIX='sirevya:wompi:sandbox:v2:'/);
assert.notEqual(prodRequestsKey, sandboxRequestsKey);
for (const suffix of ['pending_reference', 'pending_time', 'cart', 'reservation_time', 'reservation_reference', 'reservation_items', 'reservations']) {
  assert.ok(production.includes(`\${WOMPI_STORAGE_PREFIX}${suffix}`), `Production namespaces ${suffix}`);
  assert.ok(sandbox.includes(`\${WOMPI_STORAGE_PREFIX}${suffix}`), `Sandbox namespaces ${suffix}`);
}
assert.match(production, /const WOMPI_RETURN_NOTICE_KEY=`\$\{WOMPI_STORAGE_PREFIX\}return_notice`/);
assert.doesNotMatch(sandbox, /sirevya_wompi_return_notice_v1/);

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `Missing function ${name}`);
  const open = source.indexOf('{', source.indexOf(')', start));
  let depth = 0, quote = '', escaped = false;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) { if (escaped) escaped = false; else if (ch === '\\') escaped = true; else if (ch === quote) quote = ''; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  assert.fail(`Unclosed function ${name}`);
}
function makeContext(environment, prefix, data, extras = {}) {
  const context = vm.createContext({
    Date, URL,
    WOMPI_STORAGE_ENVIRONMENT: environment,
    WOMPI_CHECKOUT_REQUESTS_KEY: `${prefix}checkout_requests`,
    WOMPI_LEGACY_CHECKOUT_REQUESTS_KEY: legacyRequestsKey,
    WOMPI_RETURN_NOTICE_KEY: `${prefix}return_notice`,
    WOMPI_RETURN_NOTICE_MAX_AGE: 30 * 60 * 1000,
    WOMPI_RETURN_TRANSACTION_ID_PATTERN: /^[A-Za-z0-9_-]{1,128}$/,
    WOMPI_RETURN_LOOKBACK_MS: 30 * 60 * 1000,
    localStorage: {
      getItem: key => data.has(key) ? data.get(key) : null,
      setItem: (key, value) => data.set(key, String(value)),
      removeItem: key => data.delete(key),
    },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    ...extras,
  });
  return context;
}
const requestId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const sbxRow = { environment: 'sandbox', requestId, reference: `SBX-${'A'.repeat(32)}`, attemptReference: `SW-${'B'.repeat(32)}`, status: 'published', updatedAt: Date.now() };
const prodRow = { environment: 'production', requestId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', reference: 'JMRES-TEST-PROD-ISOLATION-001', attemptReference: `SW-${'C'.repeat(32)}`, status: 'published', updatedAt: Date.now() };
const legacyValue = JSON.stringify([sbxRow]);
const historicalKeys = ['jm_wompi_pending_reference_v5','jm_wompi_pending_time_v5','jm_wompi_cart_v5','jm_wompi_reservation_time_v5','jm_wompi_reservation_reference_v6','jm_wompi_reservation_items_v2','jm_wompi_reservations_v3','sirevya_wompi_return_notice_v1'];
const data = new Map([
  ...historicalKeys.map(key => [key, `historical:${key}`]),
  [legacyRequestsKey, legacyValue],
  [`${sandboxPrefix}return_notice`, String(Date.now())],
  [sandboxRequestsKey, JSON.stringify([sbxRow])],
  [prodRequestsKey, JSON.stringify([prodRow])],
]);

for (const [source, environment, prefix] of [[production, 'production', prodPrefix], [sandbox, 'sandbox', sandboxPrefix]]) {
  const context = makeContext(environment, prefix, data);
  for (const name of ['readWompiCheckoutRequestRecords', 'writeWompiCheckoutRequestRecords', 'storeWompiCheckoutRequestRecord']) {
    vm.runInContext(extractFunction(source, name), context);
  }
  const records = context.readWompiCheckoutRequestRecords();
  assert.equal(records.length, 1, `${environment} sees only its own namespaced request`);
  assert.equal(records[0].environment, environment);
}

// A normal Production visit ignores a Sandbox row and never opens the recovery gate,
// even if a request exists in Production storage; only a bound return opens it.
const gateCalls = { prepare: 0, restore: 0 };
const browser = { location: { href: 'https://sirevya.com.co/' }, history: { state: null, replaceState() {} }, __sirevyaWompiInProgress: true };
const context = makeContext('production', prodPrefix, data, {
  window: browser,
  document: { body: { style: { overflow: '' } } },
  $: () => null,
  resetWompiButton: () => {},
  restoreCheckoutFromReservation: () => { gateCalls.restore += 1; },
  prepareWompiRecoveryGate: () => { gateCalls.prepare += 1; },
  wompiReturnRecordHint: null,
  wompiReturnSignalSeen: false,
});
for (const name of ['readWompiCheckoutRequestRecords', 'writeWompiCheckoutRequestRecords', 'storeWompiCheckoutRequestRecord', 'recoverableWompiRecords', 'latestRecoverableWompiRequest', 'hasWompiRecoveryRecord', 'consumeWompiReturnNotice', 'captureWompiRedirectTransactionId']) {
  vm.runInContext(extractFunction(production, name), context);
}
let pageshow;
context.window.addEventListener = (_name, listener) => { pageshow = listener; };
const pageshowStart = production.indexOf("window.addEventListener('pageshow',event=>{");
assert.notEqual(pageshowStart, -1);
const listenerEnd = production.indexOf('\n});', pageshowStart);
vm.runInContext(production.slice(pageshowStart, listenerEnd + 4), context);
pageshow({ persisted: false });
assert.equal(gateCalls.prepare, 0, 'normal visit with no Wompi return never displays modal');
assert.equal(gateCalls.restore, 0, 'foreign pending records do not trigger recovery-side catalog behavior');
assert.equal(context.hasWompiRecoveryRecord(), true, 'same-environment pending state remains discoverable for checkout guards');

// A normal Sandbox visit ignores an unbound historical Production request in the shared legacy key.
const productionLegacyOnly = new Map([[legacyRequestsKey, JSON.stringify([{ ...prodRow, environment: undefined }])]]);
const sandboxNormalVisit = makeContext('sandbox', sandboxPrefix, productionLegacyOnly, {
  window: { location: { href: 'https://sirevya.com.co/sandbox/' }, history: { state: null, replaceState() {} } },
  wompiReturnRecordHint: null,
});
for (const name of [
  'readWompiCheckoutRequestRecords',
  'readLegacyWompiCheckoutRequestRecordsForReturn',
  'latestRecoverableWompiRequest',
  'captureWompiRedirectTransactionId'
]) {
  vm.runInContext(extractFunction(sandbox, name), sandboxNormalVisit);
}
assert.equal(sandboxNormalVisit.captureWompiRedirectTransactionId(), false,
  'a normal Sandbox page load must not interpret a Production historical row as a Wompi return');
assert.equal(sandboxNormalVisit.latestRecoverableWompiRequest(), null,
  'Sandbox recovery must not expose an unbound Production record');
assert.equal(productionLegacyOnly.has(sandboxRequestsKey), false,
  'Sandbox must not copy a legacy Production row into its own namespaced store');
const untouchedProductionLegacyRow = JSON.parse(productionLegacyOnly.get(legacyRequestsKey))[0];
assert.equal(untouchedProductionLegacyRow.requestId, prodRow.requestId);
assert.equal(untouchedProductionLegacyRow.reference, prodRow.reference);
assert.equal(untouchedProductionLegacyRow.environment, undefined,
  'the shared historical Production row remains unchanged on a normal Sandbox visit');

// A fully bound Production return is recognized in its own namespace.
browser.location.href = `https://sirevya.com.co/?id=TX-SYNTHETIC-2&sirevya_checkout_request_id=${prodRow.requestId}&sirevya_reference=${prodRow.reference}&sirevya_attempt_reference=${prodRow.attemptReference}`;
pageshow({ persisted: false });
assert.equal(gateCalls.prepare, 1, 'a legitimate return bound to request, reference and attempt opens recovery');
assert.equal(data.get(legacyRequestsKey), legacyValue, 'the historical shared request key remains unchanged after return handling');

// A legacy row is considered only for an exact return binding and remains untouched;
// migration to the new namespace occurs only after server verification in recovery code.
const legacyOnly = new Map([[legacyRequestsKey, JSON.stringify([prodRow])]]);
const returnUrl = new URL('https://sirevya.com.co/');
returnUrl.searchParams.set('id', 'TX-SYNTHETIC-1');
returnUrl.searchParams.set('sirevya_checkout_request_id', prodRow.requestId);
returnUrl.searchParams.set('sirevya_reference', prodRow.reference);
returnUrl.searchParams.set('sirevya_attempt_reference', prodRow.attemptReference);
const legacyContext = makeContext('production', prodPrefix, legacyOnly, {
  window: { location: { href: returnUrl.href }, history: { state: null, replaceState() {} } },
  wompiReturnRecordHint: null, wompiReturnSignalSeen: false,
});
for (const name of ['readWompiCheckoutRequestRecords', 'writeWompiCheckoutRequestRecords', 'storeWompiCheckoutRequestRecord', 'readLegacyWompiCheckoutRequestRecordsForReturn', 'recoverableWompiRecords', 'captureWompiRedirectTransactionId']) {
  vm.runInContext(extractFunction(production, name), legacyContext);
}
assert.equal(legacyContext.captureWompiRedirectTransactionId(), true);
assert.equal(legacyOnly.get(legacyRequestsKey), JSON.stringify([prodRow]), 'historical key is not overwritten or removed');
assert.equal(legacyOnly.has(prodRequestsKey), false, 'legacy row is not migrated before backend verification');
assert.equal(legacyContext.wompiReturnRecordHint.requestId, prodRow.requestId);

// Recovery protections, checkout/cart contracts, and the original 600-second TTL remain.
assert.match(production, /if\(wompiRecoveryBlocksPayment\(\)\)/);
assert.match(sandbox, /if\(wompiRecoveryBlocksPayment\(\)\)/);
assert.match(production, /const WOMPI_RESERVATION_TTL=10\*60\*1000/);
assert.match(sandbox, /const WOMPI_RESERVATION_TTL=10\*60\*1000/);
assert.match(production, /function saveWompiCart\(\)/);
assert.match(sandbox, /function saveWompiCart\(\)/);
assert.ok(production.includes('if(wompiReturnRecordHint&&hasWompiRecoveryRecord()&&latestRecoverableWompiRequest())prepareWompiRecoveryGate()'));
assert.match(production, /action:'reconcile_return_state',environment:'prod'/);
assert.match(sandbox, /const returnStateAction=options\.readOnly===true\?'query_return_state':'reconcile_return_state'/,
  'Sandbox selects query_return_state for read-only queries and preserves reconcile_return_state for normal returns');
assert.match(sandbox, /body:JSON\.stringify\(\{action:returnStateAction,reference:record\.reference/,
  'Sandbox sends the selected return-state action with the bound request context');
assert.ok(production.includes("if(!response.ok||data?.success!==true"));
for (const key of historicalKeys) assert.equal(data.get(key), `historical:${key}`, `legacy key ${key} is untouched`);
assert.ok(sandbox.includes("if(!response.ok||data?.success!==true"));

console.log('PASS wompi_environment_storage_isolation_regression: claves por entorno, visita normal sin modal, retorno exacto, protección de checkout/TTL, clave histórica intacta y carrito namespaced; sin compras, cobros ni llamadas externas.');
