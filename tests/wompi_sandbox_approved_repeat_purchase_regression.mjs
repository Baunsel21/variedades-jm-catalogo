import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { classifyTerminalAttemptEvidence } from '../supabase/functions/wompi-create-checkout-sandbox/attempt-history.mjs';

const html = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');

// A Wompi APPROVED transaction is already terminal once the provider confirms it.
// Same-cart protection remains intact: the caller must still query Wompi by transaction
// ID and validate the approved order, completed lock, and converted inventory. The
// 15-minute late-approval grace remains for ERROR/DECLINED/VOIDED and manual attestations.
{
  const now = Date.now();
  const recent = new Date(now - 1_000).toISOString();
  const approved = classifyTerminalAttemptEvidence({
    status: 'APPROVED',
    transaction_id: 'sandbox-approved-transaction',
    updated_at: recent,
  }, now);
  assert.equal(approved.eligible, true,
    'a provider-verified APPROVED transaction must not be blocked by an artificial 15-minute grace');
  assert.equal(approved.evidence, 'provider_terminal_transaction');

  const recentDecline = classifyTerminalAttemptEvidence({
    status: 'DECLINED',
    transaction_id: 'sandbox-declined-transaction',
    updated_at: recent,
  }, now);
  assert.equal(recentDecline.eligible, false,
    'a declined transaction must retain the 15-minute late-approval protection');

  const oldDecline = classifyTerminalAttemptEvidence({
    status: 'ERROR',
    transaction_id: 'sandbox-error-transaction',
    updated_at: new Date(now - 16 * 60 * 1_000).toISOString(),
  }, now);
  assert.equal(oldDecline.eligible, true,
    'an error transaction becomes eligible only after the full safety grace');

  const recentManualAttestation = classifyTerminalAttemptEvidence({
    status: 'INITIATED',
    transaction_id: null,
    manual_disposition: 'NO_TRANSACTION_VERIFIED',
    manual_verified_at: recent,
  }, now);
  assert.equal(recentManualAttestation.eligible, false,
    'manual no-transaction attestations must keep the 15-minute grace');
}


const sandboxCheckoutSource = readFileSync(new URL('../supabase/functions/wompi-create-checkout-sandbox/index.ts', import.meta.url), 'utf8');
assert.ok(sandboxCheckoutSource.includes('verifyWompiSandboxAttempt(wompiPrivateKey, attemptRef, attemptTransaction'),
  'approved repeat purchases must still verify every prior transaction against Wompi by exact transaction ID');
assert.ok(sandboxCheckoutSource.includes('status !== "APPROVED" && attemptEvidence.verificationAt + WOMPI_TERMINAL_GRACE_MS > Date.now()'),
  'the 15-minute attempt grace must remain for failures but not delay a verified APPROVED transaction');
assert.ok(sandboxCheckoutSource.includes('!approvedCompletedLock && lockTerminalAt + WOMPI_TERMINAL_GRACE_MS > Date.now()'),
  'completed approved locks must not retain the terminal grace after the inventory conversion has been verified');
assert.ok(html.includes('#checkoutModal.wompiRecoveryPhoneOnly .checkoutGrid>.checkoutActions{display:grid!important;grid-template-columns:1fr!important}'),
  'the phone-only recovery modal must reveal its action row inside checkoutGrid');
assert.ok(html.includes('#checkoutModal.wompiRecoveryPhoneOnly .checkoutGrid>.checkoutActions #checkoutConfirmBtn{display:block!important;width:100%!important}'),
  'the existing Confirmar/Verificar button must remain visible after the buyer re-enters the phone');
assert.ok(html.includes('#checkoutModal.wompiRecoveryPhoneOnly .checkoutGrid>.checkoutActions .checkoutCancel{display:none!important}'),
  'phone-only verification must not expose the normal Cancel payment action');
assert.ok(html.includes("if(wompiRecoveryState.status==='verification_required')") && /await recoverWompiCheckoutState\(\{readOnly:wompiRecoveryState\.readOnly===true\}\);return;/.test(html),
  'the visible verification action must invoke server reconciliation and preserve the explicit read-only mode');

