import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 6)) throw new Error('Node 22.6+ is required for --experimental-strip-types');
if (process.env.SIREVYA_PROD_RETURN_CHILD !== '1') {
  const child = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', fileURLToPath(import.meta.url)], {
    encoding: 'utf8', env: { ...process.env, SIREVYA_PROD_RETURN_CHILD: '1' },
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(child.stderr || child.stdout || `Production Edge child exited ${child.status}`);
  process.stdout.write(child.stdout); process.stderr.write(child.stderr); process.exit(0);
}

const requestId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const reference = 'JMRES-TEST-PROD-RETURN-001';
const attemptReference = `SW-${'A'.repeat(32)}`;
const transactionId = 'TX-SYNTHETIC-PROD-001';
const phone = '3001234567';
const phoneHash = createHash('sha256').update(phone).digest('hex');
const productId = '11111111-1111-4111-8111-111111111111';
const serviceKey = 'synthetic-service-role';
const providerKey = 'synthetic-wompi-production-key';
const env = { SUPABASE_URL: 'https://supabase.invalid', SUPABASE_SERVICE_ROLE_KEY: serviceKey, WOMPI_PRIVATE_KEY: providerKey };
let handler;
let providerStatus = 'PENDING';
let attemptStatus = 'PENDING';
let orderStatus = 'PENDING';
let linkedTransactionId = transactionId;
let reconciliationRequired = false;
let lockStatus = 'ACTIVE';
let lockExpiryValue = null;
let lockTransactionOverride = null;
let lockReconciliationRequired = false;
let reservationState = 'ACTIVE';
let reservationStartedAt = Date.now() - 1000;
let reservationExpiresAt = reservationStartedAt + 600000;
let requestExpiresAt = reservationExpiresAt;
let lockExpiresAt = reservationExpiresAt;
let safeToRetryPersisted = false;
let safeToRenewPersisted = false;
let attemptTerminalAt = null;
let lockTerminalAt = null;
let providerOverride = {};
const rpcBodies = [];
const providerCalls = [];
const reconciliationDispatches = [];
const idempotentApplications = new Set();
let mutatingEffects = 0;
const iso = value => new Date(value).toISOString();
function persistedState() {
  const id = linkedTransactionId;
  return {
    success: true, reference, checkoutRequestId: requestId, attemptReference,
    requestState: 'published', requestExpiresAt: iso(requestExpiresAt), requestAmountInCents: 200000,
    safeToRetry: safeToRetryPersisted, safeToRenew: safeToRenewPersisted,
    terminalAt: Number.isFinite(attemptTerminalAt) && Number.isFinite(lockTerminalAt)
      ? iso(Math.max(attemptTerminalAt, lockTerminalAt)) : null,
    terminalGraceUntil: Number.isFinite(attemptTerminalAt) && Number.isFinite(lockTerminalAt)
      ? iso(Math.max(attemptTerminalAt, lockTerminalAt) + 15 * 60 * 1000) : null,
    order: { reference, total: 2000, items: [{ id: productId, qty: 1, color: '', size: '' }],
      paymentStatus: orderStatus, transactionId: id, wompiReconciliationRequired: reconciliationRequired, couponReconciliationRequired: false },
    attempt: { attemptReference, orderReference: reference, checkoutRequestId: requestId,
      status: attemptStatus, transactionId: id, amountInCents: 200000, currency: 'COP', environment: 'prod',
      terminalAt: attemptTerminalAt ? iso(attemptTerminalAt) : '' },
    lock: {
      status: lockStatus,
      expiresAt: lockExpiryValue ?? iso(lockExpiresAt),
      terminalAt: lockTerminalAt ? iso(lockTerminalAt) : '',
      transactionId: lockTransactionOverride ?? id,
      reconciliationRequired: lockReconciliationRequired || reconciliationRequired,
    },
    reservation: { state: reservationState, startedAt: iso(reservationStartedAt), expiresAt: iso(reservationExpiresAt), matchesOrder: true,
      items: [{ id: productId, qty: 1, color: '', size: '' }] },
  };
}
function setStatuses(status, { late = false } = {}) {
  providerStatus = status;
  attemptStatus = late ? 'APPROVED_LATE' : status;
  orderStatus = status;
  reconciliationRequired = false;
  linkedTransactionId = transactionId;
  reservationState = status === 'APPROVED' ? 'CONVERTED' : 'ACTIVE';
  safeToRetryPersisted = ['DECLINED', 'ERROR', 'VOIDED'].includes(status);
  safeToRenewPersisted = false;
  attemptTerminalAt = ['DECLINED', 'ERROR', 'VOIDED'].includes(status) ? Date.now() - 30 * 1000 : null;
  lockTerminalAt = attemptTerminalAt;
}

