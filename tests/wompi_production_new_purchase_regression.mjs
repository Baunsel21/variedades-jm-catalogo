import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const storefront = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const checkoutEdge = readFileSync(new URL('../supabase/functions/wompi-create-checkout/index.ts', import.meta.url), 'utf8');
const lockMigration = readFileSync(new URL('../supabase/migrations/20261109120000_storefront_coupons.sql', import.meta.url), 'utf8');

function extractFunction(source, name) {
  const marker = \`function \${name}(\`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, \`No se encontró \${marker}\`);
  const open = source.indexOf('{', source.indexOf(')', start));
  let depth = 0, quote = '', escaped = false;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '\`') { quote = ch; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  assert.fail(\`No se encontró el cierre de \${name}\`);
}

// A stored local attempt must not prevent the customer from opening a new,
// independent purchase. Only the transient recovery UI/state is dismissed.
let storageMutations = 0;
let resetCalls = 0;
const recoveryGate = { hidden: false, style: { display: 'flex' } };
const context = vm.createContext({
  hasWompiRecoveryRecord: () => true,
  wompiRecoveryBlocksPayment: () => true,
  wompiRecoveryState: {
    status: 'verification_required', reference: 'JMRES-OLD', requestId: 'old-request',
    attemptReference: 'SW-OLD', safeToRetry: false, safeToRenew: false,
  },
  wompiReturnRecordHint: { reference: 'JMRES-OLD' },
  wompiReturnSignalSeen: true,
  wompiRecoveryPhoneMemory: '3001234567',
  $: id => id === 'wompiRecoveryGate' ? recoveryGate : null,
  resetWompiButton: () => { resetCalls += 1; },
  localStorage: {
    setItem: () => { storageMutations += 1; },
    removeItem: () => { storageMutations += 1; },
  },
});
vm.runInContext(extractFunction(storefront, 'dismissWompiRecoveryForNewPurchase'), context);
assert.equal(context.dismissWompiRecoveryForNewPurchase(), true);
assert.equal(context.wompiRecoveryState.status, 'idle');
assert.equal(context.wompiRecoveryState.reference, '');
assert.equal(context.wompiReturnRecordHint, null);
assert.equal(context.wompiReturnSignalSeen, false);
assert.equal(context.wompiRecoveryPhoneMemory, '');
assert.equal(recoveryGate.hidden, true);
assert.equal(recoveryGate.style.display, 'none');
assert.equal(resetCalls, 1);
assert.equal(storageMutations, 0, 'No se borran referencias, historial local ni reservas del cliente.');

// A query already checking the provider is not interrupted by a new click.
context.wompiRecoveryState = { status: 'checking', reference: 'JMRES-CHECKING' };
recoveryGate.hidden = false;
recoveryGate.style.display = 'flex';
assert.equal(context.dismissWompiRecoveryForNewPurchase(), false);
assert.equal(context.wompiRecoveryState.status, 'checking');
assert.equal(recoveryGate.hidden, false);
assert.equal(resetCalls, 1);

// Buy-now and cart checkout must not open the phone-verification modal merely
// because an old local request record exists.
const detailBuy = extractFunction(storefront, 'detailBuyNow');
const sendCart = extractFunction(storefront, 'sendCart');
assert.ok(detailBuy.includes('dismissWompiRecoveryForNewPurchase()'));
assert.ok(sendCart.includes('dismissWompiRecoveryForNewPurchase()'));
assert.ok(!detailBuy.includes('hasWompiRecoveryRecord()||wompiRecoveryBlocksPayment()'));
assert.ok(!sendCart.includes('hasWompiRecoveryRecord()||wompiRecoveryBlocksPayment()'));

// Keep the actual payment guards: the server still rejects an unresolved
// Wompi transaction, an already-approved order, or a live phone/cart lock.
assert.ok(storefront.includes('if(wompiRecoveryBlocksPayment())'));
assert.ok(storefront.includes("if(hasWompiRecoveryRecord()&&selectedPayment()==='Contra entrega')"));
assert.ok(checkoutEdge.includes('list_pending_wompi_orders_for_phone'));
assert.ok(checkoutEdge.includes('WOMPI_TRANSACTION_PENDING'));
assert.ok(checkoutEdge.includes('WOMPI_ALREADY_APPROVED'));
assert.ok(checkoutEdge.includes('WOMPI_UNRESOLVED_RESERVATION'));
assert.ok(lockMigration.includes("l.status='pending'"));
assert.ok(lockMigration.includes("l.status='terminal_grace'"));
assert.ok(lockMigration.includes("l.status='active' AND l.expires_at>now()"));

console.log('PASS wompi_production_new_purchase_regression: el historial viejo ya no abre el modal ni bloquea una compra nueva; los controles transaccionales del servidor permanecen activos.');