function extractFunction(name, isAsync = false) {
  const marker = `${isAsync ? 'async ' : ''}function ${name}(`;
  const start = html.indexOf(marker);
  assert.notEqual(start, -1, `No se encontró ${marker}`);
  const parameters = html.indexOf('(', start);
  let parameterDepth = 0;
  let parameterQuote = '';
  let parameterEscaped = false;
  let signatureEnd = -1;
  for (let index = parameters; index < html.length; index += 1) {
    const ch = html[index];
    if (parameterQuote) {
      if (parameterEscaped) parameterEscaped = false;
      else if (ch === '\\') parameterEscaped = true;
      else if (ch === parameterQuote) parameterQuote = '';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { parameterQuote = ch; continue; }
    if (ch === '(') parameterDepth += 1;
    else if (ch === ')' && --parameterDepth === 0) { signatureEnd = index + 1; break; }
  }
  let open = signatureEnd;
  while (/\s/.test(html[open] || '')) open += 1;
  assert.equal(html[open], '{', `No se encontró el inicio del cuerpo de ${name}`);
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = open; index < html.length; index += 1) {
    const ch = html[index];
    const next = html[index + 1];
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
    else if (ch === '}' && --depth === 0) return html.slice(start, index + 1);
  }
  assert.fail(`No se encontró el cierre de ${name}`);
}

const helpers = [
  extractFunction('normalizeCheckoutCouponCode'),
  extractFunction('checkoutQuoteItems'),
  extractFunction('normalizeWompiRecoveryPhone'),
  extractFunction('hashWompiOwnerPhone', true),
  extractFunction('wompiRecoveryBlocksPayment'),
  extractFunction('getWompiOrderSnapshotFingerprint'),
  extractFunction('getWompiRepeatPurchaseConsentFingerprint'),
  extractFunction('cloneCheckoutSnapshotValue'),
  extractFunction('freezeCheckoutSnapshotValue'),
  extractFunction('normalizeCheckoutSnapshotField'),
  extractFunction('wompiCheckoutFormStateFromPayload'),
  extractFunction('currentWompiCheckoutFormState'),
  extractFunction('wompiCheckoutCartFingerprint'),
  extractFunction('checkoutSnapshotMatchesCurrent'),
  extractFunction('createImmutableWompiCheckoutSnapshot'),
  extractFunction('trackActiveWompiSnapshotInput'),
  extractFunction('trackActiveWompiSnapshotCart'),
  extractFunction('hasActiveWompiSnapshotChanges'),
  extractFunction('readWompiCheckoutRequestRecords'),
  extractFunction('writeWompiCheckoutRequestRecords'),
  extractFunction('findWompiCheckoutRequestRecord'),
  extractFunction('storeWompiCheckoutRequestRecord'),
  extractFunction('updateWompiCheckoutRequestStatus'),
  extractFunction('newWompiCheckoutRequestId'),
  extractFunction('selectWompiCheckoutRequest'),
  extractFunction('invalidateActiveWompiCheckoutRequest'),
  extractFunction('cancelActiveWompiCheckoutRequest', true),
].join('\n');
const payWithWompiSource = extractFunction('payWithWompi', true);

const baseItems = [{ id: 'COR-038-SYNTHETIC', name: 'Artículo sintético', code: 'TEST-038', qty: 1, price: 3000, max: 1, color: '', size: '' }];
const basePayload = {
  name: 'Comprador de prueba', cedula_type: 'CC', cedula: '00000000', phone: '3001234567', email: 'checkout-test@example.invalid',
  city: 'Cali', address: 'Dirección sintética 1', neighborhood: 'Barrio de prueba', payment: 'PSE', environment: 'prod',
  shipping: 0, coupon_code: '', expected_total: 3000, expected_discount_total: 0, expected_coupon_discount_total: 0,
  storefront_pricing_version: 'combo-discounts-v1', items: [{ id: baseItems[0].id, name: baseItems[0].name, code: baseItems[0].code, qty: 1, price: 2000, color: '', size: '' }],
};
const baseQuote = {
  success: true, currency: 'COP', original_subtotal: 3000, discounted_subtotal: 3000,
  discount_total: 0, coupon_discount_total: 0, shipping: 0, total: 3000,
  items: [{ id: 'COR-038-SYNTHETIC', qty: 1, color: '', size: '', price: 3000, original_subtotal: 3000, discount_total: 0, net_subtotal: 3000 }], _lineItems: [],
};
const reservationReference = 'JMRES-SNAPSHOT-SYNTHETIC-001';