globalThis.Deno = { env: { get: key => env[key] ?? null }, serve: fn => { handler = fn; } };
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  const method = String(init.method || 'GET').toUpperCase();
  if (url.pathname.endsWith('/rpc/read_storefront_wompi_return_state')) {
    const body = JSON.parse(init.body || '{}'); rpcBodies.push(body);
    assert.deepEqual(body, { p_request_id: requestId, p_reference: reference, p_attempt_reference: attemptReference, p_customer_phone_hash: phoneHash });
    assert.ok(init.headers.apikey === serviceKey);
    return Response.json(persistedState());
  }
  if (url.hostname === 'production.wompi.co') {
    assert.equal(method, 'GET', 'Wompi lookup must be read-only');
    assert.match(url.pathname, /^\/v1\/transactions\/[A-Za-z0-9_-]{1,128}$/);
    const txid = decodeURIComponent(url.pathname.split('/').at(-1));
    providerCalls.push({ txid, auth: init.headers.Authorization, url: url.href });
    return Response.json({ data: { id: txid, reference: attemptReference, status: providerStatus,
      amount_in_cents: 200000, currency: 'COP', ...providerOverride } });
  }
  if (url.pathname.endsWith('/functions/v1/wompi-webhook')) {
    assert.equal(method, 'POST');
    assert.equal(init.headers.apikey, serviceKey);
    assert.equal(init.headers.Authorization, `Bearer ${serviceKey}`);
    const body = JSON.parse(init.body);
    assert.deepEqual(body, { action: 'reconcile_verified_transaction', environment: 'prod', transaction_id: transactionId,
      reference, checkout_request_id: requestId, attempt_reference: attemptReference });
    reconciliationDispatches.push(body);
    const key = `${body.environment}|${body.transaction_id}|${body.reference}|${body.checkout_request_id}|${body.attempt_reference}`;
    if (!idempotentApplications.has(key)) {
      idempotentApplications.add(key); mutatingEffects++;
      attemptStatus = 'APPROVED'; orderStatus = 'APPROVED'; reservationState = 'CONVERTED';
      reconciliationRequired = false; safeToRetryPersisted = false; safeToRenewPersisted = false;
    }
    return Response.json({ received: true });
  }
  throw new Error(`Unexpected network request blocked by test: ${url.href}`);
};
await import(new URL('../supabase/functions/wompi-create-checkout/index.ts', import.meta.url).href);
assert.equal(typeof handler, 'function');
async function call(action, body = {}) {
  const response = await handler(new Request('https://edge.invalid/wompi-create-checkout', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, environment: 'prod', reference, checkout_request_id: requestId,
      attempt_reference: attemptReference, phone, ...body }),
  }));
  return { status: response.status, body: await response.json() };
}

// Return transaction_id is used as an ID-only authenticated provider lookup; never search by reference.
let result = await call('query_return_state', { transaction_id: transactionId });
assert.equal(result.status, 200);
assert.equal(result.body.state, 'PENDING');
assert.equal(result.body.verifiedTransactionId, transactionId);
assert.equal(providerCalls.at(-1).url, `https://production.wompi.co/v1/transactions/${transactionId}`);
assert.equal(providerCalls.at(-1).auth, `Bearer ${providerKey}`);
assert.equal(providerCalls.some(call => call.url.includes('?reference=')), false);
assert.equal(rpcBodies.at(-1).p_customer_phone_hash, phoneHash);

// The local ledger can supply the ID too. If no local ID or redirect ID exists, the state stays ambiguous.
linkedTransactionId = '';
result = await call('query_return_state');
assert.equal(result.body.state, 'AMBIGUOUS');
assert.equal(result.body.providerStatus, 'TRANSACTION_ID_REQUIRED');
linkedTransactionId = transactionId;
const callsBeforeBad = providerCalls.length;
result = await call('query_return_state', { transaction_id: 'TX-WRONG' });
assert.equal(result.body.state, 'AMBIGUOUS');
assert.equal(result.body.code, 'WOMPI_RETURN_PROVIDER_MISMATCH');
assert.equal(providerCalls.length, callsBeforeBad);

// Provider disagreement on reference, amount, or currency must fail closed.
for (const override of [{ reference: 'SW-OTHER' }, { amount_in_cents: 200001 }, { currency: 'USD' }, { id: 'TX-OTHER' }]) {
  providerOverride = override;
  result = await call('query_return_state', { transaction_id: transactionId });
  assert.equal(result.body.state, 'AMBIGUOUS');
  assert.equal(result.body.safeToRetry, false);
}
providerOverride = {};

// Map all relevant provider/local states and verify the exact amount/currency binding.
setStatuses('PENDING');
result = await call('query_return_state'); assert.equal(result.body.state, 'PENDING');
safeToRetryPersisted = true;
result = await call('query_return_state'); assert.equal(result.body.state, 'PENDING'); assert.equal(result.body.safeToRetry, false);
setStatuses('APPROVED');
result = await call('query_return_state'); assert.equal(result.body.state, 'APPROVED');
assert.equal(result.body.safeToRetry, false);

