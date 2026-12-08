import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
if (nodeMajor < 22 || (nodeMajor === 22 && nodeMinor < 6)) {
  console.log('SKIP Sandbox Wompi webhook runtime regression: Node 22.6+ is required for built-in TypeScript stripping.');
  process.exit(0);
}
if (process.env.SIREVYA_SANDBOX_WEBHOOK_RUNTIME_CHILD !== '1') {
  const child = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', fileURLToPath(import.meta.url), '--child'], {
    encoding: 'utf8', env: { ...process.env, SIREVYA_SANDBOX_WEBHOOK_RUNTIME_CHILD: '1' },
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
  WOMPI_EVENT_SECRET_TEST: 'synthetic-sandbox-event-secret',
  WOMPI_PRIVATE_KEY_TEST: 'synthetic-sandbox-private-key',
};
const handlers = {};
let scenario;
const jsonResponse = (payload, status = 200) => new Response(JSON.stringify(payload), {
  status, headers: { 'content-type': 'application/json' },
});

function createScenario({ status, initialOrderStatus = 'PENDING', isCurrent = true, lateApproval = false,
  failProcessedAckCount = 0, captureFails = false, omitInboxRow = false } = {}) {
  const transactionId = `TX-${status}-${Math.random().toString(36).slice(2, 10)}`;
  const attemptReference = `SW-${'A'.repeat(32)}`;
  const reference = 'JMRES-SYNTHETIC-WEBHOOK-ORDER-001';
  const amount = 1234500;
  const checkoutRequestId = '00000000-0000-4000-8000-000000000001';
  const couponId = '00000000-0000-4000-8000-000000000099';
  return {
    status,
    transitionStatus: lateApproval ? 'APPROVED_LATE' : status,
    isCurrent,
    lateApproval,
    transactionId,
    attemptReference,
    reference,
    amount,
    checkoutRequestId,
    failProcessedAckCount,
    captureFails,
    omitInboxRow,
    inbox: new Map(),
    orderReads: 0,
    sideEffects: {
      inventoryFinalize: 0,
      inventoryRelease: 0,
      couponConfirm: 0,
      couponRelease: 0,
      reconciliationWrite: 0,
    },
    order: {
      reference,
      total: 12345,
      items: [{ id: '00000000-0000-4000-8000-000000000001', qty: 1 }],
      payment_method: 'wompi',
      payment_status: initialOrderStatus,
      transaction_id: null,
      phone: '3000000000',
      coupon_id: couponId,
      coupon_code: 'SAVE10',
      coupon_discount_total: 500,
      coupon_reconciliation_required: false,
      wompi_reconciliation_required: false,
    },
    attemptRow: {
      attempt_reference: attemptReference,
      wompi_reference: attemptReference,
      is_legacy: false,
      order_reference: reference,
      checkout_request_id: checkoutRequestId,
      amount_in_cents: amount,
      currency: 'COP',
      environment: 'test',
      transaction_id: null,
    },
  };
}