function createHarness({ refreshMutation = null, edgeResponse = null, edgeResponses = [], settingsGate = null, edgeMutation = null, couponCode = '', cancelState = 'cancelled' } = {}) {
  const confirmedPayload = { ...basePayload, coupon_code: couponCode };
  const elements = {
    checkoutConfirmBtn: { disabled: false, textContent: 'Confirmar' },
    checkoutValidationSummary: { hidden: true, textContent: '', classList: { values: new Set(), add(name) { this.values.add(name); }, remove(name) { this.values.delete(name); } }, setAttribute() {}, scrollIntoView() {} },
    customerName: { id: 'customerName', value: basePayload.name },
    customerCedulaType: { id: 'customerCedulaType', value: basePayload.cedula_type },
    customerCedula: { id: 'customerCedula', value: basePayload.cedula },
    customerPhone: { id: 'customerPhone', value: basePayload.phone },
    customerEmail: { id: 'customerEmail', value: basePayload.email },
    customerCity: { id: 'customerCity', value: basePayload.city },
    customerCityOther: { id: 'customerCityOther', value: '' },
    customerAddress: { id: 'customerAddress', value: basePayload.address },
    customerNeighborhood: { id: 'customerNeighborhood', value: basePayload.neighborhood },
    couponCode: { id: 'couponCode', value: couponCode },
  };
  let cartItems = structuredClone(baseItems);
  let edgeCalls = 0;
  let formSubmits = 0;
  let localReservationWrites = 0;
  let reservationDraftWrites = 0;
  let sessionLookups = 0;
  let edgeRequestBody = null;
  const edgeRequestBodies = [];
  let cancelCalls = 0;
  let submittedFields = {};
  const forgottenReferences = [];
  const messages = [];
  const storedValues = new Map();
  const responseQuote = edgeResponses[0]?.data?.quote ?? edgeResponse?.data?.quote ?? baseQuote;
  const defaultData = {
    environment: 'test', reference: reservationReference, attemptReference: `SW-${'A'.repeat(32)}`,
    signature: 'firma-sintética-no-utilizable', expirationTime: new Date(Date.now() + 10 * 60_000).toISOString(), amountInCents: 300000,
  };
  const fakeForm = {
    style: {}, fields: [], appendChild(node) { this.fields.push(node); },
    submit() {
      formSubmits += 1;
      submittedFields = Object.fromEntries(this.fields.map(field => [field.name, field.value]));
    },
  };
  const document = {
    body: { appendChild(node) { assert.equal(node, fakeForm); } },
    createElement(tag) {
      if (tag === 'form') return fakeForm;
      if (tag === 'input') return { type: '', name: '', value: '' };
      throw new Error(`Elemento no permitido en el harness: ${tag}`);
    },
  };
  const window = { __sirevyaWompiInProgress: false, location: { pathname: '/', origin: 'https://sirevya.com.co' } };
  const context = vm.createContext({
    window, document, location: { protocol: 'https:', hostname: 'sirevya.com.co' }, URL, Date, structuredClone,
    crypto: { randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', getRandomValues(bytes) { bytes.fill(1); return bytes; }, subtle: webcrypto.subtle },
    TextEncoder,
    isWompiSandboxEnvironmentSafe() { return true; },
    localStorage: { getItem(key) { return storedValues.get(key) ?? null; }, setItem(key, value) { storedValues.set(key, String(value)); }, removeItem(key) { storedValues.delete(key); } },
    fetch: async (url, options) => { cancelCalls += 1; assert.equal(url, 'https://project.invalid/functions/v1/wompi-create-checkout-sandbox'); const body = JSON.parse(options.body); assert.equal(body.action, 'cancel_request'); assert.match(body.checkout_request_id, /^[0-9a-f-]{36}$/i); return { ok: true, async json() { return { success: true, state: cancelState, released: cancelState === 'cancelled', manual_recovery_required: cancelState === 'manual_recovery_required' || cancelState === 'published' }; } }; },
    WOMPI_STORAGE_ENVIRONMENT: 'sandbox',
    WOMPI_CHECKOUT_REQUESTS_KEY: 'sirevya:wompi:sandbox:v2:checkout_requests',
    activeWompiCheckoutRequestId: '', activeWompiCheckoutRequestReference: '', activeWompiCheckoutRequestSent: false,
    activeWompiCheckoutRequestCancelPromise: null, activeWompiCheckoutRequestCancelResult: null, activeWompiCheckoutRequestHeaders: null, activeWompiCheckoutRequestRecord: null,
    activeWompiCheckoutRequestInvalidated: false, activeWompiCheckoutRedirectStarted: false,
    activeWompiCheckoutSnapshot: null, activeWompiCheckoutChangedFields: new Set(),
    checkoutCouponCode: couponCode, onlinePaymentsEnabled: true, wompiNewOrderConfirmationFingerprint: '', wompiNewOrderConfirmationReference: '',
    wompiRecoveryState: { status: 'idle', reference: '', safeToRetry: false, safeToRenew: false },
    WOMPI_PUBLIC_ENVIRONMENT: 'test', WOMPI_PUBLIC_KEY: 'pub_test_synthetic', WOMPI_SIGNATURE_ENDPOINT: 'https://project.invalid/functions/v1/wompi-create-checkout-sandbox',
    SUPABASE_KEY: 'publishable-test-only', WOMPI_RESERVATION_TTL: 600000,
    normalizeDeliveryCity(value) { return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); },
    canonicalLocalDeliveryCity(value) {
      const city = String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      return ['cali', 'santiago de cali', 'cali valle del cauca'].includes(city) ? 'Cali' : '';
    },
    normalizeCheckoutQuote: value => value,
    quoteHasValidTotals: quote => !!quote && quote.success === true && Number.isSafeInteger(Number(quote.total)) && Number.isSafeInteger(Number(quote.shipping)),
    getCheckoutItems: () => cartItems,
    checkoutCityValue: () => elements.customerCity.value === 'Otra' ? elements.customerCityOther.value : elements.customerCity.value,
    selectedPayment: () => 'PSE',
    $: id => elements[id] ?? null,
    saveWompiCheckoutAttempt() {},
    reservationItemsMatch: (left, right) => JSON.stringify(left) === JSON.stringify(right),
    saveActiveReservationReference() { localReservationWrites += 1; },
    saveActiveReservationItems() { localReservationWrites += 1; },
    savePendingWompiReference() { localReservationWrites += 1; },
    setCurrentReservationRecord() { localReservationWrites += 1; },
    saveReservationDraft() { localReservationWrites += 1; reservationDraftWrites += 1; },
    saveReservationRecord() { localReservationWrites += 1; },
    forgetReservationRecord(reference) { localReservationWrites += 1; forgottenReferences.push(String(reference)); },
    updateReservationReference() { localReservationWrites += 1; },
    generateReservationReference: () => 'JMRES-GENERATED-SYNTHETIC-002',
    setCheckoutServerQuote() {}, setCheckoutCouponQuote() {}, setCheckoutCouponStatus() {},
    updateShipping() {}, updateCheckoutSummary() {}, closeCheckout() {}, resetWompiButton() { elements.checkoutConfirmBtn.disabled = false; },
    showToast(message) { messages.push(String(message)); }, money: amount => String(amount), getRegion: () => 'Valle del Cauca',
    console: { error() {}, warn() {}, log() {} },
    sb: { auth: { async getSession() { sessionLookups += 1; return { data: { session: null } }; } } },
    async refreshOnlinePaymentSetting() {
      if (settingsGate) await settingsGate;
      else await Promise.resolve();
      if (refreshMutation) refreshMutation(context, elements, {
        setField(id, value) { elements[id].value = value; context.trackActiveWompiSnapshotInput({ target: elements[id] }); if (id === 'couponCode') context.checkoutCouponCode = String(value).trim().toUpperCase(); },
        refreshCart(next) { cartItems = next; context.trackActiveWompiSnapshotCart(); },
      });
    },
    syncPaymentOptions() {},
    async checkoutFetchWithTimeout(url, options) {
      edgeCalls += 1;
      assert.equal(url, 'https://project.invalid/functions/v1/wompi-create-checkout-sandbox');
      edgeRequestBody = JSON.parse(options.body);
      edgeRequestBodies.push(structuredClone(edgeRequestBody));
      if (edgeMutation) edgeMutation(context, elements, {
        setField(id, value) { elements[id].value = value; context.trackActiveWompiSnapshotInput({ target: elements[id] }); if (id === 'couponCode') context.checkoutCouponCode = String(value).trim().toUpperCase(); },
        refreshCart(next) { cartItems = next; context.trackActiveWompiSnapshotCart(); },
      });
      const selectedResponse = edgeResponses[edgeCalls - 1] ?? edgeResponse;
      const selectedData = selectedResponse?.data ?? defaultData;
      return {
        ok: selectedResponse?.ok ?? true,
        status: selectedResponse?.status ?? 200,
        async json() { return structuredClone(selectedData); },
      };
    },
    async requestCheckoutQuote(code, items, city) {
      assert.equal(city, basePayload.city, 'el fallback read-only debe usar la ciudad confirmada');
      assert.deepEqual(JSON.parse(JSON.stringify(items)).map(row => row.id), [baseItems[0].id]);
      return structuredClone(responseQuote);
    },
  });
  vm.runInContext(`${helpers}\n${payWithWompiSource}`, context);
  const inputFingerprint = JSON.stringify({ city: 'cali', coupon: couponCode, items: [baseItems[0].id] });
  const snapshot = context.createImmutableWompiCheckoutSnapshot({
    payload: structuredClone(confirmedPayload), quote: structuredClone(baseQuote), items: structuredClone(baseItems), couponCode, inputFingerprint,
    formState: context.wompiCheckoutFormStateFromPayload(confirmedPayload),
    cartFingerprint: context.wompiCheckoutCartFingerprint(baseItems),
    reservationState: {
      activeReference: reservationReference, pendingReference: '', activeItems: structuredClone(baseItems),
      matchingRecord: { reference: reservationReference, startedAt: Date.now(), items: structuredClone(baseItems) },
      couponReference: '', couponFingerprint: '',
    },
  });
  return {
    context, elements, snapshot, messages,
    get metrics() { return { edgeCalls, formSubmits, localReservationWrites, reservationDraftWrites, sessionLookups, edgeRequestBody, edgeRequestBodies: structuredClone(edgeRequestBodies), submittedFields, cancelCalls, forgottenReferences: [...forgottenReferences], storedRequestRecords: storedValues.get('sirevya:wompi:sandbox:v2:checkout_requests') || '', checkoutNotice: { hidden: elements.checkoutValidationSummary.hidden, textContent: elements.checkoutValidationSummary.textContent, isInfo: elements.checkoutValidationSummary.classList.values.has('is-info') } }; },
  };
}