// Production stores COMPLETED lock expiry as PostgreSQL infinity. Accept it
// only when the approved order, approved attempt and lock share one exact
// transaction id and all reconciliation flags remain clear.
lockStatus = 'COMPLETED';
lockExpiryValue = 'infinity';
result = await call('query_return_state', { transaction_id: transactionId });
assert.equal(result.body.state, 'APPROVED',
  'a completed, fully verified approval must not be rejected because PostgreSQL represents its lock expiry as infinity');
assert.equal(result.body.lockStatus, 'COMPLETED');
assert.equal(result.body.verifiedTransactionId, transactionId);
lockTransactionOverride = 'TX-DIFFERENT';
result = await call('query_return_state', { transaction_id: transactionId });
assert.equal(result.body.state, 'AMBIGUOUS',
  'a completed lock with a transaction ID different from the approved order must fail closed');
lockTransactionOverride = null;
lockReconciliationRequired = true;
result = await call('query_return_state', { transaction_id: transactionId });
assert.equal(result.body.state, 'AMBIGUOUS',
  'a completed lock requiring reconciliation must fail closed even when its expiry is infinity');
lockReconciliationRequired = false;
lockStatus = 'ACTIVE';
lockExpiryValue = null;
setStatuses('APPROVED', { late: true });
safeToRetryPersisted = true;
result = await call('query_return_state'); assert.equal(result.body.state, 'APPROVED_LATE');
assert.equal(result.body.safeToRetry, false);
for (const state of ['DECLINED', 'ERROR', 'VOIDED']) {
  setStatuses(state);
  result = await call('query_return_state');
  assert.equal(result.body.state, state);
  assert.equal(result.body.safeToRetry, false, `${state} must remain blocked during the 15-minute terminal grace even with an active hold`);
}
// The Edge independently requires both persisted terminal timestamps to clear
// the grace; a stale RPC safeToRetry=true cannot override either timestamp.
setStatuses('DECLINED');
safeToRetryPersisted = true;
attemptTerminalAt = Date.now() - 16 * 60 * 1000;
lockTerminalAt = Date.now() - 14 * 60 * 1000;
result = await call('query_return_state');
assert.equal(result.body.safeToRetry, false, 'lock terminal grace still blocks a retry');
attemptTerminalAt = Date.now() - 14 * 60 * 1000;
lockTerminalAt = Date.now() - 16 * 60 * 1000;
result = await call('query_return_state');
assert.equal(result.body.safeToRetry, false, 'attempt terminal grace still blocks a retry');
// The RPC/Edge contract uses one deadline from the later terminal timestamp.
attemptTerminalAt = Date.now() - 20 * 60 * 1000;
lockTerminalAt = Date.now() - 10 * 60 * 1000;
result = await call('query_return_state');
assert.equal(result.body.safeToRetry, false, 'the later lock timestamp determines the canonical 15-minute deadline');
assert.equal(result.body.terminalAt, iso(lockTerminalAt));
assert.equal(result.body.terminalGraceUntil, iso(lockTerminalAt + 15 * 60 * 1000));
attemptTerminalAt = Date.now() - 20 * 60 * 1000;
lockTerminalAt = Date.now() - 16 * 60 * 1000;
result = await call('query_return_state');
assert.equal(result.body.safeToRetry, true, 'retry becomes eligible only after max(attempt, lock)+15 minutes');
// A reconciliation flag must veto even a stale/incorrect RPC retry=true result.
setStatuses('DECLINED');
safeToRetryPersisted = true;
reconciliationRequired = true;
result = await call('query_return_state');
assert.equal(result.body.state, 'AMBIGUOUS');
assert.equal(result.body.safeToRetry, false);
// Expired reservation cannot become retryable even with a terminal provider result.
setStatuses('DECLINED');
reservationState = 'EXPIRED'; reservationStartedAt = Date.now() - 25 * 60 * 1000;
reservationExpiresAt = reservationStartedAt + 600000; requestExpiresAt = reservationExpiresAt; lockExpiresAt = reservationExpiresAt;
result = await call('query_return_state'); assert.equal(result.body.state, 'DECLINED'); assert.equal(result.body.safeToRetry, false);
assert.equal(result.body.safeToRenew, false);

// A separately verified terminal renewal is possible only after the original
// 600-second reservation/request/lock and the 15-minute terminal grace expired.
setStatuses('DECLINED');
reservationState = 'EXPIRED';
reservationStartedAt = Date.now() - 25 * 60 * 1000;
reservationExpiresAt = reservationStartedAt + 600000;
requestExpiresAt = reservationExpiresAt;
lockExpiresAt = reservationExpiresAt;
safeToRenewPersisted = true;
attemptTerminalAt = Date.now() - 16 * 60 * 1000;
lockTerminalAt = attemptTerminalAt;
result = await call('query_return_state');
assert.equal(result.body.state, 'DECLINED');
assert.equal(result.body.safeToRetry, false, 'expired original reservation can never be reused');
assert.equal(result.body.safeToRenew, true, 'server permits only a fresh reservation after verified terminal/grace expiry');
assert.equal(result.body.reservationExpiresAt, iso(reservationExpiresAt), 'the original expiry is reported unchanged');