globalThis.Deno = {
  env: { get: name => env[name] ?? null },
  serve: handler => { handlers.webhook = handler; },
};

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  const method = init.method || 'GET';
  const body = typeof init.body === 'string' && init.body ? JSON.parse(init.body) : null;

  if (url.origin === 'https://sandbox.wompi.co') {
    assert.equal(method, 'GET');
    assert.equal(new Headers(init.headers).get('Authorization'), `Bearer ${env.WOMPI_PRIVATE_KEY_TEST}`);
    assert.equal(url.pathname, `/v1/transactions/${encodeURIComponent(scenario.transactionId)}`);
    return jsonResponse({ data: {
      id: scenario.transactionId,
      reference: scenario.attemptReference,
      amount_in_cents: scenario.amount,
      currency: 'COP',
      status: scenario.status,
    } });
  }
  assert.equal(url.origin, supabaseUrl, `Unexpected non-mock origin ${url.origin}`);

  if (url.pathname === '/rest/v1/storefront_wompi_webhook_inbox' && method === 'POST') {
    if (scenario.captureFails) return jsonResponse({ error: 'synthetic inbox insert failure' }, 503);
    if (!scenario.omitInboxRow && !scenario.inbox.has(body.event_key)) {
      scenario.inbox.set(body.event_key, structuredClone(body));
    }
    return new Response(null, { status: 201 });
  }
  if (url.pathname === '/rest/v1/storefront_wompi_webhook_inbox' && method === 'PATCH') {
    const eventKey = (url.searchParams.get('event_key') || '').replace(/^eq\./, '');
    const row = scenario.inbox.get(eventKey);
    const filter = url.searchParams.get('processing_state');
    const filteredOut = !row || (filter === 'neq.processed' && row.processing_state === 'processed');
    if (body?.processing_state === 'processed' && scenario.failProcessedAckCount > 0) {
      scenario.failProcessedAckCount -= 1;
      return jsonResponse([]);
    }
    if (filteredOut) return jsonResponse([]);
    Object.assign(row, body);
    return jsonResponse([structuredClone(row)]);
  }
  if (url.pathname === '/rest/v1/storefront_wompi_webhook_inbox' && method === 'GET') {
    const eventKey = (url.searchParams.get('event_key') || '').replace(/^eq\./, '');
    const row = scenario.inbox.get(eventKey);
    return jsonResponse(row ? [structuredClone(row)] : []);
  }
  if (url.pathname === '/rest/v1/storefront_wompi_payment_attempts' && method === 'GET') {
    return jsonResponse([structuredClone(scenario.attemptRow)]);
  }
  if (url.pathname === '/rest/v1/rpc/transition_storefront_wompi_payment_attempt' && method === 'POST') {
    return jsonResponse({
      success: true,
      order_reference: scenario.reference,
      attempt_reference: scenario.attemptReference,
      transaction_id: scenario.transactionId,
      status: scenario.transitionStatus,
      is_current: scenario.isCurrent,
      late_approval: scenario.lateApproval,
      reconciliation_required: scenario.lateApproval,
    });
  }
  if (url.pathname === '/rest/v1/rpc/link_storefront_wompi_transaction' && method === 'POST') {
    if (scenario.order.transaction_id && scenario.order.transaction_id !== body.p_transaction_id) {
      return jsonResponse({ success: false, linked: false, code: 'WOMPI_TRANSACTION_LINK_CONFLICT' }, 409);
    }
    scenario.order.transaction_id = body.p_transaction_id;
    return jsonResponse({ success: true, linked: true, reference: body.p_reference, transaction_id: body.p_transaction_id });
  }
  if (url.pathname === '/rest/v1/rpc/set_storefront_wompi_checkout_state' && method === 'POST') {
    return jsonResponse({ success: true, late_approval_conflict: false });
  }
  if (url.pathname === '/rest/v1/rpc/list_pending_wompi_orders_for_phone' && method === 'POST') {
    return jsonResponse({ success: true, orders: [] });
  }
  if (url.pathname === '/rest/v1/orders' && method === 'GET') {
    scenario.orderReads += 1;
    return jsonResponse([structuredClone(scenario.order)]);
  }
  if (url.pathname === '/rest/v1/orders' && method === 'PATCH') {
    if (body?.payment_status) scenario.order.payment_status = body.payment_status;
    if (body?.transaction_id) scenario.order.transaction_id = body.transaction_id;
    if (Object.hasOwn(body || {}, 'coupon_reconciliation_required')) {
      scenario.order.coupon_reconciliation_required = body.coupon_reconciliation_required;
    }
    return jsonResponse([structuredClone(scenario.order)]);
  }
  if (url.pathname === '/rest/v1/rpc/confirm_inventory_reservation' && method === 'POST') {
    scenario.sideEffects.inventoryFinalize += 1;
    return jsonResponse({ success: true, items_finalized: 1 });
  }
  if (url.pathname === '/rest/v1/rpc/release_inventory_reservation' && method === 'POST') {
    scenario.sideEffects.inventoryRelease += 1;
    return jsonResponse({ success: true });
  }
  if (url.pathname === '/rest/v1/rpc/confirm_storefront_coupon_redemption' && method === 'POST') {
    scenario.sideEffects.couponConfirm += 1;
    return jsonResponse({ success: true });
  }
  if (url.pathname === '/rest/v1/rpc/release_storefront_wompi_coupon_redemption_for_attempt' && method === 'POST') {
    scenario.sideEffects.couponRelease += 1;
    return jsonResponse({ success: true });
  }
  if (url.pathname === '/rest/v1/rpc/mark_storefront_wompi_reconciliation' && method === 'POST') {
    return jsonResponse({ success: true, order_flag_updated: true });
  }
  if (url.pathname === '/rest/v1/rpc/record_storefront_wompi_inventory_reconciliation' && method === 'POST') {
    scenario.sideEffects.reconciliationWrite += 1;
    return jsonResponse({ success: true, reconciliation_status: body.p_reconciliation_status });
  }
  if (url.pathname === '/rest/v1/sirevya_wompi_inventory_reconciliation' && method === 'POST') {
    scenario.sideEffects.reconciliationWrite += 1;
    return jsonResponse({ success: true, reconciliation_status: body.p_reconciliation_status });
  }
  if (url.pathname === '/rest/v1/sirevya_wompi_inventory_reconciliation' && method === 'PATCH') {
    return new Response(null, { status: 204 });
  }
  throw new Error(`Unexpected synthetic request: ${method} ${url.pathname}`);
};