async function runApprovedSnapshot(refreshMutation = null) {
  const harness = createHarness({ refreshMutation });
  await harness.context.payWithWompi(harness.snapshot);
  return harness;
}

// Reproducción de la carrera: el refresco asíncrono re-renderiza opciones y normaliza
// representaciones equivalentes de Cali/teléfono. El payload enviado debe seguir siendo
// exactamente el confirmado, no reconstruirse a partir de esos controles mutables.
const normalizedRefresh = await runApprovedSnapshot((_context, elements, { setField }) => {
  elements.customerCity.optionsRevision = 'updated';
  setField('customerCity', 'Santiago de Cali');
  setField('customerPhone', '300 123 4567');
});
assert.equal(normalizedRefresh.metrics.edgeCalls, 1, 'la deriva de presentación semánticamente equivalente no bloquea la solicitud');
assert.equal(normalizedRefresh.metrics.formSubmits, 1, 'la respuesta sintética válida llega al formulario Wompi simulado');
assert.equal(normalizedRefresh.metrics.edgeRequestBody.city, 'Cali', 'la solicitud conserva la ciudad confirmada');
assert.equal(normalizedRefresh.metrics.edgeRequestBody.phone, '3001234567', 'la solicitud conserva el teléfono confirmado, no el control normalizado después');
assert.equal(normalizedRefresh.metrics.edgeRequestBody.expected_total, 3000);
assert.equal(normalizedRefresh.metrics.edgeRequestBody.reference, reservationReference, 'la solicitud reutiliza la referencia de la reserva existente');
assert.match(normalizedRefresh.metrics.edgeRequestBody.checkout_request_id, /^[0-9a-f-]{36}$/i, 'la solicitud usa un request ID idempotente');
assert.match(normalizedRefresh.metrics.storedRequestRecords, /published/, 'el request persistido refleja que la firma fue publicada');
assert.doesNotMatch(normalizedRefresh.metrics.storedRequestRecords, /Comprador|3001234567|checkout-test@example|Dirección sintética/i, 'el ledger local solo persiste ID y referencia opacos, nunca PII');
assert.equal(normalizedRefresh.context.selectWompiCheckoutRequest(reservationReference).requestId, normalizedRefresh.metrics.edgeRequestBody.checkout_request_id, 'tras cerrar/reabrir se recuperan la misma referencia y request ID, no se genera otra reserva');
assert.equal(normalizedRefresh.metrics.reservationDraftWrites, 0, 'el reingreso no genera un nuevo borrador/reserva local');
assert.equal(normalizedRefresh.metrics.submittedFields.currency, 'COP');
assert.equal(normalizedRefresh.metrics.submittedFields['amount-in-cents'], '300000');
assert.equal(normalizedRefresh.metrics.submittedFields['shipping-address:city'], 'Cali');
assert.equal(normalizedRefresh.context.window.__sirevyaWompiInProgress, false, 'el guard se libera después de terminar');