attemptTerminalAt = Date.now() - 14 * 60 * 1000;
lockTerminalAt = attemptTerminalAt;
result = await call('query_return_state');
assert.equal(result.body.safeToRenew, false, 'terminal grace prevents premature new reservation');

attemptTerminalAt = Date.now() - 16 * 60 * 1000;
lockTerminalAt = attemptTerminalAt;
lockExpiresAt = Date.now() + 5 * 60 * 1000;
result = await call('query_return_state');
assert.equal(result.body.safeToRenew, false, 'a still-live prior checkout lock blocks a new reservation');
lockExpiresAt = reservationExpiresAt;
reconciliationRequired = true;
result = await call('query_return_state');
assert.equal(result.body.state, 'AMBIGUOUS');
assert.equal(result.body.safeToRenew, false, 'pending reconciliation blocks new reservation');
reconciliationRequired = false;

// A verified return is dispatched to the authenticated webhook, then reread; a repeated dispatch has one idempotent effect.
setStatuses('APPROVED');
// Provider says APPROVED, while the persisted order/attempt still await webhook reconciliation.
attemptStatus = 'PENDING'; orderStatus = 'PENDING'; reservationState = 'ACTIVE';
reservationStartedAt = Date.now() - 1000; reservationExpiresAt = reservationStartedAt + 600000; requestExpiresAt = reservationExpiresAt; lockExpiresAt = reservationExpiresAt;
const providerCallsBeforeReconcile = providerCalls.length;
result = await call('reconcile_return_state');
assert.equal(result.status, 200);
assert.equal(result.body.reconciliationApplied, true);
assert.equal(result.body.state, 'APPROVED');
assert.equal(providerCalls.length, providerCallsBeforeReconcile + 2, 'reconcile verifies Wompi before and after the webhook dispatch');
assert.equal(reconciliationDispatches.length, 1);
result = await call('reconcile_return_state');
assert.equal(result.body.reconciliationApplied, true);
assert.equal(reconciliationDispatches.length, 1, 'a fully reconciled repeat is short-circuited without redispatching the webhook');
assert.equal(mutatingEffects, 1, 'the local idempotency model applies the simulated side effect once');

// Production frontend contract: production endpoint only, no persistent phone, bound URL cleanup, original TTL, fail-closed entry points.
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const migration = await readFile(new URL('../supabase/migrations/20261128204500_wompi_production_return_state_read_rpc.sql', import.meta.url), 'utf8');
const approvedGuard = await readFile(new URL('../supabase/migrations/20261128235500_wompi_checkout_approved_guard.sql', import.meta.url), 'utf8');
const terminalRetryMigration = await readFile(new URL('../supabase/migrations/20261128235600_wompi_terminal_retry_original_reservation.sql', import.meta.url), 'utf8');
const webhook = await readFile(new URL('../supabase/functions/wompi-webhook/index.ts', import.meta.url), 'utf8');
const checkout = await readFile(new URL('../supabase/functions/wompi-create-checkout/index.ts', import.meta.url), 'utf8');
function extractFunction(source, name) {
  const marker = `function ${name}(`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `No se encontró ${marker}`);
  const open = source.indexOf('{', source.indexOf(')', start));
  let depth = 0, quote = '', escaped = false;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) { if (escaped) escaped = false; else if (ch === '\\') escaped = true; else if (ch === quote) quote = ''; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  assert.fail(`No se encontró el cierre de ${name}`);
}
const checkoutStorageKey = 'sirevya:wompi:production:v2:checkout_requests';
const approvedRow = { environment: 'production', requestId, reference, attemptReference, status: 'settled', updatedAt: Date.now(), returnTransactionId: transactionId };
const checkoutStorage = new Map([[checkoutStorageKey, JSON.stringify([approvedRow])]]);
const testCrypto = { randomUUID: () => 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };
const localStorage = {
  getItem: key => checkoutStorage.has(key) ? checkoutStorage.get(key) : null,
  setItem: (key, value) => checkoutStorage.set(key, String(value)),
  removeItem: key => checkoutStorage.delete(key),
};
const browserContext = vm.createContext({ Date, crypto: testCrypto, localStorage, WOMPI_STORAGE_ENVIRONMENT: 'production', WOMPI_CHECKOUT_REQUESTS_KEY: checkoutStorageKey,
  WOMPI_RESERVATION_TTL: 600000, wompiReturnRecordHint: null, wompiRecoveryState: { status: 'idle' } });
