import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const sandboxEdge = readFileSync(new URL('../supabase/functions/wompi-create-checkout-sandbox/index.ts', import.meta.url), 'utf8');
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

const requestId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const reference = `SBX-${'A'.repeat(32)}`;
const attemptReference = `SW-${'B'.repeat(32)}`;
const transactionId = '01-1531231271-19365';
const storageKey = 'sirevya:wompi:sandbox:v2:checkout_requests';
const record = { environment: 'sandbox', requestId, reference, attemptReference, status: 'published', updatedAt: Date.now() };
const data = new Map([[storageKey, JSON.stringify([record])]]);
const replaceCalls = [];
const localStorage = {
  getItem: key => data.has(key) ? data.get(key) : null,
  setItem: (key, value) => data.set(key, String(value)),
  removeItem: key => data.delete(key),
};
const returnUrl = new URL('https://sirevya.com.co/sandbox/?campaign=summer');
returnUrl.searchParams.set('id', transactionId);
returnUrl.searchParams.set('sirevya_checkout_request_id', requestId);
returnUrl.searchParams.set('sirevya_reference', reference);
returnUrl.searchParams.set('sirevya_attempt_reference', attemptReference);
const window = {
  location: { href: returnUrl.href },
  history: { state: { kept: true }, replaceState: (_state, _title, href) => replaceCalls.push(href) },
};
const context = vm.createContext({
  localStorage, window, Date, URL,
  WOMPI_STORAGE_ENVIRONMENT: 'sandbox',
  WOMPI_CHECKOUT_REQUESTS_KEY: storageKey,
  WOMPI_LEGACY_CHECKOUT_REQUESTS_KEY: 'jm_wompi_checkout_requests_v1',
  WOMPI_RETURN_LOOKBACK_MS: 30 * 60 * 1000,
  WOMPI_RETURN_TRANSACTION_ID_PATTERN: /^[A-Za-z0-9_-]{1,128}$/,
});
for (const name of ['readWompiCheckoutRequestRecords', 'writeWompiCheckoutRequestRecords', 'storeWompiCheckoutRequestRecord', 'captureWompiRedirectTransactionId']) {
  vm.runInContext(extractFunction(html, name), context);
}
assert.equal(context.captureWompiRedirectTransactionId(), true);
const saved = JSON.parse(data.get(storageKey))[0];
assert.equal(saved.returnTransactionId, transactionId);
assert.equal(saved.reference, reference);
assert.equal(saved.requestId, requestId);
assert.equal(saved.attemptReference, attemptReference);
assert.equal(replaceCalls.length, 1);
const cleanedUrl = new URL(replaceCalls[0]);
assert.equal(cleanedUrl.searchParams.get('campaign'), 'summer');
assert.equal(cleanedUrl.searchParams.has('id'), false);
assert.equal(cleanedUrl.searchParams.has('sirevya_reference'), false);