// Una actualización de opciones de pago que no toca datos comerciales deja pasar el mismo snapshot.
const stableRefresh = await runApprovedSnapshot(() => {});
assert.equal(stableRefresh.metrics.edgeCalls, 1);
assert.equal(stableRefresh.metrics.edgeRequestBody.email, basePayload.email);
assert.equal(stableRefresh.metrics.edgeRequestBody.items[0].id, baseItems[0].id);

// Los cambios reales durante la espera invalidan el snapshot y detienen la petición antes de sesión, borrador o Edge.
for (const scenario of [
  { name: 'correo', mutate: (_ctx, _elements, api) => api.setField('customerEmail', 'otro@example.invalid') },
  { name: 'teléfono', mutate: (_ctx, _elements, api) => api.setField('customerPhone', '3007654321') },
  { name: 'ciudad', mutate: (_ctx, _elements, api) => api.setField('customerCity', 'Bogotá') },
  { name: 'dirección', mutate: (_ctx, _elements, api) => api.setField('customerAddress', 'Calle diferente 99') },
  { name: 'cupón', mutate: (_ctx, elements, api) => { elements.couponCode.value = 'NUEVO10'; api.setField('couponCode', 'NUEVO10'); } },
  { name: 'carrito', mutate: (_ctx, _elements, api) => api.refreshCart([{ ...baseItems[0], qty: 2 }]) },
]) {
  const harness = createHarness({ refreshMutation: scenario.mutate });
  await harness.context.payWithWompi(harness.snapshot);
  assert.equal(harness.metrics.edgeCalls, 0, `${scenario.name}: no se invoca el servidor con un snapshot obsoleto`);
  assert.equal(harness.metrics.formSubmits, 0, `${scenario.name}: no se abre Wompi`);
  assert.equal(harness.metrics.localReservationWrites, 0, `${scenario.name}: no se registra una referencia/reserva local nueva antes del rechazo`);
  assert.ok(harness.messages.some(message => /cambió un dato del pedido/i.test(message)), `${scenario.name}: se informa que debe revisar y confirmar de nuevo`);
}