for (const name of ['newWompiCheckoutRequestId', 'readWompiCheckoutRequestRecords', 'writeWompiCheckoutRequestRecords',
  'findWompiCheckoutRequestRecord', 'storeWompiCheckoutRequestRecord', 'recoverableWompiRecords', 'latestRecoverableWompiRequest',
  'hasWompiRecoveryRecord', 'selectWompiCheckoutRequest', 'wompiRecoveryBlocksPayment']) {
  vm.runInContext(extractFunction(html, name), browserContext);
}
assert.equal(browserContext.hasWompiRecoveryRecord(), false, 'a reconciled approval does not globally block a later purchase');
assert.equal(browserContext.latestRecoverableWompiRequest(), null, 'settled references are not treated as unresolved return sessions');
const approvedSelection = browserContext.selectWompiCheckoutRequest(reference);
assert.equal(approvedSelection.requiresRecovery, true, 'settled cannot be converted into a new checkout request');
assert.equal(approvedSelection.record.requestId, requestId);
assert.equal(JSON.parse(checkoutStorage.get(checkoutStorageKey)).length, 1, 'no second local request/reference is created');
browserContext.wompiRecoveryState = { status: 'APPROVED', safeToRetry: false, safeToRenew: false };
assert.equal(browserContext.wompiRecoveryBlocksPayment(), true, 'APPROVED is never an eligible retry');
browserContext.wompiRecoveryState = { status: 'APPROVED', reconciliationApplied: true, safeToRetry: false, safeToRenew: false };
assert.equal(browserContext.wompiRecoveryBlocksPayment(), false, 'a reconciled approval does not globally block a different purchase');
const separatePurchase = browserContext.selectWompiCheckoutRequest('JMRES-NEW-POST-APPROVAL-001');
assert.ok(separatePurchase.requestId, 'a distinct legitimate purchase may receive an independent request id');
assert.equal(JSON.parse(checkoutStorage.get(checkoutStorageKey)).length, 2, 'the prior approved reference is retained without suppressing the new reference');
browserContext.wompiRecoveryState = { status: 'DECLINED', safeToRetry: true, safeToRenew: false };
assert.equal(browserContext.wompiRecoveryBlocksPayment(), false, 'verified terminal may continue while the original reservation is active');
browserContext.wompiRecoveryState = { status: 'DECLINED', safeToRetry: false, safeToRenew: true };
assert.equal(browserContext.wompiRecoveryBlocksPayment(), false, 'only the separate server safeToRenew flag unlocks a new reservation');
browserContext.wompiRecoveryState = { status: 'DECLINED', safeToRetry: false, safeToRenew: false };
assert.equal(browserContext.wompiRecoveryBlocksPayment(), true, 'terminal status without either server authorization remains blocked');
const payWithWompiSource=extractFunction(html,'payWithWompi');
assert.doesNotMatch(payWithWompiSource,/readWompiCheckoutRequestRecords\(\)\.some\(row=>row\.status==='settled'\)/,
  'a settled order must not globally suppress an independent future purchase');