await import(new URL('../supabase/functions/wompi-webhook-sandbox/index.ts', import.meta.url).href);
assert.equal(typeof handlers.webhook, 'function', 'Deno.serve must expose the Sandbox webhook handler');

function signedRequest() {
  const timestamp = 1731264000;
  const transaction = {
    id: scenario.transactionId,
    status: scenario.status,
    amount_in_cents: scenario.amount,
    currency: 'COP',
    reference: scenario.attemptReference,
  };
  const properties = ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'];
  const checksum = createHash('sha256')
    .update(`${transaction.id}${transaction.status}${transaction.amount_in_cents}${timestamp}${env.WOMPI_EVENT_SECRET_TEST}`)
    .digest('hex');
  return new Request('https://edge.invalid/wompi-webhook-sandbox', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-event-checksum': checksum },
    body: JSON.stringify({
      environment: 'test',
      event: 'transaction.updated',
      timestamp,
      signature: { properties, checksum },
      data: { transaction },
    }),
  });
}

async function callWebhook() {
  return handlers.webhook(signedRequest());
}

// An approved charge is finalized once. If the processed PATCH affects zero rows,
// the first call requests retry; redelivery takes the idempotent branch and closes it.
scenario = createScenario({ status: 'APPROVED', failProcessedAckCount: 1 });
let response = await callWebhook();
assert.equal(response.status, 502, 'approval is not acknowledged when the inbox processed update affects zero rows');
assert.equal(scenario.order.payment_status, 'APPROVED', 'the verified approval may finish before the inbox close fails');
assert.equal(scenario.sideEffects.inventoryFinalize, 1);
assert.equal(scenario.sideEffects.couponConfirm, 1);
assert.equal([...scenario.inbox.values()][0].processing_state, 'provider_verified');
response = await callWebhook();
assert.equal(response.status, 200, 'the duplicate approved delivery closes the inbox durably');
assert.equal((await response.json()).idempotent, true);
assert.equal([...scenario.inbox.values()][0].processing_state, 'processed');
response = await callWebhook();
assert.equal(response.status, 200, 'a closed approval can be delivered again');
assert.equal(scenario.sideEffects.inventoryFinalize, 1, 'approved duplicates never finalize inventory twice');
assert.equal(scenario.sideEffects.couponConfirm, 1, 'approved duplicates never confirm the coupon twice');

// Failed first closes for all verified non-approved terminal statuses are retried.
for (const status of ['DECLINED', 'VOIDED', 'ERROR']) {
  scenario = createScenario({ status, failProcessedAckCount: 1 });
  response = await callWebhook();
  assert.equal(response.status, 502, `${status} is not acknowledged while its inbox close is unconfirmed`);
  assert.equal(scenario.order.payment_status, status);
  assert.equal(scenario.sideEffects.inventoryRelease, 1, `${status} performs the initial release once`);
  assert.equal(scenario.sideEffects.couponRelease, 1, `${status} releases the coupon once`);
  response = await callWebhook();
  assert.equal(response.status, 200, `${status} redelivery closes the inbox through the stored-terminal branch`);
  response = await callWebhook();
  assert.equal(response.status, 200, `${status} remains idempotent after durable close`);
  assert.equal([...scenario.inbox.values()][0].processing_state, 'processed');
  assert.equal(scenario.sideEffects.inventoryRelease, 1, `${status} redelivery never releases inventory twice`);
  assert.equal(scenario.sideEffects.couponRelease, 1, `${status} redelivery never releases the coupon twice`);
  assert.equal(scenario.sideEffects.inventoryFinalize, 0);
  assert.equal(scenario.sideEffects.couponConfirm, 0);
}