// Eliminar un cupón confirmado también se detecta con el campo vacío, aunque el estado
// checkoutCouponCode todavía conserve el valor anterior al inicio del listener.
const clearedCoupon = createHarness({ couponCode: 'SAVE10', refreshMutation: (_ctx, _elements, api) => api.setField('couponCode', '') });
await clearedCoupon.context.payWithWompi(clearedCoupon.snapshot);
assert.equal(clearedCoupon.metrics.edgeCalls, 0, 'vaciar el campo del cupón cancela antes del POST');
assert.equal(clearedCoupon.metrics.formSubmits, 0, 'no se cobra la cotización previa con el cupón eliminado');

// Si el comprador cambia algo cuando el POST ya está en curso, se preserva el estado
// server-side pero nunca se construye ni envía el formulario de pago con datos cruzados.
const changedDuringEdge = createHarness({ edgeMutation: (_context, _elements, api) => api.setField('customerAddress', 'Otra dirección sintética') });
await changedDuringEdge.context.payWithWompi(changedDuringEdge.snapshot);
assert.equal(changedDuringEdge.metrics.edgeCalls, 1, 'la solicitud que ya estaba en curso termina una vez');
assert.equal(changedDuringEdge.metrics.formSubmits, 0, 'un cambio durante la validación final cancela la redirección');
assert.equal(changedDuringEdge.metrics.cancelCalls, 1, 'la solicitud tardía se cancela idempotentemente una sola vez');
assert.ok(changedDuringEdge.messages.some(message => /cambiaron mientras el servidor validaba/i.test(message)));

// Si el servidor alcanzó a crear el pedido antes de recibir cancel, su respuesta manual
// preserva pedido/reserva y el navegador no puede continuar hacia Wompi.
const lateCreatedOrder = createHarness({ edgeMutation: (_context, _elements, api) => api.setField('customerAddress', 'Otra dirección sintética'), cancelState: 'manual_recovery_required' });
await lateCreatedOrder.context.payWithWompi(lateCreatedOrder.snapshot);
assert.equal(lateCreatedOrder.metrics.formSubmits, 0, 'un pedido creado antes de cancelación nunca redirige con el snapshot cambiado');
assert.match(lateCreatedOrder.metrics.storedRequestRecords, /manual/, 'el request queda marcado para recuperación manual, sin liberar la reserva');
assert.equal(lateCreatedOrder.metrics.reservationDraftWrites, 0, 'la respuesta tardía no crea otro draft/reserva local');

