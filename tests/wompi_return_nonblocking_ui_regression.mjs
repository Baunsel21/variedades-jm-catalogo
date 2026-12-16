import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
assert.ok(html.includes('function deferWompiRecoveryUntilCheckout()'));
assert.ok(html.includes("status:'verification_required'"));
assert.ok(html.includes('resetWompiButton();'));

// Returning from Wompi must not open an automatic phone-recovery modal.
const pageshowStart=html.indexOf("window.addEventListener('pageshow',event=>{");
assert.notEqual(pageshowStart,-1);
const pageshowEnd=html.indexOf(String.fromCharCode(10)+'});',pageshowStart);
assert.notEqual(pageshowEnd,-1);
const pageshow=html.slice(pageshowStart,pageshowEnd);
assert.ok(!pageshow.includes('deferWompiRecoveryUntilCheckout()'));
assert.ok(!pageshow.includes('prepareWompiRecoveryGate()'));
assert.ok(pageshow.includes('Returning from Wompi must never force the customer through a second phone form'));

const dismissStart=html.indexOf('function dismissWompiRecoveryForNewPurchase(){');
const dismissEnd=html.indexOf(String.fromCharCode(10)+'}',dismissStart);
assert.ok(dismissStart>=0&&dismissEnd>dismissStart);
const dismiss=html.slice(dismissStart,dismissEnd);
assert.ok(dismiss.includes("state==='checking')return false"));
assert.ok(dismiss.includes("wompiRecoveryState={status:'idle'"));
assert.ok(dismiss.includes('gate.hidden=true'));

const detailStart=html.indexOf('function detailBuyNow(event){');
const detailEnd=html.indexOf(String.fromCharCode(10)+'function refreshDetailWhatsAppLink',detailStart);
assert.ok(detailStart>=0&&detailEnd>detailStart);
const detailBuy=html.slice(detailStart,detailEnd);
assert.ok(detailBuy.includes('dismissWompiRecoveryForNewPurchase()'));
assert.ok(!detailBuy.includes('hasWompiRecoveryRecord()||wompiRecoveryBlocksPayment()'));

const cartStart=html.indexOf('function sendCart(){');
const cartEnd=html.indexOf(String.fromCharCode(10)+'function openContact',cartStart);
assert.ok(cartStart>=0&&cartEnd>cartStart);
assert.ok(html.slice(cartStart,cartEnd).includes('dismissWompiRecoveryForNewPurchase()'));

const payStart=html.indexOf('async function payWithWompi(confirmedSnapshot){');
const payEnd=html.indexOf(String.fromCharCode(10)+'let contraEntregaInProgress',payStart);
assert.ok(payStart>=0&&payEnd>payStart);
assert.ok(html.slice(payStart,payEnd).includes('if(wompiRecoveryBlocksPayment())'));

// Two visible online choices use the same Wompi payment method; COD remains third.
assert.ok(html.includes('value="Wompi" checked'));
assert.ok(html.includes('<b>Pagos en línea</b>'));
assert.ok(html.includes('value="PSE"'));
assert.ok(html.includes('<b>Pago PSE</b>'));
assert.ok(html.includes('value="Contra entrega"'));
assert.ok(html.includes("payment:selectedMethod==='Contra entrega'?'Contra entrega':'Wompi'"));

assert.ok(html.includes("WOMPI_APPROVED_ORDER_CONFIRMATION_REQUIRED'&&preparationAttempt===0"));
assert.ok(html.includes('confirmedNewPurchaseAfterApproval=true;approvedReferenceToConfirm=approvedReference'));
assert.ok(html.includes('payload.confirm_new_order_after_approved_reference=approvedReferenceToConfirm'));

// Product detail pull-down refresh.
assert.ok(html.includes('function productDetailPullStart(event)'));
assert.ok(html.includes('dy>=105)productDetailPullTriggered=true'));
assert.ok(html.includes('window.location.reload()'));

// Silently verify the previous payment with the normal checkout phone, and
// preserve the customer's current new cart while finalizing the previous order.
assert.ok(html.includes('async function recoverWompiCheckoutState(options={})'));
assert.ok(html.includes('const silent=options?.silent===true'));
assert.ok(html.includes("recoverWompiCheckoutState({silent:true,phone:$('customerPhone')?.value||'',items:checkoutItems})"));
assert.ok(html.includes('finalizeVerifiedApprovedWompiPurchase(record,data,{preserveCurrentCart:silent,silent})'));
assert.ok(html.includes('reservationMatchesCurrent=!silent||reservationItemsMatch(data.reservationItems'));
assert.ok(html.includes('No pudimos confirmar que el pago anterior haya terminado'));

console.log('PASS wompi_return_nonblocking_ui_regression');

// Keep the integrated Wompi return regression in the same validation run as checkout quote fixtures.
