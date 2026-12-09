import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
if (nodeMajor < 22 || (nodeMajor === 22 && nodeMinor < 6)) {
  console.log('SKIP Wompi Sandbox checkout integration: Node 22.6+ is required for built-in TypeScript stripping.');
  process.exit(0);
}
if (process.env.SIREVYA_WOMPI_SANDBOX_CHECKOUT_CHILD !== '1') {
  const child = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', fileURLToPath(import.meta.url), '--child'], {
    encoding: 'utf8',
    env: { ...process.env, SIREVYA_WOMPI_SANDBOX_CHECKOUT_CHILD: '1' },
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(child.stderr || child.stdout || `Edge child exited ${child.status}`);
  process.stdout.write(child.stdout);
  process.stderr.write(child.stderr);
  process.exit(0);
}

const supabaseUrl = 'https://supabase.invalid';
const env = {
  SUPABASE_URL: supabaseUrl,
  SUPABASE_SERVICE_ROLE_KEY: 'synthetic-sandbox-service-role-key',
  SUPABASE_PROJECT_REF: 'xfrxvpzmderenmudegqt',
  // Both values are synthetic fixtures. The Sandbox handler must use only TEST.
  WOMPI_ENVIRONMENT: 'prod',
  WOMPI_INTEGRITY_SECRET: 'synthetic-production-integrity-secret',
  WOMPI_INTEGRITY_SECRET_TEST: 'synthetic-sandbox-integrity-secret',
  WOMPI_PRIVATE_KEY_TEST: 'synthetic-sandbox-private-key',
};
const handlerSource = readFileSync(new URL('../supabase/functions/wompi-create-checkout-sandbox/index.ts', import.meta.url), 'utf8');
assert.match(handlerSource, /const WOMPI_SANDBOX_ENVIRONMENT:\s*WompiEnvironment\s*=\s*"test"/);
assert.match(handlerSource, /Deno\.env\.get\("WOMPI_INTEGRITY_SECRET_TEST"\)/);
assert.match(handlerSource, /Deno\.env\.get\("WOMPI_PRIVATE_KEY_TEST"\)/);
assert.match(handlerSource, /https:\/\/sandbox\.wompi\.co\/v1\/transactions\//);
assert.doesNotMatch(handlerSource, /https:\/\/production\.wompi\.co/);

const handlers = {};
globalThis.Deno = {
  env: { get: name => env[name] ?? null },
  serve: handler => { handlers.checkout = handler; },
};

const productId = '11111111-1111-4111-8111-111111111111';
const couponId = '22222222-2222-4222-8222-222222222222';
const couponCode = 'PRUEBA10';
const reference = `SBX-${'A'.repeat(32)}`;
const requestId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const attemptReference = `SW-${'B'.repeat(32)}`;
const transactionId = 'TX-SYNTHETIC-PENDING-1';
const quoteFixture = {
  success: true,
  currency: 'COP',
  original_subtotal: 60000,
  discount_total: 6000,
  discounted_subtotal: 54000,
  shipping: 15000,
  total: 69000,
  coupon_id: couponId,
  coupon_code: couponCode,
  coupon_discount_total: 6000,
  items: [{
    id: productId,
    qty: 1,
    color: 'Negro',
    size: 'M',
    price: 60000,
    original_subtotal: 60000,
    discount_total: 6000,
    net_subtotal: 54000,
    coupon_discount_total: 6000,
  }],
};
const checkoutStartedAt = Date.now();
const reservationExpiresAt = new Date(checkoutStartedAt + 600000).toISOString();
const reservationStartedAt = new Date(checkoutStartedAt).toISOString();
const requestRecords = new Map();
const mockCalls = [];
const stepCalls = [];
const orderCreates = [];
const attemptCreates = [];
const returnStateReads = [];
const providerLookups = [];

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}
function jsonRequest(body, options = {}) {
  return new Request('https://edge.invalid/wompi-create-checkout-sandbox', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://wompi-test-binvgxmd.manus.space', ...options.headers },
    body: JSON.stringify(body),
  });
}
function canonicalTestCart(items) {
  return JSON.stringify(items.map(item => ({
    id: String(item.id ?? item.product_id ?? '').trim().toLowerCase(),
    qty: Math.floor(Number(item.qty ?? item.quantity ?? 0)),
    color: String(item.color ?? '').trim().toLowerCase(),
    size: String(item.size ?? '').trim().toLowerCase(),
  })).sort((a, b) => a.id.localeCompare(b.id) || a.color.localeCompare(b.color) || a.size.localeCompare(b.size) || a.qty - b.qty));
}

