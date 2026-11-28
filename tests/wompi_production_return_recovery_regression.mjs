import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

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
let reservationState = 'ACTIVE';
let reservationStartedAt = Date.now() - 1000;
let reservationExpiresAt = reservationStartedAt + 600000;
let requestExpiresAt = reservationExpiresAt;
let lockExpiresAt = reservationExpiresAt;
let safeToRetryPersisted = false;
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
    safeToRetry: safeToRetryPersisted,
    order: { reference, total: 2000, items: [{ id: productId, qty: 1, color: '', size: '' }],
      paymentStatus: orderStatus, transactionId: id, wompiReconciliationRequired: reconciliationRequired, couponReconciliationRequired: false },
    attempt: { attemptReference, orderReference: reference, checkoutRequestId: requestId,
      status: attemptStatus, transactionId: id, amountInCents: 200000, currency: 'COP', environment: 'prod' },
    lock: { status: 'ACTIVE', expiresAt: iso(lockExpiresAt), transactionId: id, reconciliationRequired },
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
    if (!idempotentApplications.has(key)) { idempotentApplications.add(key); mutatingEffects++; }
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
setStatuses('APPROVED', { late: true });
safeToRetryPersisted = true;
result = await call('query_return_state'); assert.equal(result.body.state, 'APPROVED_LATE');
assert.equal(result.body.safeToRetry, false);
for (const state of ['DECLINED', 'ERROR', 'VOIDED']) {
  setStatuses(state);
  result = await call('query_return_state');
  assert.equal(result.body.state, state);
  assert.equal(result.body.safeToRetry, true, `${state} may only expose a retry after ledger and original reservation checks`);
}
// A reconciliation flag must veto even a stale/incorrect RPC retry=true result.
setStatuses('DECLINED');
safeToRetryPersisted = true;
reconciliationRequired = true;
result = await call('query_return_state');
assert.equal(result.body.state, 'AMBIGUOUS');
assert.equal(result.body.safeToRetry, false);
// Expired reservation cannot become retryable even with a terminal provider result.
setStatuses('DECLINED');
reservationState = 'EXPIRED'; reservationExpiresAt = Date.now() - 1000; requestExpiresAt = reservationExpiresAt; lockExpiresAt = reservationExpiresAt;
result = await call('query_return_state'); assert.equal(result.body.state, 'DECLINED'); assert.equal(result.body.safeToRetry, false);

// A verified return is dispatched to the authenticated webhook, then reread; a repeated dispatch has one idempotent effect.
setStatuses('APPROVED');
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
assert.equal(reconciliationDispatches.length, 2, 'Edge repeats only the same idempotent reconciliation identity');
assert.equal(mutatingEffects, 1, 'the local idempotency model applies the simulated side effect once');

// Production frontend contract: production endpoint only, no persistent phone, bound URL cleanup, original TTL, fail-closed entry points.
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const migration = await readFile(new URL('../supabase/migrations/20261128204500_wompi_production_return_state_read_rpc.sql', import.meta.url), 'utf8');
const webhook = await readFile(new URL('../supabase/functions/wompi-webhook/index.ts', import.meta.url), 'utf8');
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
assert.match(html, /const hasReturnSignal=explicitBinding\|\|!!\(transactionId&&recentRedirectMarker\)/);
assert.match(html, /if\(!record\)return false/);
assert.match(html, /expiresAt-startedAt>WOMPI_RESERVATION_TTL\+1000/);
assert.match(html, /saveReservationRecord\(record\.reference,data\.reservationItems,startedAt\)/);
assert.match(html, /function detailBuyNow\(event\)[\s\S]*?wompiRecoveryBlocksPayment\(\)/);
assert.match(html, /function sendCart\(\)[\s\S]*?wompiRecoveryBlocksPayment\(\)/);
assert.match(html, /async function confirmCheckout\(\)[\s\S]*?wompiRecoveryBlocksPayment\(\)/);
assert.match(html, /selectedPayment\(\)==='Contra entrega'/);
assert.doesNotMatch(html, /localStorage\.setItem\([^\n]*(?:customerPhone|wompiRecoveryPhone)/i);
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
assert.match(migration, /expires_at>ir\.created_at\+interval '10 minutes'\+interval '1 second'/);
assert.doesNotMatch(migration, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\s+(?:INTO\s+)?public\./i);
assert.doesNotMatch(migration, /\bFOR\s+UPDATE\b/i);
const pageshow = html.slice(html.indexOf("window.addEventListener('pageshow'"), html.indexOf("async function payWithWompi", html.indexOf("window.addEventListener('pageshow'")));
assert.doesNotMatch(pageshow, /checkoutModal[^\n]*classList\.add\(['"]open/);

console.log('PASS wompi_production_return_recovery_regression: Production GET por transaction_id, estados del webhook/checkout/RPC, owner SECURITY DEFINER y helper ACL estáticos, bloqueo de reintentos por intento pendiente/APPROVED_LATE/conciliación/reserva expirada, reserva de 600s e idempotencia simulada. Mocks locales; sin conexión Supabase/Wompi ni ejecución SQL.');
