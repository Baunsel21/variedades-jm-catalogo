import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const wompiCreate = await readFile(new URL('../supabase/functions/wompi-create-checkout/index.ts', import.meta.url), 'utf8');
const wompiWebhook = await readFile(new URL('../supabase/functions/wompi-webhook/index.ts', import.meta.url), 'utf8');

assert.doesNotMatch(index, /\.rpc\(\s*['"](?:attach|release)_inventory_reservation['"]/,
  'the public storefront must not call privileged inventory reservation RPCs');
assert.doesNotMatch(index, /function\s+(?:attach|release)InventoryReservation\s*\(/,
  'the storefront must not retain a helper that can invoke the privileged RPCs');
assert.match(index, /WOMPI_REUSE_EXISTING_ORDER/,
  'the browser must retry once with the existing stable order reference when the server finds a terminal retryable order');
assert.match(index, /\['WOMPI_ACTIVE_RESERVATION','WOMPI_REUSE_EXISTING_ORDER'\]\.includes\(data\?\.code\)\?String\(data\.existingReference\|\|''\)/,
  'the browser must use the server-returned order reference rather than creating another order');
assert.match(index, /'reference':data\.attemptReference/,
  'the Wompi form must use the unique attempt reference');
assert.match(index, /savePendingWompiReference\(data\.reference\)/,
  'the browser must continue saving the stable order/reservation reference');

const mismatchStart = index.indexOf('if(data.reference!==paymentReference){');
assert.notEqual(mismatchStart, -1, 'the Wompi reference contract must be checked');
const mismatchEnd = index.indexOf('\n  }', mismatchStart);
assert.ok(mismatchEnd > mismatchStart, 'the mismatch guard must have a finite block');
const mismatchBlock = index.slice(mismatchStart, mismatchEnd);
assert.match(mismatchBlock, /throw new Error\(/,
  'a changed reference must fail closed before constructing the Wompi form');
assert.doesNotMatch(mismatchBlock, /attach_inventory_reservation|attachInventoryReservation/,
  'the browser must never rebind a reservation');

const extractFunction = (source, name, asyncFunction = true) => {
  const marker = `${asyncFunction ? 'async ' : ''}function ${name}(`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `missing ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  let quote = null;
  let escaped = false;
  for (let index = open; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === quote) quote = null;
      continue;
    }
    if (character === "'" || character === '"' || character === '`') quote = character;
    else if (character === '{') depth += 1;
    else if (character === '}' && --depth === 0) return source.slice(start, index + 1);
  }
  assert.fail(`${name} has no closing brace`);
};

const payWithWompiSource = extractFunction(index, 'payWithWompi');
const recoveryGateSource = extractFunction(index, 'wompiRecoveryBlocksPayment', false);
const wompiSnapshotHelpers = [
  extractFunction(index, 'wompiCheckoutCartFingerprint', false),
  extractFunction(index, 'checkoutSnapshotMatchesCurrent', false),
  extractFunction(index, 'hasActiveWompiSnapshotChanges', false),
  extractFunction(index, 'normalizeCheckoutQuote', false),
  extractFunction(index, 'quoteHasValidTotals', false),
  extractFunction(index, 'cloneCheckoutSnapshotValue', false),
];
const paymentItems = [{ id: '00000000-0000-4000-8000-000000000001', qty: 1, color: '', size: '' }];
async function runWompiAttempt(returnedReference, recoveryStatus = 'IDLE') {
  let edgeCalls = 0;
  let quoteCalls = 0;
  let formCreates = 0;
  let formSubmits = 0;
  let rpcMutationCalls = 0;
  let resetCalls = 0;
  let savedPendingReference = '';
  const formFields = [];
  const messages = [];
  const button = { disabled: false, textContent: '' };
  const formState = {
    name: 'synthetic buyer', cedulaType: '', cedula: '', phone: '0000000000',
    email: 'fixture@example.invalid', city: 'cali', address: 'synthetic address',
    neighborhood: 'synthetic neighborhood', coupon: '', payment: 'PSE',
  };
  const response = {
    ok: true,
    status: 200,
    async json() {
      return { environment: 'test', reference: returnedReference, signature: 'synthetic-signature', amountInCents: 1000000,
        attemptReference: 'SW-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
        expirationTime: '2030-01-01T00:00:00.000Z' };
    },
  };
  const context = vm.createContext({
    checkoutShipping: 0,
    onlinePaymentsEnabled: true,
    SUPABASE_KEY: 'public-test-key',
    WOMPI_PUBLIC_KEY: 'pub_test_only',
    WOMPI_PUBLIC_ENVIRONMENT: 'test',
    WOMPI_SIGNATURE_ENDPOINT: 'https://edge.invalid/wompi-create-checkout',
    location: { protocol: 'https:', hostname: 'sirevya.com.co' },
    wompiRecoveryState: { status: recoveryStatus, reconciliationApplied: false, safeToRetry: false, safeToRenew: false },
    activeWompiCheckoutSnapshot: null,
    activeWompiCheckoutChangedFields: new Set(),
    activeWompiCheckoutRequestInvalidated: false,
    currentWompiCheckoutFormState: () => formState,
    setCheckoutServerQuote() {},
    updateShipping() {},
    updateCheckoutSummary() {},
    setCheckoutCouponQuote() {},
    setCheckoutCouponStatus() {},
    money: value => String(Math.round(Number(value) || 0)),
    getWompiOrderSnapshotFingerprint: () => 'synthetic-order-fingerprint',
    window: {
      __sirevyaWompiInProgress: false,
      location: { pathname: '/', origin: 'https://sirevya.com.co' },
    },
    URL,
    getCheckoutItems: () => paymentItems,
    normalizeCheckoutCouponCode: value => String(value || '').trim().toUpperCase(),
    async requestCheckoutQuote() {
      quoteCalls += 1;
      return { success: true, total: 10000, discount_total: 0, shipping: 0,
        original_subtotal: 10000, discounted_subtotal: 10000, coupon_discount_total: 0 };
    },
    calculateStorefrontComboPricing: () => ({ subtotal: 10000, discountTotal: 0 }),
    getActiveReservationReference: () => '',
    getPendingWompiReference: () => '',
    getActiveReservationItems: () => [],
    getRegion: () => 'Valle del Cauca',
    reservationItemsMatch: () => false,
    findReservationRecordForItems: () => null,
    generateReservationReference: () => 'JMRES-SYNTHETIC-REFERENCE',
    saveReservationDraft() {},
    saveActiveReservationReference() {},
    saveActiveReservationItems() {},
    savePendingWompiReference(value) { savedPendingReference = String(value || ''); },
    setCurrentReservationRecord() {},
    refreshOnlinePaymentSetting: async () => {},
    syncPaymentOptions() {},
    $: id => id === 'checkoutConfirmBtn' ? button : null,
    sb: {
      auth: { async getSession() { return { data: { session: null } }; } },
      async rpc(name) {
        if (name === 'get_storefront_cart_quote') {
          quoteCalls += 1;
          return {
            error: null,
            data: { success: true, total: 10000, discount_total: 0, shipping: 0 },
          };
        }
        rpcMutationCalls += 1;
        assert.fail(`Unexpected client RPC ${name}`);
      },
    },
    fetch: async () => { edgeCalls += 1; return response; },
    checkoutFetchWithTimeout: async () => { edgeCalls += 1; return response; },
    document: {
      createElement(tag) {
        if (tag === 'form') {
          formCreates += 1;
          return {
            style: {},
            appendChild(input) { formFields.push({ name: input.name, value: input.value }); },
            submit() { formSubmits += 1; },
          };
        }
        return { name: '', value: '', type: '' };
      },
      body: { appendChild() {} },
    },
    closeCheckout() {},
    showToast(message) { messages.push(String(message)); },
    resetWompiButton() { resetCalls += 1; button.disabled = false; },
    console: { error() {}, warn() {} },
  });

  for (const helperSource of wompiSnapshotHelpers) vm.runInContext(helperSource, context);
  const payload = {
    name: 'Synthetic buyer', cedula_type: 'CC', cedula: '',
    city: 'Cali', phone: '0000000000', address: 'Synthetic address',
    neighborhood: 'Synthetic neighborhood', email: 'fixture@example.invalid',
    coupon_code: '', shipping: 0, payment: 'PSE',
    expected_total: 10000, expected_discount_total: 0, expected_coupon_discount_total: 0,
  };
  const quote = {
    success: true, original_subtotal: 10000, discounted_subtotal: 10000,
    discount_total: 0, coupon_discount_total: 0, shipping: 0, total: 10000,
  };
  const snapshot = {
    version: 1, payload, quote, items: paymentItems, couponCode: '',
    inputFingerprint: 'synthetic-input-fingerprint', formState,
    cartFingerprint: context.wompiCheckoutCartFingerprint(paymentItems),
    reservationState: { matchingRecord: { reference: 'JMRES-SYNTHETIC-REFERENCE' } },
  };
  vm.runInContext(recoveryGateSource, context);
  vm.runInContext(payWithWompiSource, context);
  await context.payWithWompi(snapshot);
  return { edgeCalls, quoteCalls, formCreates, formSubmits, rpcMutationCalls, resetCalls, savedPendingReference, formFields, messages, context };
}

const matchingReference = await runWompiAttempt('JMRES-SYNTHETIC-REFERENCE');
assert.equal(matchingReference.quoteCalls, 0, 'the confirmed immutable quote snapshot is reused; the browser does not recalculate or mutate inventory before the Edge validation');
assert.equal(matchingReference.edgeCalls, 1);
assert.equal(matchingReference.formCreates, 1, 'the normal matching-reference checkout still constructs its form');
assert.equal(matchingReference.formSubmits, 1, `the normal matching-reference checkout still submits to Wompi; messages=${matchingReference.messages.join(' | ')}`);
assert.deepEqual(matchingReference.formFields.find(field => field.name === 'expiration-time'),
  { name: 'expiration-time', value: '2030-01-01T00:00:00.000Z' },
  'the exact server-signed expiration must be sent to Wompi');
assert.deepEqual(matchingReference.formFields.find(field => field.name === 'reference'),
  { name: 'reference', value: 'SW-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
  'Wompi receives the unique attempt reference, not the stable order/reservation reference');
assert.equal(matchingReference.savedPendingReference, 'JMRES-SYNTHETIC-REFERENCE',
  'the storefront persists only the stable order/reservation reference');
assert.equal(matchingReference.rpcMutationCalls, 0, 'the browser performs no inventory mutation RPC');
assert.equal(matchingReference.context.window.__sirevyaWompiInProgress, false);

const blockedPayment = await runWompiAttempt('JMRES-SYNTHETIC-REFERENCE', 'AMBIGUOUS');
assert.equal(blockedPayment.quoteCalls, 0, 'an ambiguous previous attempt blocks checkout before obtaining a new quote');
assert.equal(blockedPayment.edgeCalls, 0, 'an ambiguous previous attempt never creates another checkout attempt');
assert.equal(blockedPayment.formCreates, 0, 'an ambiguous previous attempt never opens a second Wompi form');
assert.equal(blockedPayment.formSubmits, 0, 'an ambiguous previous attempt is never submitted to Wompi');
assert.equal(blockedPayment.rpcMutationCalls, 0, 'the recovery gate does not mutate inventory from the browser');
assert.ok(blockedPayment.messages.some(message => /intento anterior/.test(message)), 'the buyer is told that the earlier attempt must be verified');
assert.equal(blockedPayment.context.window.__sirevyaWompiInProgress, false);

const mismatchedReference = await runWompiAttempt('JMRES-UNEXPECTED-REFERENCE');
assert.equal(mismatchedReference.quoteCalls, 0);
assert.equal(mismatchedReference.edgeCalls, 1);
assert.equal(mismatchedReference.formCreates, 0, 'a mismatched reservation reference never opens checkout');
assert.equal(mismatchedReference.formSubmits, 0, 'a mismatched reservation reference is never submitted to Wompi');
assert.equal(mismatchedReference.rpcMutationCalls, 0, 'mismatch handling never calls privileged inventory RPCs');
assert.equal(mismatchedReference.resetCalls, 1);
assert.equal(mismatchedReference.context.window.__sirevyaWompiInProgress, false);
assert.ok(mismatchedReference.messages.some(message => /referencia distinta/.test(message)));

const wompiStart = index.indexOf('async function payWithWompi(');
const catchStart = index.indexOf('}catch(err){', wompiStart);
const finallyStart = index.indexOf('}finally{', catchStart);
assert.ok(wompiStart >= 0 && catchStart > wompiStart && finallyStart > catchStart,
  'the Wompi error/finally path must remain present');
const wompiCatch = index.slice(catchStart, finallyStart);
assert.doesNotMatch(wompiCatch, /release_inventory_reservation|releaseInventoryReservation/,
  'browser error handling must not release a hold whose order may have committed');
assert.match(wompiCatch, /TTL de 10 minutos/,
  'ambiguous holds must be documented as server-owned and allowed to expire');

assert.ok(index.includes('function sanitizeCODOrderDraft()'),
  'the local COD draft must be reduced to its opaque reference');
assert.ok(index.includes('JSON.stringify({reference})'),
  'the browser may persist only the opaque COD reference, not buyer fields');
assert.doesNotMatch(index, /getCODOrderFingerprint|customer:\[payload\.name/,
  'the browser must not persist a fingerprint derived from customer PII');
assert.doesNotMatch(index, /release_inventory_reservation|releaseInventoryReservation/,
  'the browser must not release the server-owned COD inventory reference');
const pageshowStart = index.indexOf("window.addEventListener('pageshow',event=>{");
const pageshowEnd = index.indexOf('\n});', pageshowStart);
assert.ok(pageshowStart >= 0 && pageshowEnd > pageshowStart, 'the storefront pageshow recovery handler must exist');
const pageshowBlock = index.slice(pageshowStart, pageshowEnd);
assert.ok(pageshowBlock.indexOf('restoreCheckoutFromReservation();') >= 0 &&
  pageshowBlock.indexOf('window.__sirevyaWompiInProgress=false;') > pageshowBlock.indexOf('restoreCheckoutFromReservation();') &&
  pageshowBlock.indexOf('resetWompiButton();') > pageshowBlock.indexOf('restoreCheckoutFromReservation();'),
  'the checkout button and in-progress flag must reset whenever the storefront is shown again');

const safeServerRelease = (source, label) => {
  const call = source.indexOf('/rpc/release_inventory_reservation');
  assert.notEqual(call, -1, `${label} must retain its server-side release contract`);
  const requestStart = source.lastIndexOf('fetch(', call);
  const requestEnd = source.indexOf('});', call);
  assert.ok(requestStart >= 0 && requestEnd > call, `${label} release request must be parseable`);
  const request = source.slice(requestStart, requestEnd);
  assert.match(request, /headers:\s*supabaseHeaders\(serviceRoleKey\)/,
    `${label} must call the release RPC with the server-only service role`);
};

safeServerRelease(wompiCreate, 'wompi-create-checkout');
safeServerRelease(wompiWebhook, 'wompi-webhook');

assert.doesNotMatch(wompiCreate, /releaseReservationIfNoOrder|releaseSideEffectsIfNoOrder/,
  'the Edge must not use separate order reads followed by a reservation release');
assert.match(wompiCreate, /cualquier hold incierto vencerá por TTL/,
  'ambiguous server-side holds must expire by TTL instead of a non-atomic cleanup');

console.log('Inventory reservation client boundary regression passed, including Wompi reference match/mismatch flows.');
 + String(Math.round(Number(value) || 0)),
    selectWompiCheckoutRequest: () => ({ requestId: '00000000-0000-4000-8000-000000000001', record: null }),
    updateWompiCheckoutRequestStatus() {},
    saveWompiCheckoutAttempt() {},
    markWompiReturnNotice() {},
    clearWompiReturnNotice() {},
    window: {
      __sirevyaWompiInProgress: false,
      location: { pathname: '/', origin: 'https://sirevya.com.co' },
    },
    URL,
    getCheckoutItems: () => paymentItems,
    normalizeCheckoutCouponCode: value => String(value || '').trim().toUpperCase(),
    async requestCheckoutQuote() {
      quoteCalls += 1;
      return { success: true, total: 10000, discount_total: 0, shipping: 0,
        original_subtotal: 10000, discounted_subtotal: 10000, coupon_discount_total: 0 };
    },
    calculateStorefrontComboPricing: () => ({ subtotal: 10000, discountTotal: 0 }),
    getActiveReservationReference: () => '',
    getPendingWompiReference: () => '',
    getActiveReservationItems: () => [],
    getRegion: () => 'Valle del Cauca',
    reservationItemsMatch: () => false,
    findReservationRecordForItems: () => null,
    generateReservationReference: () => 'JMRES-SYNTHETIC-REFERENCE',
    saveReservationDraft() {},
    saveActiveReservationReference() {},
    saveActiveReservationItems() {},
    savePendingWompiReference(value) { savedPendingReference = String(value || ''); },
    setCurrentReservationRecord() {},
    refreshOnlinePaymentSetting: async () => {},
    syncPaymentOptions() {},
    $: id => id === 'checkoutConfirmBtn' ? button : null,
    sb: {
      auth: { async getSession() { return { data: { session: null } }; } },
      async rpc(name) {
        if (name === 'get_storefront_cart_quote') {
          quoteCalls += 1;
          return {
            error: null,
            data: { success: true, total: 10000, discount_total: 0, shipping: 0 },
          };
        }
        rpcMutationCalls += 1;
        assert.fail(`Unexpected client RPC ${name}`);
      },
    },
    fetch: async () => { edgeCalls += 1; return response; },
    checkoutFetchWithTimeout: async () => { edgeCalls += 1; return response; },
    document: {
      createElement(tag) {
        if (tag === 'form') {
          formCreates += 1;
          return {
            style: {},
            appendChild(input) { formFields.push({ name: input.name, value: input.value }); },
            submit() { formSubmits += 1; },
          };
        }
        return { name: '', value: '', type: '' };
      },
      body: { appendChild() {} },
    },
    closeCheckout() {},
    showToast(message) { messages.push(String(message)); },
    resetWompiButton() { resetCalls += 1; button.disabled = false; },
    console: { error() {}, warn() {} },
  });

  vm.runInContext(recoveryGateSource, context);
  vm.runInContext(payWithWompiSource, context);
  await context.payWithWompi({
    name: 'Synthetic buyer',
    city: 'Cali',
    phone: '0000000000',
    address: 'Synthetic address',
    neighborhood: 'Synthetic neighborhood',
    email: 'fixture@example.invalid',
    cedula: '',
    coupon_code: '',
    shipping: 0,
    expected_total: 10000,
    expected_discount_total: 0,
    expected_coupon_discount_total: 0,
  });
  return { edgeCalls, quoteCalls, formCreates, formSubmits, rpcMutationCalls, resetCalls, savedPendingReference, formFields, messages, context };
}

const matchingReference = await runWompiAttempt('JMRES-SYNTHETIC-REFERENCE');
assert.equal(matchingReference.quoteCalls, 1, `quote request reaches its stub; messages=${matchingReference.messages.join(' | ')}`);
assert.equal(matchingReference.edgeCalls, 1);
assert.equal(matchingReference.formCreates, 1, 'the normal matching-reference checkout still constructs its form');
assert.equal(matchingReference.formSubmits, 1, `the normal matching-reference checkout still submits to Wompi; messages=${matchingReference.messages.join(' | ')}`);
assert.deepEqual(matchingReference.formFields.find(field => field.name === 'expiration-time'),
  { name: 'expiration-time', value: '2030-01-01T00:00:00.000Z' },
  'the exact server-signed expiration must be sent to Wompi');
assert.deepEqual(matchingReference.formFields.find(field => field.name === 'reference'),
  { name: 'reference', value: 'SW-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
  'Wompi receives the unique attempt reference, not the stable order/reservation reference');
assert.equal(matchingReference.savedPendingReference, 'JMRES-SYNTHETIC-REFERENCE',
  'the storefront persists only the stable order/reservation reference');
assert.equal(matchingReference.rpcMutationCalls, 0, 'the browser performs no inventory mutation RPC');
assert.equal(matchingReference.context.window.__sirevyaWompiInProgress, false);

const blockedPayment = await runWompiAttempt('JMRES-SYNTHETIC-REFERENCE', 'AMBIGUOUS');
assert.equal(blockedPayment.quoteCalls, 0, 'an ambiguous previous attempt blocks checkout before obtaining a new quote');
assert.equal(blockedPayment.edgeCalls, 0, 'an ambiguous previous attempt never creates another checkout attempt');
assert.equal(blockedPayment.formCreates, 0, 'an ambiguous previous attempt never opens a second Wompi form');
assert.equal(blockedPayment.formSubmits, 0, 'an ambiguous previous attempt is never submitted to Wompi');
assert.equal(blockedPayment.rpcMutationCalls, 0, 'the recovery gate does not mutate inventory from the browser');
assert.ok(blockedPayment.messages.some(message => /intento anterior/.test(message)), 'the buyer is told that the earlier attempt must be verified');
assert.equal(blockedPayment.context.window.__sirevyaWompiInProgress, false);

const mismatchedReference = await runWompiAttempt('JMRES-UNEXPECTED-REFERENCE');
assert.equal(mismatchedReference.quoteCalls, 1);
assert.equal(mismatchedReference.edgeCalls, 1);
assert.equal(mismatchedReference.formCreates, 0, 'a mismatched reservation reference never opens checkout');
assert.equal(mismatchedReference.formSubmits, 0, 'a mismatched reservation reference is never submitted to Wompi');
assert.equal(mismatchedReference.rpcMutationCalls, 0, 'mismatch handling never calls privileged inventory RPCs');
assert.equal(mismatchedReference.resetCalls, 1);
assert.equal(mismatchedReference.context.window.__sirevyaWompiInProgress, false);
assert.ok(mismatchedReference.messages.some(message => /referencia distinta/.test(message)));

const wompiStart = index.indexOf('async function payWithWompi(');
const catchStart = index.indexOf('}catch(err){', wompiStart);
const finallyStart = index.indexOf('}finally{', catchStart);
assert.ok(wompiStart >= 0 && catchStart > wompiStart && finallyStart > catchStart,
  'the Wompi error/finally path must remain present');
const wompiCatch = index.slice(catchStart, finallyStart);
assert.doesNotMatch(wompiCatch, /release_inventory_reservation|releaseInventoryReservation/,
  'browser error handling must not release a hold whose order may have committed');
assert.match(wompiCatch, /TTL de 10 minutos/,
  'ambiguous holds must be documented as server-owned and allowed to expire');

assert.ok(index.includes('function sanitizeCODOrderDraft()'),
  'the local COD draft must be reduced to its opaque reference');
assert.ok(index.includes('JSON.stringify({reference})'),
  'the browser may persist only the opaque COD reference, not buyer fields');
assert.doesNotMatch(index, /getCODOrderFingerprint|customer:\[payload\.name/,
  'the browser must not persist a fingerprint derived from customer PII');
assert.doesNotMatch(index, /release_inventory_reservation|releaseInventoryReservation/,
  'the browser must not release the server-owned COD inventory reference');
const pageshowStart = index.indexOf("window.addEventListener('pageshow',event=>{");
const pageshowEnd = index.indexOf('\n});', pageshowStart);
assert.ok(pageshowStart >= 0 && pageshowEnd > pageshowStart, 'the storefront pageshow recovery handler must exist');
const pageshowBlock = index.slice(pageshowStart, pageshowEnd);
assert.ok(pageshowBlock.indexOf('restoreCheckoutFromReservation();') >= 0 &&
  pageshowBlock.indexOf('window.__sirevyaWompiInProgress=false;') > pageshowBlock.indexOf('restoreCheckoutFromReservation();') &&
  pageshowBlock.indexOf('resetWompiButton();') > pageshowBlock.indexOf('restoreCheckoutFromReservation();'),
  'the checkout button and in-progress flag must reset whenever the storefront is shown again');

const safeServerRelease = (source, label) => {
  const call = source.indexOf('/rpc/release_inventory_reservation');
  assert.notEqual(call, -1, `${label} must retain its server-side release contract`);
  const requestStart = source.lastIndexOf('fetch(', call);
  const requestEnd = source.indexOf('});', call);
  assert.ok(requestStart >= 0 && requestEnd > call, `${label} release request must be parseable`);
  const request = source.slice(requestStart, requestEnd);
  assert.match(request, /headers:\s*supabaseHeaders\(serviceRoleKey\)/,
    `${label} must call the release RPC with the server-only service role`);
};

safeServerRelease(wompiCreate, 'wompi-create-checkout');
safeServerRelease(wompiWebhook, 'wompi-webhook');

assert.doesNotMatch(wompiCreate, /releaseReservationIfNoOrder|releaseSideEffectsIfNoOrder/,
  'the Edge must not use separate order reads followed by a reservation release');
assert.match(wompiCreate, /cualquier hold incierto vencerá por TTL/,
  'ambiguous server-side holds must expire by TTL instead of a non-atomic cleanup');

console.log('Inventory reservation client boundary regression passed, including Wompi reference match/mismatch flows.');