// Every outbound request is intercepted here. Supabase is synthetic, and the
// only permitted non-Supabase request is a mocked, read-only Sandbox transaction lookup.
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  const method = String(init.method ?? 'GET').toUpperCase();
  let body = null;
  if (typeof init.body === 'string' && init.body) body = JSON.parse(init.body);
  mockCalls.push({ url: url.toString(), origin: url.origin, path: url.pathname, method, body });

  if (url.origin === 'https://sandbox.wompi.co') {
    assert.equal(method, 'GET', 'the harness allows only a mocked read-only Sandbox transaction lookup');
    assert.match(url.pathname, /^\/v1\/transactions\/[A-Za-z0-9_-]+$/);
    providerLookups.push({ url: url.toString(), authorization: init.headers?.Authorization ?? init.headers?.authorization ?? '' });
    const id = decodeURIComponent(url.pathname.split('/').at(-1));
    return jsonResponse({ data: {
      id,
      reference: attemptReference,
      amount_in_cents: 6900000,
      currency: 'COP',
      status: 'PENDING',
    } });
  }
  if (url.origin !== supabaseUrl) throw new Error(`Blocked non-mock origin: ${url.origin}`);

  if (url.pathname === '/rest/v1/rpc/get_online_payment_status') {
    return jsonResponse([{ online_payments_enabled: true }]);
  }
  if (url.pathname === '/rest/v1/rpc/get_storefront_cart_quote_with_coupon') {
    return jsonResponse(quoteFixture);
  }
  if (url.pathname === '/rest/v1/orders' && method === 'GET') return jsonResponse([]);
  if (url.pathname === '/rest/v1/rpc/list_pending_wompi_orders_for_phone' ||
      url.pathname === '/rest/v1/rpc/list_wompi_checkout_guard_orders_for_phone') {
    return jsonResponse({ success: true, orders: [] });
  }
  if (url.pathname === '/rest/v1/rpc/start_storefront_wompi_checkout_request') {
    const prior = requestRecords.get(body.p_request_id);
    if (prior && (prior.reference !== body.p_reference || prior.snapshotHash !== body.p_snapshot_hash ||
        prior.cartHash !== body.p_cart_hash || prior.phoneHash !== body.p_customer_phone_hash)) {
      return jsonResponse({ success: false, code: 'WOMPI_REQUEST_SNAPSHOT_MISMATCH' });
    }
    if (!prior) requestRecords.set(body.p_request_id, {
      reference: body.p_reference,
      snapshotHash: body.p_snapshot_hash,
      cartHash: body.p_cart_hash,
      phoneHash: body.p_customer_phone_hash,
      state: 'started',
      orderCreatedByRequest: false,
    });
    const record = requestRecords.get(body.p_request_id);
    if (prior && record.state === 'started' && !record.attemptReference && !record.publishedAt && !record.manualVerifiedAt) {
      return jsonResponse({ success: false, code: 'WOMPI_REQUEST_NOT_REPLAYABLE', request_state: 'started' });
    }
    if (record.state === 'published') return jsonResponse({ success: false, code: 'WOMPI_REQUEST_NOT_REPLAYABLE' });
    if (record.state === 'manual_recovery_required') return jsonResponse({ success: false, code: 'WOMPI_MANUAL_RECOVERY_REQUIRED' });
    return jsonResponse({ success: true, request_state: record.state, replay_ready: false,
      reference: record.reference, order_created_by_request: record.orderCreatedByRequest });
  }
  if (url.pathname === '/rest/v1/rpc/advance_storefront_wompi_checkout_request') {
    const record = requestRecords.get(body.p_request_id);
    if (!record || record.snapshotHash !== body.p_snapshot_hash) {
      return jsonResponse({ success: false, code: 'WOMPI_REQUEST_SNAPSHOT_MISMATCH' });
    }
    const args = body.p_args ?? {};
    stepCalls.push({ step: body.p_step, requestId: body.p_request_id, args });
    switch (body.p_step) {
      case 'retry_lock':
        return jsonResponse({ success: false, code: 'WOMPI_NO_RETRYABLE_ORDER' });
      case 'reserve_lock':
        record.state = 'lock_active';
        return jsonResponse({ success: true, code: 'WOMPI_LOCK_CREATED', expires_at: reservationExpiresAt });
      case 'prepare':
        record.state = 'prepared';
        return jsonResponse({ success: true, expires_at: reservationExpiresAt, quote: quoteFixture });
      case 'claim':
        record.state = 'claimed';
        return jsonResponse({ success: true });
      case 'create_order':
        orderCreates.push({ ...args });
        record.state = 'order_created';
        record.orderCreatedByRequest = true;
        return jsonResponse({ success: true, order_id: '33333333-3333-4333-8333-333333333333', reference: args.p_reference });
      case 'begin_attempt':
        attemptCreates.push({ ...args });
        record.state = 'attempt_issued';
        record.attemptReference = attemptReference;
        return jsonResponse({ success: true, order_reference: args.p_order_reference,
          attempt_reference: attemptReference, amount_in_cents: args.p_amount_in_cents,
          currency: 'COP', environment: 'test', status: 'INITIATED' });
      default:
        return jsonResponse({ success: false, code: 'WOMPI_REQUEST_STEP_INVALID' });
    }
  }
  if (url.pathname === '/rest/v1/rpc/publish_storefront_wompi_checkout_request') {
    const record = requestRecords.get(body.p_request_id);
    if (!record || record.state !== 'attempt_issued' || record.attemptReference !== body.p_attempt_reference) {
      return jsonResponse({ success: false, code: 'WOMPI_REQUEST_PUBLISH_DENIED' });
    }
    record.state = 'published';
    return jsonResponse({ success: true, state: 'published' });
  }
  if (url.pathname === '/rest/v1/rpc/read_storefront_wompi_return_state') {
    returnStateReads.push({ ...body });
    const orderItems = quoteFixture.items.map(item => ({ ...item }));
    return jsonResponse({
      success: true,
      reference,
      checkoutRequestId: requestId,
      attemptReference,
      requestAmountInCents: 6900000,
      requestState: 'published',
      requestExpiresAt: reservationExpiresAt,
      attempt: {
        amountInCents: 6900000,
        transactionId,
        orderReference: reference,
        checkoutRequestId: requestId,
        attemptReference,
        status: 'INITIATED',
        environment: 'test',
        currency: 'COP',
      },
      order: {
        reference,
        total: 69000,
        items: orderItems,
        transactionId,
        paymentStatus: 'PENDING',
      },
      lock: {
        transactionId,
        expiresAt: reservationExpiresAt,
        status: 'active',
        reconciliationRequired: false,
      },
      reservation: {
        items: orderItems,
        state: 'ACTIVE',
        startedAt: reservationStartedAt,
        expiresAt: reservationExpiresAt,
        matchesOrder: true,
      },
    });
  }
  if (url.pathname === '/rest/v1/orders' && method === 'POST') {
    throw new Error('The Sandbox checkout must not insert a Wompi order directly from PostgREST.');
  }
  throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`);
};

await import(new URL('../supabase/functions/wompi-create-checkout-sandbox/index.ts', import.meta.url).href);
assert.equal(typeof handlers.checkout, 'function', 'the test imports the actual Sandbox checkout handler');

const baseBody = {
  action: undefined,
  reference,
  checkout_request_id: requestId,
  environment: 'test',
  items: [{ id: productId, qty: 1, color: 'Negro', size: 'M' }],
  city: 'Cali',
  name: 'Comprador sintético',
  cedula: 'TEST-DOCUMENTO-001',
  cedula_type: 'CC',
  phone: '3000000000',
  email: 'buyer@example.test',
  address: 'Calle de prueba 123',
  neighborhood: 'Barrio sintético',
  coupon_code: 'prueba10',
  expected_total: 69000,
  expected_discount_total: 6000,
  expected_coupon_discount_total: 6000,
};

const environmentMismatch = await handlers.checkout(jsonRequest({ environment: 'prod' }));
assert.equal(environmentMismatch.status, 409);
assert.equal((await environmentMismatch.json()).code, 'WOMPI_ENVIRONMENT_MISMATCH');
assert.equal(mockCalls.length, 0, 'a Production environment request stops before Supabase, inventory or orders');

const quoteMismatchCallStart = mockCalls.length;
const beforeMismatchOrderCount = orderCreates.length;
const beforeMismatchAttemptCount = attemptCreates.length;
const quoteMismatch = await handlers.checkout(jsonRequest({ ...baseBody, reference: `SBX-${'C'.repeat(32)}`,
  checkout_request_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', expected_total: 69001 }));
assert.equal(quoteMismatch.status, 409);
assert.equal((await quoteMismatch.json()).code, 'WOMPI_QUOTE_CHANGED');
assert.ok(mockCalls.slice(quoteMismatchCallStart).some(call => call.path === '/rest/v1/rpc/get_storefront_cart_quote_with_coupon'),
  'the handler uses the backend-owned coupon/city quote');
assert.ok(!mockCalls.slice(quoteMismatchCallStart).some(call => call.path.endsWith('/start_storefront_wompi_checkout_request') ||
  call.path.endsWith('/advance_storefront_wompi_checkout_request')), 'a stale total stops before request fencing, locks or reservation');
assert.equal(orderCreates.length, beforeMismatchOrderCount);
assert.equal(attemptCreates.length, beforeMismatchAttemptCount);

const checkoutCallsStart = mockCalls.length;
const checkoutResponse = await handlers.checkout(jsonRequest(baseBody));
assert.equal(checkoutResponse.status, 200);
const checkout = await checkoutResponse.json();
assert.equal(checkout.environment, 'test', 'Sandbox checkout always returns the fixed TEST environment');
assert.equal(checkout.reference, reference, 'the stable order/reservation reference is retained');
assert.equal(checkout.checkoutRequestId, requestId, 'the caller-provided checkout_request_id is preserved');
assert.match(checkout.attemptReference, /^SW-[A-F0-9]{32}$/);
assert.notEqual(checkout.attemptReference, checkout.reference, 'Wompi gets a unique attempt reference distinct from the stable order reference');
assert.equal(checkout.currency, 'COP');
assert.equal(checkout.amountInCents, 6900000);
assert.equal(checkout.total, 69000);
assert.equal(checkout.shipping, 15000);
assert.equal(checkout.couponDiscountTotal, 6000);
assert.equal(Date.parse(checkout.expirationTime) - checkoutStartedAt, 600000,
  'the synthetic reservation/lock uses the established 600-second TTL');
const reserveCall = stepCalls.find(call => call.step === 'reserve_lock');
assert.equal(reserveCall.args.p_minutes, 10, 'the backend reservation RPC receives ten minutes');
const preparationCall = stepCalls.find(call => call.step === 'prepare');
assert.equal(preparationCall.args.p_city, 'Cali');
assert.equal(preparationCall.args.p_coupon_code, 'PRUEBA10');
assert.equal(preparationCall.args.p_expected_quote.total, 69000);
assert.equal(stepCalls.filter(call => call.step === 'create_order').length, 1);
assert.equal(orderCreates.length, 1);
assert.equal(orderCreates[0].p_reference, reference);
assert.equal(attemptCreates.length, 1);
assert.equal(attemptCreates[0].p_order_reference, reference);
assert.equal(attemptCreates[0].p_amount_in_cents, 6900000);
assert.equal(attemptCreates[0].p_is_new_order, true);
const testSignature = createHash('sha256')
  .update(`${checkout.attemptReference}${checkout.amountInCents}COP${checkout.expirationTime}${env.WOMPI_INTEGRITY_SECRET_TEST}`)
  .digest('hex');
const productionSignature = createHash('sha256')
  .update(`${checkout.attemptReference}${checkout.amountInCents}COP${checkout.expirationTime}${env.WOMPI_INTEGRITY_SECRET}`)
  .digest('hex');
assert.equal(checkout.signature, testSignature, 'the hosted-checkout signature uses only the synthetic TEST integrity secret');
assert.notEqual(checkout.signature, productionSignature, 'the Production integrity secret cannot sign this Sandbox checkout');
assert.equal(providerLookups.length, 0, 'creating a checkout does not contact Wompi');
assert.ok(!mockCalls.slice(checkoutCallsStart).some(call => call.path === '/rest/v1/orders' && call.method === 'POST'),
  'the order is created only through the fenced RPC, never direct table INSERT');
assert.ok(!mockCalls.slice(checkoutCallsStart).some(call => call.origin !== supabaseUrl),
  'the complete checkout creation test is fully local and makes no external calls');

// A repeated submission of a published checkout must not issue another order or attempt.
const beforeReplayOrders = orderCreates.length;
const beforeReplayAttempts = attemptCreates.length;
const beforeReplayAdvance = stepCalls.length;
const replay = await handlers.checkout(jsonRequest(baseBody));
assert.equal(replay.status, 409);
assert.equal((await replay.json()).code, 'WOMPI_REQUEST_NOT_REPLAYABLE');
assert.equal(orderCreates.length, beforeReplayOrders);
assert.equal(attemptCreates.length, beforeReplayAttempts);
assert.equal(stepCalls.length, beforeReplayAdvance, 'a second click/replay cannot reserve, create or claim again');

// Historical started rows without an attempt/publication stay in the ledger and never replay.
const historicalRecord = requestRecords.get(requestId);
historicalRecord.state = 'started';
historicalRecord.attemptReference = null;
historicalRecord.publishedAt = null;
historicalRecord.manualVerifiedAt = null;
historicalRecord.createdAt = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
const historicalOrderCount = orderCreates.length;
const historicalAttemptCount = attemptCreates.length;
const historicalAdvanceCount = stepCalls.length;
const historicalReplay = await handlers.checkout(jsonRequest(baseBody));
assert.equal(historicalReplay.status, 409);
assert.equal((await historicalReplay.json()).code, 'WOMPI_REQUEST_NOT_REPLAYABLE');
assert.equal(historicalRecord.state, 'started', 'historical Sandbox ledger row is retained');
assert.equal(historicalRecord.attemptReference, null);
assert.equal(historicalRecord.publishedAt, null);
assert.equal(orderCreates.length, historicalOrderCount);
assert.equal(attemptCreates.length, historicalAttemptCount);
assert.equal(stepCalls.length, historicalAdvanceCount, 'a historical start cannot reserve or advance another checkout');

// manual_recovery_required without a linked attempt remains protected as well.
historicalRecord.state = 'manual_recovery_required';
const manualRecoveryReplay = await handlers.checkout(jsonRequest(baseBody));
assert.equal(manualRecoveryReplay.status, 409);
assert.equal((await manualRecoveryReplay.json()).code, 'WOMPI_MANUAL_RECOVERY_REQUIRED');
assert.equal(historicalRecord.state, 'manual_recovery_required');
assert.equal(historicalRecord.attemptReference, null);
assert.equal(orderCreates.length, historicalOrderCount);
assert.equal(attemptCreates.length, historicalAttemptCount);
assert.equal(stepCalls.length, historicalAdvanceCount);

// A browser-supplied APPROVED label never approves payment. The read-only return
// query asks the server for its snapshot and verifies the transaction by ID.
const returnCheck = await handlers.checkout(jsonRequest({
  action: 'query_return_state',
  reference,
  checkout_request_id: requestId,
  attempt_reference: attemptReference,
  transaction_id: transactionId,
  phone: '3000000000',
  payment_status: 'APPROVED',
}));
assert.equal(returnCheck.status, 200);
const returnState = await returnCheck.json();
assert.equal(returnState.state, 'PENDING', 'server-verified provider PENDING overrides any browser-supplied APPROVED label');
assert.equal(returnState.providerStatus, 'PENDING');
assert.equal(returnState.safeToRetry, false);
assert.equal(returnState.safeToRenew, false);
assert.equal(returnState.orderStatus, 'PENDING');
assert.equal(returnState.verifiedTransactionId, transactionId);
assert.equal(returnStateReads.length, 1);
assert.equal(providerLookups.length, 1);
assert.equal(providerLookups[0].url, `https://sandbox.wompi.co/v1/transactions/${transactionId}`);
assert.equal(providerLookups[0].authorization, `Bearer ${env.WOMPI_PRIVATE_KEY_TEST}`);
assert.ok(!mockCalls.some(call => call.path === '/functions/v1/wompi-webhook-sandbox'),
  'query_return_state is read-only and does not reconcile/approve through the webhook');
assert.equal(stepCalls.length, beforeReplayAdvance, 'a browser return query cannot reserve, renew, create or publish a payment');
assert.equal(orderCreates.length, 1);
assert.equal(attemptCreates.length, 1);

console.log('PASS wompi_sandbox_checkout_quote_integration_regression: actual Sandbox handler; TEST-only environment/signature; backend quote and 600s lock; stable request/order and unique attempt; replay fenced; browser APPROVED ignored in favor of server-verified PENDING; all external requests mocked.');