// Generic reload no longer restores a saved reservation or auto-opens checkout.
assert.doesNotMatch(html, /restoreCheckoutFromReservation/);
assert.doesNotMatch(html, /WOMPI_RETURN_NOTICE_KEY|consumeWompiReturnNotice|markWompiReturnNotice/);
const pageshowStart = html.indexOf("window.addEventListener('pageshow',event=>{");
assert.notEqual(pageshowStart, -1);
const pageshowEnd = html.indexOf('\n});', pageshowStart);
const pageshow = html.slice(pageshowStart, pageshowEnd + 4);
assert.match(pageshow, /if\(redirectIdCaptured\|\|returnedFromHostedCheckout\)\{[\s\S]*?void recoverWompiCheckoutState\(\);[\s\S]*?\}/);
assert.match(pageshow, /const phoneInput=\$\('customerPhone'\);[\s\S]*?phoneInput\.value='';/, 'El retorno desde Wompi debe borrar el teléfono restaurado por BFCache y pedirlo nuevamente');
assert.match(pageshow, /wompiRecoveryPhoneOnly/);
assert.match(html, /checkoutMatchesReservation&&\(\(status==='TERMINAL'&&safeToRetry\)\|\|\(status==='CHECKOUT_RESUMABLE'&&safeToResume\)\)/, 'El checkout completo solo se reabre con reintento terminal seguro o con el mismo intento aún no creado por Wompi');
assert.match(html, /safeToResume/);
assert.ok(html.includes('.toast{position:fixed;left:50%;top:max(16px,env(safe-area-inset-top));bottom:auto;'), 'Los avisos deben aparecer en la parte superior');
assert.match(html, /status==='APPROVED'\?'Wompi confirmó el pago anterior/);
assert.ok(html.includes('#checkoutModal.wompiRecoveryPhoneOnly .checkoutGrid>.checkoutActions{display:grid!important;grid-template-columns:1fr!important}'), 'El botón de verificación debe mostrarse dentro de checkoutGrid y vencer la regla que oculta sus hijos');
assert.ok(html.includes('#checkoutModal.wompiRecoveryPhoneOnly .checkoutGrid>.checkoutActions .checkoutCancel{display:none!important}'));
assert.ok(html.includes('#checkoutModal.wompiRecoveryPhoneOnly .checkoutGrid>.checkoutActions #checkoutConfirmBtn{display:block!important;width:100%!important}'), 'El botón Verificar pago anterior debe permanecer visible tras escribir el teléfono');
assert.match(pageshow, /event\.persisted&&!!getActiveReservationReference\(\)/);
assert.equal((pageshow.match(/recoverWompiCheckoutState\(\)/g) || []).length, 1);
assert.match(html, /render\(\);if\(wompiReturnRecoveryPending\)void recoverWompiCheckoutState\(\{readOnly:wompiRecoveryState\.readOnly===true\}\);/);
const deferredLoadGuard = html.match(/if\(!catalogInitialLoadComplete\)\{\s*wompiRecoveryState=\{status:'checking',reference:record\.reference,requestId:record\.requestId,attemptReference:String\(record\.attemptReference\|\|''\),readOnly:options\.readOnly===true\};\s*wompiReturnRecoveryPending=true;resetWompiButton\(\);return null;\s*\}/)?.[0] ?? '';
assert.ok(deferredLoadGuard, 'El estado pendiente debe conservar readOnly al diferir la consulta hasta cargar el catálogo');
const deferredContext = vm.createContext({
  catalogInitialLoadComplete: false,
  record,
  options: { readOnly: true },
  wompiRecoveryState: {},
  wompiReturnRecoveryPending: false,
  resetWompiButton: () => {},
});
vm.runInContext(`(()=>{${deferredLoadGuard}})()`, deferredContext);
assert.equal(deferredContext.wompiRecoveryState.readOnly, true, 'La consulta diferida debe guardar la política readOnly original');
const deferredRecoveryCall = html.match(/if\(wompiReturnRecoveryPending\)void recoverWompiCheckoutState\(\{readOnly:wompiRecoveryState\.readOnly===true\}\);/)?.[0] ?? '';
assert.ok(deferredRecoveryCall, 'La carga del catálogo debe reanudar con la modalidad readOnly conservada');
const deferredActions = [];
deferredContext.recoverWompiCheckoutState = options => deferredActions.push(options);
vm.runInContext(deferredRecoveryCall, deferredContext);
assert.equal(deferredActions[0]?.readOnly, true, 'La reanudación debe llamar query_return_state, no reconciliar ni escribir');
assert.match(html, /openRecoveredWompiCheckoutIfReady\(\{phoneOnly:true\}\)/, 'La verificación del teléfono no debe abrir el checkout completo');
assert.ok(html.includes('.checkoutModal.wompiRecoveryPhoneOnly .checkoutGrid>label[for="customerPhone"]') && html.includes('.checkoutModal.wompiRecoveryPhoneOnly .checkoutGrid>#customerPhone'), 'El modo de recuperación solo muestra el campo de teléfono');
assert.match(html, /No necesitas completar otro pedido ni realizar otro pago/);
assert.match(html, /teléfono de contacto que ingresaste en Sirevya al finalizar el pedido/);
assert.match(html, /perfil del pagador en Wompi muestra otro número/);
assert.match(html, /WOMPI_RETURN_SESSION_UNVERIFIED/);
assert.match(html, /Teléfono de contacto usado en Sirevya/);
const notReplayableMessage = sandboxEdge.match(/code === "WOMPI_REQUEST_NOT_REPLAYABLE"\s*\?\s*"([^"]+)"/)?.[1] ?? '';
assert.ok(notReplayableMessage, 'Sandbox debe conservar un mensaje específico para el bloqueo de replay');
assert.match(notReplayableMessage, /solicitud publicada no cumple los criterios de reanudación segura/);
assert.doesNotMatch(notReplayableMessage, /Wompi exige transaction_id|no documenta una búsqueda por reference/i, 'el RPC puede devolver este código aunque ya haya un transaction_id o por otras condiciones seguras');
assert.match(notReplayableMessage, /No se emitió otra sesión ni se modificaron el pedido o la reserva/);
assert.match(html, /#toast\{z-index:10000!important\}/, 'Los avisos deben quedar por encima del modal de checkout');
assert.match(html, /classList\.remove\('open','wompiRecoveryPhoneOnly'\)/, 'Cerrar la recuperación debe limpiar el modo especial');
assert.match(html, /const WOMPI_RESERVATION_TTL=10\*60\*1000/);
assert.ok(html.includes("const activeLockExpiryMismatch=String(data.reservationState||'').trim().toUpperCase()==='ACTIVE'&&Math.abs(lockExpiryMs-serverReservationExpiry)>1000;"), 'El lock debe coincidir con la reserva mientras sigue activa, pero puede tener vencimiento terminal tras la conversión');
assert.ok(html.includes('Math.abs(requestExpiryMs-serverReservationExpiry)>1000||activeLockExpiryMismatch'), 'El TTL original y la expiración del checkout se siguen validando sin comparar un lock ya finalizado');
assert.match(html, /const returnStateAction=options\.readOnly===true\?'query_return_state':'reconcile_return_state'/, 'La reconsulta manual selecciona la acción query read-only; el retorno normal conserva la reconciliación existente');
assert.match(html, /action:returnStateAction,reference:record\.reference,[\s\S]*?checkout_request_id:record\.requestId,[\s\S]*?attempt_reference:attemptReference,[\s\S]*?transaction_id:String\(record\.returnTransactionId\|\|''\)/);
assert.match(html, /url\.searchParams\.set\('sirevya_checkout_request_id',[\s\S]*?url\.searchParams\.set\('sirevya_reference',[\s\S]*?url\.searchParams\.set\('sirevya_attempt_reference'/);
assert.match(html, /entryPath\.toLowerCase\(\)==='\/sandbox\/'\|\|entryPath\.toLowerCase\(\)==='\/sandbox\/index\.html'/);
assert.doesNotMatch(html, /navigator\.serviceWorker\.register\('\/sw\.js'/);

// Re-query has its own visible button but the payment guard remains closed.
const pendingButton = { disabled: true, textContent: '' };
const pendingUiContext = vm.createContext({
  $: id => id === 'checkoutConfirmBtn' ? pendingButton : null,
  wompiRecoveryState: { status: 'PENDING' },
});
for (const name of ['resetWompiButton', 'wompiRecoveryBlocksPayment']) {
  vm.runInContext(extractFunction(html, name), pendingUiContext);
}
vm.runInContext('resetWompiButton()', pendingUiContext);
assert.equal(pendingButton.disabled, false, 'PENDING debe ofrecer una consulta explícita de estado');
assert.equal(pendingButton.textContent, '🔄 Consultar estado (solo lectura)');
assert.equal(vm.runInContext('wompiRecoveryBlocksPayment()', pendingUiContext), true, 'PENDING debe seguir bloqueando cualquier pago');
assert.match(html, /if\(\['PENDING','AMBIGUOUS'\]\.includes\(wompiRecoveryState\.status\)\)\{\s*await recoverWompiCheckoutState\(\{readOnly:true\}\);return;\s*\}/, 'El clic consulta estado y sale antes de ejecutar el flujo de pago');
assert.match(html, /else if\(status==='TERMINAL'&&safeToRenew\)\{wompiReturnRecoveryPending=true;openRecoveredWompiCheckoutIfReady\(\)\}/, 'safeToRenew reabre el formulario completo pero no inicia el pago');
assert.match(html, /id="checkoutPreviousWompiCheckBtn"[^>]*onclick="beginWompiReturnStatusCheck\(\)"[^>]*hidden/, 'La consulta posterior a recarga es manual y está oculta si no hay un retorno local');
assert.match(html, /readOnly:options\.readOnly===true/, 'La solicitud de solo lectura se conserva mientras el comprador vuelve a introducir el teléfono');
assert.match(html, /recoverWompiCheckoutState\(\{readOnly:wompiRecoveryState\.readOnly===true\}\)/, 'La verificación iniciada tras recarga no debe llamar al reconciliador');
assert.match(html, /updateWompiPreviousPaymentButton\(\)/, 'La acción manual se ofrece al abrir checkout y desaparece tras verificarse el estado');

const previousPaymentButton = { hidden: true };
const openModes = [];
const storedReturnRecord = { ...record, returnTransactionId: transactionId };
const previousPaymentContext = vm.createContext({
  $: id => id === 'checkoutPreviousWompiCheckBtn' ? previousPaymentButton : null,
  latestRecoverableWompiRequest: () => storedReturnRecord,
  WOMPI_RETURN_TRANSACTION_ID_PATTERN: /^[A-Za-z0-9_-]{1,128}$/,
  wompiRecoveryState: { status: 'idle' },
  wompiReturnRecordHint: null,
  wompiReturnRecoveryPending: false,
  openRecoveredWompiCheckoutIfReady: options => { openModes.push(options); return true; },
  resetWompiButton: () => {},
  showToast: () => {},
});
for (const name of ['isVerifiableWompiReturnRecord', 'updateWompiPreviousPaymentButton', 'beginWompiReturnStatusCheck']) {
  vm.runInContext(extractFunction(html, name), previousPaymentContext);
}
vm.runInContext('updateWompiPreviousPaymentButton()', previousPaymentContext);
assert.equal(previousPaymentButton.hidden, false, 'Un retorno local válido debe ofrecerse después de recargar, sin abrirlo automáticamente');
vm.runInContext('beginWompiReturnStatusCheck()', previousPaymentContext);
assert.equal(previousPaymentContext.wompiRecoveryState.status, 'verification_required');
assert.equal(previousPaymentContext.wompiRecoveryState.readOnly, true);
assert.equal(previousPaymentContext.wompiReturnRecoveryPending, true);
assert.equal(previousPaymentButton.hidden, true);
assert.equal(openModes[0].phoneOnly, true, 'La acción manual abre solo verificación telefónica');

const returnStateMigration = readFileSync(new URL('../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261127125816_wompi_return_state_read_rpc.sql', import.meta.url), 'utf8');
assert.match(returnStateMigration, /LANGUAGE plpgsql\s+STABLE\s+SECURITY DEFINER/, 'El RPC de lectura conserva STABLE y SECURITY DEFINER');
const returnRpcBody = returnStateMigration.match(/CREATE FUNCTION public\.read_storefront_wompi_return_state[\s\S]*?AS \$function\$([\s\S]*?)\$function\$/)?.[1] ?? '';
assert.ok(returnRpcBody, 'Debe existir el cuerpo del RPC read-only');
const convertedTtlMigration = readFileSync(new URL('../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261214011005_sandbox_wompi_converted_reservation_original_ttl.sql', import.meta.url), 'utf8');
assert.ok(convertedTtlMigration.includes("WHEN upper(coalesce(ir.status,''))='CONVERTED'"), 'Las reservas convertidas deben validar el TTL original de la solicitud');
assert.ok(convertedTtlMigration.includes("v_request.expires_at-(ir.created_at+interval '10 minutes')"), 'La conversión debe contrastarse con el vencimiento original, no con una expiración posterior de la fila');
assert.ok(convertedTtlMigration.includes("THEN v_request.expires_at ELSE ir.expires_at END"), 'La respuesta read-only debe exponer la expiración original en reservas convertidas');
assert.ok(convertedTtlMigration.includes("ELSE ir.expires_at>ir.created_at+interval '10 minutes'+interval '1 second'"), 'Las reservas activas/no convertidas conservan el control estricto de 600 segundos');
assert.doesNotMatch(returnRpcBody, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i, 'El RPC de reconsulta no debe escribir en tablas');

const pendingPhoneGuardMigration = readFileSync(new URL('../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261128185840_sandbox_filter_pending_wompi_orders_by_phone_20261128.sql', import.meta.url), 'utf8');
assert.ok(pendingPhoneGuardMigration.includes("and upper(coalesce(o.payment_status, '')) = 'PENDING'"), 'El webhook solo debe ver órdenes realmente pendientes del mismo teléfono');
assert.ok(pendingPhoneGuardMigration.toLowerCase().includes('revoke all on function public.list_pending_wompi_orders_for_phone(text) from public'));
assert.ok(pendingPhoneGuardMigration.toLowerCase().includes('grant execute on function public.list_pending_wompi_orders_for_phone(text) to service_role'));

const oneTimeRecoveryMigration = readFileSync(new URL('../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261128185914_sandbox_recover_verified_approved_payment_once_20261128.sql', import.meta.url), 'utf8');
assert.ok(oneTimeRecoveryMigration.includes("processing_state='provider_verified'"), 'La recuperación exige prueba de Wompi verificada por servidor');
assert.ok(oneTimeRecoveryMigration.includes('v_reservation.expires_at<=v_inbox.provider_verified_at'), 'La reserva debe haber estado vigente cuando Wompi confirmó el pago');
assert.ok(oneTimeRecoveryMigration.includes('v_other_pending>0'), 'No debe recuperar si existe otra orden realmente pendiente del comprador');
assert.ok(oneTimeRecoveryMigration.includes("v_product.code<>'SBX-WOMPI-001'"), 'La recuperación debe estar limitada al producto Sandbox autorizado');
assert.ok(oneTimeRecoveryMigration.toLowerCase().includes('grant execute on function public.recover_storefront_wompi_approved_payment_once_sandbox() to service_role'));

console.log('PASS wompi_return_reload_policy_regression: pago vuelve con ID Wompi vinculado y conserva misma reserva; recarga genérica no restaura; TTL 600 s se mantiene.');

assert.match(html, /function finalizeVerifiedApprovedWompiPurchase\(record,data\)/, 'A fully verified APPROVED return must finish the customer checkout instead of leaving the phone-verification modal open.');
assert.ok(html.includes("String(data?.reservationState||'').toUpperCase()==='CONVERTED'"), 'The success UI must require the inventory reservation to be converted.');
assert.ok(html.includes("String(data?.lockStatus||'').toUpperCase()==='COMPLETED'"), 'The success UI must require a completed checkout lock.');
assert.ok(html.includes("data?.reconciliationRequired===false"), 'The success UI must require both payment and coupon reconciliation flags to be clear.');
assert.match(html, /if\(status==='APPROVED'&&finalizeVerifiedApprovedWompiPurchase\(record,data\)\)return data;/, 'A server-verified, fully reconciled payment must close recovery and return before ambiguous/pending messaging.');


// A fully reconciled approval must close the return gate and clear only the
// paid quantities/variants, preserving unrelated products and remaining units.
{
  const paidReference = 'JMRES-RETURN-APPROVED-1234567890';
  const paidRequest = { requestId, reference: paidReference, attemptReference, status: 'published' };
  const cartKey = 'sirevya:wompi:sandbox:v2:cart';
  const reservationKey = 'sirevya:wompi:sandbox:v2:reservation_reference';
  const pendingKey = 'sirevya:wompi:sandbox:v2:pending_reference';
  const localData = new Map([
    [cartKey, '[]'],
    [reservationKey, paidReference],
    [pendingKey, paidReference],
  ]);
  const localStorageMock = {
    getItem: key => localData.has(key) ? localData.get(key) : null,
    setItem: (key, value) => localData.set(key, String(value)),
    removeItem: key => localData.delete(key),
  };
  const paidCart = [
    { id: 'a', name: 'Producto A', qty: 2, color: 'Negro', size: 'Única' },
    { id: 'a', name: 'Producto A', qty: 1, color: 'Negro', size: 'XL' },
    { id: 'b', name: 'Producto B', qty: 1, color: '', size: '' },
    { id: 'c', name: 'Producto C', qty: 1, color: '', size: '' },
  ];
  let clearReferenceCalls = 0;
  let savedReservations = [];
  const updatedRecords = [];
  const approvedContext = vm.createContext({
    localStorage: localStorageMock,
    WOMPI_CART_KEY: cartKey,
    WOMPI_RESERVATION_REFERENCE_KEY: reservationKey,
    WOMPI_PENDING_REFERENCE_KEY: pendingKey,
    cart: paidCart.map(item => ({ ...item })),
    normalizeReservationItems: undefined,
    updateCartBadge() {},
    renderCart() {},
    getReservationRegistry: () => [{ reference: paidReference }, { reference: 'OTHER-RESERVATION' }],
    saveReservationRegistry: rows => { savedReservations = rows; },
    clearPendingWompiReference: () => { clearReferenceCalls += 1; },
    storeWompiCheckoutRequestRecord: row => updatedRecords.push(row),
    wompiReturnRecordHint: paidRequest,
    wompiReturnRecoveryPending: true,
    wompiRecoveryState: { status: 'APPROVED' },
    updateWompiPreviousPaymentButton() {},
    $: () => null,
    resetWompiButton() {},
    showToast() {},
    console: { warn() {} },
    Date, JSON, String, Number, Array, Math,
  });
  vm.runInContext(extractFunction(html, 'normalizeReservationItems'), approvedContext);
  vm.runInContext(extractFunction(html, 'finalizeVerifiedApprovedWompiPurchase'), approvedContext);
  approvedContext.paidRequest = paidRequest;
  approvedContext.incompleteApproval = {
    state: 'APPROVED', providerStatus: 'APPROVED', attemptStatus: 'APPROVED',
    orderStatus: 'APPROVED', lockStatus: 'COMPLETED', reservationState: 'CONVERTED',
    reconciliationRequired: true, reservationMatchesOrder: true,
    verifiedTransactionId: transactionId,
    reservationItems: [{ id: 'a', qty: 1, color: 'negro', size: 'unica' }],
  };
  assert.equal(vm.runInContext('finalizeVerifiedApprovedWompiPurchase(paidRequest,incompleteApproval)', approvedContext), false,
    'An approval with any reconciliation flag still set must not clear the cart or close the recovery gate.');
  assert.equal(approvedContext.cart.length, 4);
  assert.equal(clearReferenceCalls, 0);

  approvedContext.completeApproval = {
    state: 'APPROVED', providerStatus: 'APPROVED', attemptStatus: 'APPROVED',
    orderStatus: 'APPROVED', lockStatus: 'COMPLETED', reservationState: 'CONVERTED',
    reconciliationRequired: false, reservationMatchesOrder: true,
    verifiedTransactionId: transactionId,
    reservationItems: [
      { id: 'a', qty: 1, color: 'negro', size: 'unica' },
      { id: 'b', qty: 1, color: '', size: '' },
    ],
  };
  assert.equal(vm.runInContext('finalizeVerifiedApprovedWompiPurchase(paidRequest,completeApproval)', approvedContext), true);
  assert.deepEqual(
    Array.from(approvedContext.cart, item => [item.id, item.qty, item.color, item.size]),
    [['a', 1, 'Negro', 'Única'], ['a', 1, 'Negro', 'XL'], ['c', 1, '', '']],
    'Only paid quantities and matching variants should be removed; other products/variants remain.'
  );
  assert.deepEqual(JSON.parse(localData.get(cartKey)).map(item => item.id), ['a', 'a', 'c']);
  assert.equal(clearReferenceCalls, 1);
  assert.deepEqual(savedReservations.map(row => row.reference), ['OTHER-RESERVATION']);
  assert.equal(updatedRecords.at(-1).status, 'approved');
  assert.equal(approvedContext.wompiRecoveryState.status, 'idle');
}