// APPROVED_LATE records reconciliation but must request redelivery if the inbox
// cannot confirm the close; it never consumes inventory or coupon state.
scenario = createScenario({ status: 'APPROVED', lateApproval: true, failProcessedAckCount: 1 });
response = await callWebhook();
assert.equal(response.status, 502, 'APPROVED_LATE is not acknowledged when the durable close failed');
assert.equal(scenario.order.payment_status, 'PENDING', 'late approval leaves the order untouched');
assert.equal(scenario.sideEffects.inventoryFinalize, 0);
assert.equal(scenario.sideEffects.inventoryRelease, 0);
assert.equal(scenario.sideEffects.couponConfirm, 0);
assert.equal(scenario.sideEffects.couponRelease, 0);
response = await callWebhook();
assert.equal(response.status, 200, 'APPROVED_LATE redelivery succeeds after the inbox state is confirmed');
assert.equal([...scenario.inbox.values()][0].processing_state, 'processed');
assert.equal(scenario.sideEffects.inventoryFinalize, 0);
assert.equal(scenario.sideEffects.inventoryRelease, 0);
assert.equal(scenario.sideEffects.couponConfirm, 0);
assert.equal(scenario.sideEffects.couponRelease, 0);

// An approval for a non-current (older) attempt also requires a durable close.
scenario = createScenario({ status: 'APPROVED', isCurrent: false, failProcessedAckCount: 1 });
response = await callWebhook();
assert.equal(response.status, 502, 'an old attempt is not acknowledged when inbox closure fails');
response = await callWebhook();
assert.equal(response.status, 200, 'an old-attempt redelivery is acknowledged only after its durable close');
assert.equal([...scenario.inbox.values()][0].processing_state, 'processed');
assert.equal(scenario.orderReads, 0, 'a non-current attempt does not reach order mutation');
assert.equal(scenario.sideEffects.inventoryFinalize, 0);
assert.equal(scenario.sideEffects.inventoryRelease, 0);
assert.equal(scenario.sideEffects.couponConfirm, 0);
assert.equal(scenario.sideEffects.couponRelease, 0);

// A successful insert response alone is insufficient: if no durable row exists,
// the provider-verified update returns zero rows and the handler fails closed.
scenario = createScenario({ status: 'APPROVED', omitInboxRow: true });
response = await callWebhook();
assert.equal(response.status, 503, 'a missing durable inbox row cannot be acknowledged');
assert.equal(scenario.orderReads, 0, 'no order processing follows a zero-row inbox update');
assert.equal(scenario.sideEffects.inventoryFinalize, 0);
assert.equal(scenario.sideEffects.inventoryRelease, 0);
assert.equal(scenario.sideEffects.couponConfirm, 0);
assert.equal(scenario.sideEffects.couponRelease, 0);

// A rejected durable capture must stop before the authenticated provider lookup.
scenario = createScenario({ status: 'APPROVED', captureFails: true });
response = await callWebhook();
assert.equal(response.status, 503, 'a failed durable capture requests redelivery');
assert.equal(scenario.orderReads, 0);
assert.equal(scenario.sideEffects.inventoryFinalize, 0);
assert.equal(scenario.sideEffects.inventoryRelease, 0);
assert.equal(scenario.sideEffects.couponConfirm, 0);
assert.equal(scenario.sideEffects.couponRelease, 0);

console.log('PASS wompi_sandbox_webhook_runtime_regression: signed runtime requests, durable ACK failure/retry, duplicate approvals, DECLINED/VOIDED/ERROR, APPROVED_LATE, old attempts, zero-row updates and no duplicate inventory/coupon effects; all external calls mocked locally.');