// Doble toque concurrente: el guard se establece antes del primer await y solo hay un POST.
let releaseSettings;
const settingsGate = new Promise(resolve => { releaseSettings = resolve; });
const simultaneous = createHarness({ settingsGate });
const firstCall = simultaneous.context.payWithWompi(simultaneous.snapshot);
const secondCall = simultaneous.context.payWithWompi(simultaneous.snapshot);
await secondCall;
assert.equal(simultaneous.context.window.__sirevyaWompiInProgress, true, 'la primera solicitud conserva el guard durante la espera');
releaseSettings();
await firstCall;
assert.equal(simultaneous.metrics.edgeCalls, 1, 'dos invocaciones simultáneas producen un solo POST');
assert.equal(simultaneous.metrics.formSubmits, 1, 'solo una respuesta puede preparar el formulario');

// La Edge simulada rechaza una cotización alterada; el navegador muestra el quote nuevo, no redirige.
const changedQuote = { ...baseQuote, original_subtotal: 3000, discounted_subtotal: 3000, total: 3000 };
const rejectedQuote = createHarness({ edgeResponse: {
  ok: false, status: 409,
  data: { code: 'WOMPI_QUOTE_CHANGED', error: 'Cotización modificada', quote: changedQuote },
} });
await rejectedQuote.context.payWithWompi(rejectedQuote.snapshot);
assert.equal(rejectedQuote.metrics.edgeCalls, 1, 'el checkout envía una sola validación al servidor');
assert.equal(rejectedQuote.metrics.formSubmits, 0, 'una cotización no coincidente nunca abre el formulario Wompi');
assert.equal(rejectedQuote.metrics.cancelCalls, 1, 'una respuesta comercialmente rechazada cancela su request sin duplicar la llamada');
assert.ok(rejectedQuote.messages.some(message => /Desglose vigente: subtotal/.test(message)), 'el comprador recibe el desglose vigente para reconfirmar');

// Un pedido que el servidor confirma como APPROVED no se vuelve a cobrar: se conserva
// la orden, se retira solo el puntero local ya pagado y el siguiente intento exige otro clic.
const alreadyApproved = createHarness({ edgeResponse: {
  ok: false, status: 409,
  data: { code: 'WOMPI_ALREADY_APPROVED', error: 'Pago aprobado' },
}, cancelState: 'published' });
await alreadyApproved.context.payWithWompi(alreadyApproved.snapshot);
assert.equal(alreadyApproved.metrics.edgeCalls, 1, 'la orden aprobada se consulta una sola vez');
assert.equal(alreadyApproved.metrics.formSubmits, 0, 'una orden aprobada nunca genera otra redirección/pago');
assert.deepEqual(alreadyApproved.metrics.forgottenReferences, [reservationReference], 'solo se limpia del navegador la referencia ya pagada');
assert.ok(alreadyApproved.messages.some(message => /pago APPROVED y se conserva intacto/i.test(message)));

// Behavioral two-click Sandbox flow. The first response must arm a confirmation
// against the exact approved order; a newly-created checkout snapshot on the second
// click must preserve that approval binding and send a distinct reference.
const approvedReference = 'JMRES-APPROVED-PRIOR-001';
const firstServerQuote = {
  ...baseQuote,
  coupon_id: null,
  coupon_code: null,
  coupon_discount_total: 0,
  items: baseQuote.items.map(line => ({
    ...line, code: 'SBX-WOMPI-002', name: 'Producto Sandbox B',
    category: 'Sandbox', coupon_discount_total: 0, display_label: 'server quote line',
  })),
};
const secondCheckoutQuote = {
  ...baseQuote,
  // The storefront quote RPC intentionally returns a different optional
  // line projection from the coupon-aware Edge quote.
  coupon_id: undefined,
  coupon_code: undefined,
  items: baseQuote.items.map(({ coupon_discount_total, ...line }) => ({
    ...line, display_label: undefined, name: undefined, code: undefined, category: undefined,
  })),
};
const secondRequestResponse = {
  environment: 'test',
  reference: 'JMRES-GENERATED-SYNTHETIC-002',
  attemptReference: `SW-${'B'.repeat(32)}`,
  signature: 'firma-sintética-no-utilizable',
  expirationTime: new Date(Date.now() + 10 * 60_000).toISOString(),
  amountInCents: 300000,
  newOrderAfterTerminalMismatch: true,
};
const fingerprintHarness = createHarness();
assert.equal(
  fingerprintHarness.context.getWompiRepeatPurchaseConsentFingerprint(basePayload, firstServerQuote, baseItems),
  fingerprintHarness.context.getWompiRepeatPurchaseConsentFingerprint(basePayload, secondCheckoutQuote, baseItems),
  'the same purchase must retain its consent key across coupon-aware and storefront line projections',
);