assert.match(html, /const SUPABASE_URL="https:\/\/hnlbbtnfmbnbkcgegufa\.supabase\.co"/);
assert.match(html, /const WOMPI_SIGNATURE_ENDPOINT=SUPABASE_URL\+"\/functions\/v1\/wompi-create-checkout"/);
assert.doesNotMatch(html, /SUPABASE_SERVICE_ROLE_KEY|WOMPI_PRIVATE_KEY/);
assert.match(webhook, /const supportedStatuses = new Set\(\["PENDING", "APPROVED", "DECLINED", "VOIDED", "ERROR"\]\)/);
assert.match(webhook, /transition\.late_approval === true[\s\S]*?status: "APPROVED_LATE", reconciliationRequired: true/);
assert.match(webhook, /if \(\["DECLINED", "VOIDED", "ERROR"\]\.includes\(storedStatus\) && status !== "APPROVED"\)/);
assert.match(html, /const WOMPI_RESERVATION_TTL=10\*60\*1000/);
assert.match(html, /action:'reconcile_return_state',environment:'prod'/);
assert.match(html, /transaction_id:String\(record\.returnTransactionId\|\|''\)/);
assert.match(html, /saveWompiCheckoutAttempt\(activeWompiCheckoutRequestId,paymentReference,String\(data\.attemptReference\),String\(data\.transactionId\|\|data\.transaction_id\|\|''\)\)/);
assert.match(html, /\['inflight','published','manual','terminal','settled','resolved_terminal'/, 'settled is retained across reloads');
assert.match(html, /if\(prior\?\.status==='settled'\)return \{requiresRecovery:true,record:prior\}/, 'an approved request cannot mint a new request id');
assert.match(html, /\['published','manual','unknown','inflight','terminal','settled'\]/, 'settled remains in the return recovery selector');
assert.match(html, /safeToRenew===true&&reservation==='EXPIRED'&&expiry>0&&expiry<=Date\.now\(\)/, 'new reservation requires server authorization and an expired original hold');
assert.match(html, /safeToRetry===true&&reservation==='ACTIVE'&&expiry>Date\.now\(\)/, 'same reservation retry requires server authorization and an active original hold');
assert.match(html, /const approvedUnreconciled=status==='APPROVED'&&wompiRecoveryState\.reconciliationApplied!==true/);
assert.match(html, /if\(ref&&readWompiCheckoutRequestRecords\(\)\.some\(row=>row\.reference===ref&&row\.status==='settled'\)\)/,
  'the old settled reservation is cleared without blocking other references');
assert.match(html, /const hasReturnSignal=explicitBinding\|\|!!\(transactionId&&recentRedirectMarker\)/);
assert.match(html, /if\(!record\)return false/);
assert.match(html, /Math\.abs\(\(expiresAt-startedAt\)-WOMPI_RESERVATION_TTL\)>1000/);
assert.match(html, /Math\.abs\(requestExpiresAt-expiresAt\)>1000/);
assert.match(html, /Math\.abs\(lockExpiresAt-expiresAt\)>1000/);
assert.match(html, /saveReservationRecord\(record\.reference,data\.reservationItems,startedAt\)/);
assert.match(html, /function detailBuyNow\(event\)[\s\S]*?wompiRecoveryBlocksPayment\(\)/);
assert.match(html, /function sendCart\(\)[\s\S]*?wompiRecoveryBlocksPayment\(\)/);
assert.match(html, /async function confirmCheckout\(\)[\s\S]*?wompiRecoveryBlocksPayment\(\)/);
assert.match(html, /selectedPayment\(\)==='Contra entrega'/);
assert.doesNotMatch(html, /localStorage\.setItem\([^\n]*(?:customerPhone|wompiRecoveryPhone)/i);
assert.match(html, /teléfono de contacto que ingresaste en Sirevya antes de ir a Wompi/);
assert.match(html, /perfil del pagador en Wompi muestra otro número/);
assert.match(html, /WOMPI_RETURN_SESSION_UNVERIFIED/);
assert.match(migration, /CREATE FUNCTION public\.read_storefront_wompi_return_state/);
assert.match(migration, /SECURITY DEFINER[\s\S]*?SET search_path TO 'pg_catalog','public','pg_temp'/);
assert.match(migration, /ALTER FUNCTION public\.read_storefront_wompi_return_state\(uuid,text,text,text\) OWNER TO postgres/);
assert.match(migration, /REVOKE ALL ON FUNCTION public\.read_storefront_wompi_return_state\(uuid,text,text,text\)\s+FROM PUBLIC,anon,authenticated,service_role/);
assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.read_storefront_wompi_return_state\(uuid,text,text,text\)\s+TO service_role/);
assert.match(migration, /other\.checkout_request_id=p_request_id/);
assert.match(migration, /other\.order_reference=p_reference/);
assert.match(migration, /other\.status IN \('INITIATED','PENDING','APPROVED','APPROVED_LATE'\)/);
assert.match(migration, /other\.manual_disposition IS NOT NULL/);
assert.match(migration, /other_order\.wompi_reconciliation_required/);
assert.match(migration, /other_order\.coupon_reconciliation_required/);
assert.match(migration, /other_lock\.reconciliation_required/);
assert.match(migration, /AND NOT v_has_other_blocking_attempt/);
assert.match(migration, /v_terminal_at:=greatest\(v_attempt\.terminal_at,v_lock\.terminal_at\)/);
assert.match(migration, /'terminalGraceUntil',v_terminal_grace_until/);
assert.match(migration, /'safeToRetry',\([\s\S]*?v_terminal_grace_until<=v_now[\s\S]*?v_reservation_state='ACTIVE'/);
assert.match(migration, /'safeToRenew',\([\s\S]*?v_terminal_grace_until<=v_now[\s\S]*?v_reservation_state='EXPIRED'/);
assert.match(migration, /v_reservation_expires_at<=v_now[\s\S]*?v_request\.expires_at<=v_now[\s\S]*?v_lock\.expires_at<=v_now/);
assert.match(migration, /expires_at>ir\.created_at\+interval '10 minutes'\+interval '1 second'/);
assert.doesNotMatch(migration, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\s+(?:INTO\s+)?public\./i);
assert.doesNotMatch(migration, /\bFOR\s+UPDATE\b/i);
assert.match(approvedGuard, /CREATE FUNCTION public\.list_wompi_checkout_guard_orders_for_phone/);
assert.match(approvedGuard, /SECURITY DEFINER[\s\S]*?SET search_path TO 'pg_catalog','public','pg_temp'/);
assert.match(approvedGuard, /ALTER FUNCTION public\.list_wompi_checkout_guard_orders_for_phone\(text\) OWNER TO postgres/);
assert.match(approvedGuard, /GRANT EXECUTE ON FUNCTION public\.list_wompi_checkout_guard_orders_for_phone\(text\)\s+TO service_role/);
assert.match(checkout, /rpc\/list_wompi_checkout_guard_orders_for_phone/);
assert.match(checkout, /decideApprovedCartGuard\([\s\S]*?sameCartGuardRows, reference, approvedOrderConfirmationReference/);
assert.match(terminalRetryMigration, /abs\(extract\(epoch FROM \(expires_at-created_at\)\)-600\)>1/);
assert.match(terminalRetryMigration, /IF v_retry_after>now\(\) THEN[\s\S]*?WOMPI_TERMINAL_GRACE/);
assert.match(terminalRetryMigration, /greatest\(v_lock\.terminal_at,v_attempt\.terminal_at\)\+interval '15 minutes'/);
assert.match(terminalRetryMigration, /greatest\(v_attempt\.terminal_at,v_lock\.terminal_at\)\+interval '15 minutes'<=now\(\)/);
assert.match(terminalRetryMigration, /v_attempt\.manual_disposition='NO_TRANSACTION_VERIFIED'/);
assert.match(terminalRetryMigration, /WOMPI_MANUAL_RECOVERY_AUDIT_REQUIRED/);
assert.match(terminalRetryMigration, /'expired',valid AND max_expires_at<=now\(\)/);
assert.match(terminalRetryMigration, /WOMPI_ORIGINAL_RESERVATION_UNVERIFIED/);
assert.match(terminalRetryMigration, /r\.request_id=v_attempt\.checkout_request_id AND r\.reference=v_lock\.reference/);
assert.match(terminalRetryMigration, /v_original_request\.expires_at>now\(\)[\s\S]*?WOMPI_ORIGINAL_REQUEST_ACTIVE/);
assert.match(terminalRetryMigration, /IF v_lock\.expires_at>now\(\) THEN[\s\S]*?WOMPI_TERMINAL_LOCK_ACTIVE/);
assert.match(checkout, /const terminalAtMs = Number\.isFinite\(attemptTerminalAtMs\)[\s\S]*?Math\.max\(attemptTerminalAtMs, lockTerminalAtMs\)/);
assert.match(checkout, /const terminalGraceUntilMs = Number\.isFinite\(terminalAtMs\) \? terminalAtMs \+ WOMPI_TERMINAL_GRACE_MS/);
assert.match(checkout, /const terminalHistoryTimes = \[lockTerminalAt, \.\.\.attempts\.map/);
assert.match(checkout, /Math\.max\(\.\.\.terminalHistoryTimes\) \+ WOMPI_TERMINAL_GRACE_MS/);
assert.match(terminalRetryMigration, /v_lock\.expires_at IS DISTINCT FROM \(v_reservation_window->>'expiresAt'\)::timestamptz/);
assert.match(terminalRetryMigration, /v_expires_at:=\(v_reservation_window->>'expiresAt'\)::timestamptz/);
const pageshow = html.slice(html.indexOf("window.addEventListener('pageshow'"), html.indexOf("async function payWithWompi", html.indexOf("window.addEventListener('pageshow'")));
assert.doesNotMatch(pageshow, /checkoutModal[^\n]*classList\.add\(['"]open/);


// Production UI finalization: only a server-verified, fully reconciled approval may
// remove the paid quantity; other cart rows and unrelated reservation pointers survive.
const normalizeReservationItemsSource = extractFunction(html, 'normalizeReservationItems');
const finalizeApprovedSource = extractFunction(html, 'finalizeVerifiedApprovedWompiPurchase');
const recoverySource = extractFunction(html, 'recoverWompiCheckoutState');
assert.match(finalizeApprovedSource, /data\?\.lockStatus[\s\S]*?COMPLETED/);
assert.match(finalizeApprovedSource, /data\?\.reconciliationApplied===true/);
assert.match(recoverySource, /if\(status==='APPROVED'&&data\.reconciliationApplied===true\)\{[\s\S]*?finalizeVerifiedApprovedWompiPurchase\(record,data,\{preserveCurrentCart:silent,silent\}\)[\s\S]*?return data/);
assert.match(checkout, /lockStatus: String\(lock\?\.status \?\? ""\)\.trim\(\)\.toUpperCase\(\)/);

function makeFinalizeContext(lockStatus = 'COMPLETED') {
  const values = new Map([
    ['cart', JSON.stringify([])],
    ['active-ref', reference],
    ['active-items', 'saved-active-items'],
    ['active-time', 'saved-active-time'],
    ['pending-ref', 'JMRES-UNRELATED-RESERVATION'],
    ['pending-time', 'unrelated-time'],
  ]);
  const gate = { hidden: false, style: { display: 'flex' } };
  const stored = [], forgotten = [], toasts = [];
  const context = vm.createContext({
    Date, console,
    WOMPI_CART_KEY: 'cart',
    WOMPI_RESERVATION_REFERENCE_KEY: 'active-ref',
    WOMPI_RESERVATION_ITEMS_KEY: 'active-items',
    WOMPI_RESERVATION_TIME_KEY: 'active-time',
    WOMPI_PENDING_REFERENCE_KEY: 'pending-ref',
    WOMPI_PENDING_TIME_KEY: 'pending-time',
    localStorage: {
      getItem: key => values.has(key) ? values.get(key) : null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: key => values.delete(key),
    },
    cart: [
      { id: productId, qty: 3, color: 'Negro', size: 'M' },
      { id: '22222222-2222-4222-8222-222222222222', qty: 1, color: '', size: '' },
    ],
    normalizeReservationItems: undefined,
    updateCartBadge: () => {},
    renderCart: () => {},
    forgetReservationRecord: ref => forgotten.push(ref),
    storeWompiCheckoutRequestRecord: row => stored.push(row),
    wompiReturnRecordHint: { reference },
    wompiReturnRecoveryPending: true,
    wompiRecoveryPhoneMemory: phone,
    wompiRecoveryState: { status: 'APPROVED' },
    $: id => id === 'wompiRecoveryGate' ? gate : null,
    resetWompiButton: () => {},
    showToast: message => toasts.push(message),
    document: { body: { style: { overflow: 'hidden' } } },
  });
  vm.runInContext(normalizeReservationItemsSource, context);
  vm.runInContext(finalizeApprovedSource, context);
  context.data = {
    state: 'APPROVED',
    providerStatus: 'APPROVED',
    attemptStatus: 'APPROVED',
    orderStatus: 'APPROVED',
    lockStatus,
    reservationState: 'CONVERTED',
    reconciliationRequired: false,
    reconciliationApplied: true,
    reservationMatchesOrder: true,
    verifiedTransactionId: transactionId,
    reservationItems: [{ id: productId, qty: 2, color: 'Negro', size: 'M' }],
  };
  context.record = { environment: 'production', requestId, reference, attemptReference, status: 'published' };
  return { context, values, gate, stored, forgotten, toasts };
}
const unsafeFinalize = makeFinalizeContext('ACTIVE');
assert.equal(vm.runInContext('finalizeVerifiedApprovedWompiPurchase(record,data)', unsafeFinalize.context), false,
  'an approved payment without a completed lock must not clear the cart');
assert.equal(unsafeFinalize.context.cart[0].qty, 3);
assert.equal(unsafeFinalize.stored.length, 0);
const safeFinalize = makeFinalizeContext();
assert.equal(vm.runInContext('finalizeVerifiedApprovedWompiPurchase(record,data)', safeFinalize.context), true);
assert.deepEqual(JSON.parse(safeFinalize.values.get('cart')), [
  { id: productId, qty: 1, color: 'Negro', size: 'M' },
  { id: '22222222-2222-4222-8222-222222222222', qty: 1, color: '', size: '' },
], 'only the already-paid quantity is removed; unrelated products remain');
assert.equal(safeFinalize.values.has('active-ref'), false, 'the paid reservation pointer is cleared');
assert.equal(safeFinalize.values.has('active-items'), false);
assert.equal(safeFinalize.values.has('active-time'), false);
assert.equal(safeFinalize.values.get('pending-ref'), 'JMRES-UNRELATED-RESERVATION',
  'a different pending reservation must not be cleared');
assert.equal(safeFinalize.values.get('pending-time'), 'unrelated-time');
assert.equal(safeFinalize.stored[0].status, 'approved');
assert.equal(safeFinalize.forgotten[0], reference);
assert.equal(safeFinalize.gate.hidden, true, 'the return-verification gate closes after confirmed payment');
assert.match(safeFinalize.toasts[0], /Pago aprobado y pedido confirmado/);

const productionConvertedTtlMigration = await readFile(new URL('../supabase/migrations/20261214011000_wompi_converted_reservation_original_ttl.sql', import.meta.url), 'utf8');
assert.ok(productionConvertedTtlMigration.includes("WHEN upper(coalesce(ir.status,''))='CONVERTED'"), 'Production must treat converted reservations separately from live reservation TTL');
assert.ok(productionConvertedTtlMigration.includes("v_request.expires_at-(ir.created_at+interval '10 minutes')"), 'Production must validate the original published 600-second window');
assert.ok(productionConvertedTtlMigration.includes("THEN v_request.expires_at ELSE ir.expires_at END"), 'Production return state must expose the original expiry for converted reservations');
assert.ok(productionConvertedTtlMigration.includes("ELSE ir.expires_at>ir.created_at+interval '10 minutes'+interval '1 second'"), 'Active/unconverted reservations keep the strict 600-second cap');
console.log('PASS wompi_production_return_recovery_regression: recuperación settled tras recrear contexto, referencia/request original y bloqueo de segundo cobro; GET Wompi por transaction_id, estados, ACL RPC, idempotencia; TTL 600s. Mocks locales; sin conexión Supabase/Wompi ni ejecución SQL.');