const repeatPurchase = createHarness({
  edgeResponses: [
    {
      ok: false, status: 409,
      data: {
        code: 'WOMPI_NEW_ORDER_CONFIRMATION_REQUIRED',
        canCreateNewOrder: true,
        requiresNewReference: true,
        existingReference: approvedReference,
        quote: firstServerQuote,
        error: 'El pedido anterior está aprobado. Revisa y confirma una compra separada.',
      },
    },
    { ok: true, status: 200, data: secondRequestResponse },
  ],
});
await repeatPurchase.context.payWithWompi(repeatPurchase.snapshot);
assert.equal(repeatPurchase.metrics.edgeCalls, 1, 'primer clic solo obtiene la confirmación; no intenta crear un pago');
assert.equal(repeatPurchase.metrics.formSubmits, 0, 'primer clic nunca abre Wompi');
assert.equal(repeatPurchase.metrics.checkoutNotice.hidden, false, 'la confirmación se presenta dentro del checkout y no como una alerta flotante');
assert.equal(repeatPurchase.metrics.checkoutNotice.isInfo, true, 'la confirmación usa el estilo informativo del checkout');
assert.match(repeatPurchase.metrics.checkoutNotice.textContent, /Desglose confirmado por el servidor/);
assert.doesNotMatch(repeatPurchase.messages.join(' '), /Desglose confirmado por el servidor/, 'el aviso largo no ocupa el toast flotante');
assert.equal(repeatPurchase.metrics.edgeRequestBodies[0].confirm_new_order_after_terminal_mismatch, undefined,
  'la primera solicitud no trae una autorización anticipada');
assert.ok(repeatPurchase.context.wompiNewOrderConfirmationFingerprint,
  'primera respuesta conserva en memoria la huella del carrito que se mostró al comprador');
assert.equal(repeatPurchase.context.wompiNewOrderConfirmationReference, approvedReference,
  'primera respuesta conserva la referencia exacta del pago aprobado');

const secondSnapshot = repeatPurchase.context.createImmutableWompiCheckoutSnapshot({
  payload: structuredClone(basePayload),
  quote: structuredClone(secondCheckoutQuote),
  items: structuredClone(baseItems),
  couponCode: '',
  inputFingerprint: JSON.stringify({ city: 'cali', coupon: '', items: [baseItems[0].id] }),
  formState: repeatPurchase.context.wompiCheckoutFormStateFromPayload(basePayload),
  cartFingerprint: repeatPurchase.context.wompiCheckoutCartFingerprint(baseItems),
  reservationState: {
    activeReference: '', pendingReference: '', activeItems: structuredClone(baseItems),
    matchingRecord: null, couponReference: '', couponFingerprint: '',
  },
});
await repeatPurchase.context.payWithWompi(secondSnapshot);
assert.equal(repeatPurchase.metrics.edgeCalls, 2, 'segundo clic envía exactamente una nueva solicitud de checkout');
assert.equal(repeatPurchase.metrics.edgeRequestBodies[1].confirm_new_order_after_terminal_mismatch, true,
  'segundo clic lleva la autorización explícita');
assert.equal(repeatPurchase.metrics.edgeRequestBodies[1].supersedes_reference, approvedReference,
  'segundo clic vincula la autorización con el pago aprobado exacto que se revisó');
assert.equal(repeatPurchase.metrics.edgeRequestBodies[1].reference, 'JMRES-GENERATED-SYNTHETIC-002',
  'segundo clic usa una referencia independiente, no la referencia aprobada');
assert.notEqual(repeatPurchase.metrics.edgeRequestBodies[1].reference, approvedReference);
assert.equal(repeatPurchase.metrics.formSubmits, 1,
  'solo después de recibir la autorización del servidor se prepara el formulario Wompi simulado');
assert.equal(repeatPurchase.metrics.submittedFields['amount-in-cents'], '300000');
assert.equal(repeatPurchase.metrics.cancelCalls, 1,
  'solo la respuesta de confirmación inicial necesita cancelación; la segunda es exitosa');
assert.equal(repeatPurchase.context.wompiNewOrderConfirmationFingerprint, '',
  'la autorización de un solo uso se limpia después de preparar la nueva referencia');

console.log('PASS wompi_sandbox_approved_repeat_purchase_regression: ejecuta el frontend Sandbox real en VM; primer clic pide autorización sin redirigir; segundo snapshot recién creado envía supersedes_reference exacta y referencia nueva; redirección solo simulada; sin red ni transacción externa.');
