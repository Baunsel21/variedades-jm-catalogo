import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('../sandbox/admin-wompi-recovery.html', import.meta.url), 'utf8');
assert.match(html,/const PROJECT_ID = 'xfrxvpzmderenmudegqt'/);
assert.match(html,/const PROJECT_URL = 'https:\/\/xfrxvpzmderenmudegqt\.supabase\.co'/);
assert.doesNotMatch(html,/api\.sandbox\.payouts\.wompi\.co/);
assert.match(html,/Wompi solo se consultará si esos registros contienen un transaction_id/);
assert.match(html,/data\.state === 'UNKNOWN'/);
assert.match(html,/No se llamó a Wompi y la recuperación permanece bloqueada/);
assert.match(html,/Wompi devolvió HTTP 404/);
assert.match(html,/PROJECT_ID !== 'hnlbbtnfmbnbkcgegufa'/);
assert.match(html,/const AUTH_STORAGE_KEY = 'sirevya-sandbox-wompi-recovery-session'/);
assert.match(html,/persistSession:\s*true/);
assert.match(html,/autoRefreshToken:\s*true/);
assert.match(html,/storage:\s*window\.sessionStorage/);
assert.match(html,/storageKey:\s*AUTH_STORAGE_KEY/);
assert.match(html,/detectSessionInUrl:\s*false/);
assert.match(html,/const READ_FUNCTION = 'admin-wompi-transaction-read-sandbox'/);
assert.match(html,/const RECOVERY_FUNCTION = 'admin-wompi-exceptional-recovery-sandbox'/);
assert.match(html,/client\.rpc\('is_store_admin'\)/);
assert.match(html,/client\.functions\.invoke\(READ_FUNCTION/);
assert.match(html,/client\.functions\.invoke\(READ_FUNCTION, \{body:\{reference\}\}\)/);
assert.match(html,/client\.functions\.invoke\(RECOVERY_FUNCTION/);
assert.match(html,/verified\.state === 'APPROVED'/);
assert.match(html,/const verificationMatches = verified && verified\.transactionId === transaction && verified\.state === 'APPROVED'/);
assert.match(html,/confirm_exceptional_recovery:true/);
assert.match(html,/if \(busy\) return/);
assert.match(html,/recoverButton\.disabled = busy \|\| !validOrder \|\| !verificationMatches \|\| !confirmation\.checked/);
assert.match(html,/<input id="confirm" type="checkbox" required>/);
assert.match(html,/if \(!confirmation\.checked\) return setStatus\('Confirma la solicitud de recuperación\.'\)/);
assert.doesNotMatch(html,/\b(?:window\.)?confirm\s*\(/,'no native confirm dialog may block the recovery request');
const recoveryHandlerStart = html.indexOf("recoverButton.addEventListener('click'");
const confirmationGuard = html.indexOf("if (!confirmation.checked)", recoveryHandlerStart);
const recoveryInvoke = html.indexOf('client.functions.invoke(RECOVERY_FUNCTION', recoveryHandlerStart);
assert.ok(recoveryHandlerStart >= 0 && confirmationGuard > recoveryHandlerStart && recoveryInvoke > confirmationGuard,
  'the explicit checkbox guard must precede the recovery POST');
assert.ok(html.indexOf('client.functions.invoke(READ_FUNCTION') < recoveryInvoke,
  'read-only query must be a separate earlier step');
assert.doesNotMatch(html,/hnlbbtnfmbnbkcgegufa\.supabase\.co/);
assert.doesNotMatch(html,/wompi-create-checkout|wompi-webhook/);

// Execute the actual inline panel script with an isolated fake DOM/client: no network or data writes.
const script = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
  .map(match => match[1]).find(source => source.includes('const PROJECT_ID'));
assert.ok(script, 'panel inline script found');
const ids = ['status','loginPanel','actionPanel','verify','verifyByReference','recover','verificationPanel','verificationResult',
  'orderRef','txId','attemptRef','confirm','identity','login','logout','email','password',
  'manualOrderRef','manualAttemptRef','manualSupportRef','manualExactSearch','manualNoTransaction',
  'manualAttest','manualAttestationResult'];
const elements = new Map();
function element(id) {
  const listeners = new Map();
  const classes = new Set();
  return {
    id, value: '', checked: false, disabled: false, textContent: '',
    classList: {
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); },
    },
    addEventListener(type, callback) {
      const list = listeners.get(type) ?? [];
      list.push(callback);
      listeners.set(type, list);
    },
    async fire(type) {
      for (const callback of listeners.get(type) ?? []) await callback({ target: this });
    },
  };
}
for (const id of ids) elements.set(id, element(id));
const invoked = [];
const ORDER = 'SBX-' + 'A'.repeat(32);
const TX = 'SBXTX-SYNTH-1';
const REF = 'SW-' + 'B'.repeat(32);
const READ = 'admin-wompi-transaction-read-sandbox';
const RECOVERY = 'admin-wompi-exceptional-recovery-sandbox';
const MANUAL = 'admin-wompi-sandbox-recovery';
let referenceLookupData = { success: true, read_only: true, state: 'APPROVED', provider_lookup_performed: true,
  transaction: { id: TX, reference: REF, status: 'APPROVED', amount_in_cents: 200000, currency: 'COP' } };
const client = {
  auth: {
    async getSession() { return { data: { session: { access_token: 'synthetic-test-session' } }, error: null }; },
    onAuthStateChange() {},
    async signInWithPassword() { return { error: null }; },
    async signOut() { return { error: null }; },
  },
  async rpc(name) {
    assert.equal(name, 'is_store_admin');
    return { data: true, error: null };
  },
  functions: {
    async invoke(name, options) {
      invoked.push({ name, options });
      if (name === READ && options?.body?.reference) return { data: referenceLookupData, error: null };
      if (name === READ) return { data: { success: true, read_only: true, state: 'APPROVED',
        transaction: { id: TX } }, error: null };
      if (name === RECOVERY) return { data: { success: true, code: 'SBX_EXC_RECOVERED',
        alreadyProcessed: false, inventoryProcessed: true, providerStatus: 'APPROVED' }, error: null };
      if (name === MANUAL) return { data: { success: true, code: 'WOMPI_ADMIN_ATTESTATION_RECORDED',
        attestation_type: 'ADMIN_MANUAL_DASHBOARD_ATTESTATION', provider_response: false,
        project_id: 'xfrxvpzmderenmudegqt', environment: 'test', order_reference: ORDER,
        attempt_reference: 'SW-' + 'B'.repeat(32), wompi_reference: 'SW-' + 'B'.repeat(32),
        amount_in_cents: 200000, currency: 'COP', verified_at: '2026-12-02T11:00:00.000Z',
        retry_after: '2026-12-02T11:15:00.000Z', idempotent: false, order_preserved: true,
        reservation_released: false, payment_started: false }, error: null };
      throw new Error(`unexpected invoke: ${name}`);
    },
  },
};
const buttons = ['login','verify','verifyByReference','logout','recover','manualAttest'].map(id => elements.get(id));
const document = {
  getElementById(id) { return elements.get(id); },
  querySelectorAll(selector) { return selector === 'button' ? buttons : []; },
};
const noNativeConfirm = () => { throw new Error('native confirm must never be called'); };
const window = { supabase: { createClient() { return client; } }, sessionStorage: {}, confirm: noNativeConfirm };
runInNewContext(script, { window, document, URL, confirm: noNativeConfirm, Promise, console });
await new Promise(resolve => setImmediate(resolve));
assert.match(elements.get('identity').textContent,/Administrador autenticado/);

elements.get('attemptRef').value = REF;
await elements.get('attemptRef').fire('input');
assert.equal(elements.get('verifyByReference').disabled, false, 'a syntactically valid SW reference enables its read button');
await elements.get('verifyByReference').fire('click');
assert.deepEqual(invoked.map(item => item.name), [READ], 'reference lookup calls only the read-only function');
assert.deepEqual({ ...invoked[0].options.body }, { reference: REF });
assert.equal(elements.get('recover').disabled, true, 'even an APPROVED reference lookup cannot enable recovery');
assert.equal(elements.get('confirm').checked, false);
assert.equal(elements.get('txId').value, '', 'reference lookup does not silently populate the recovery transaction ID');
assert.match(elements.get('status').textContent,/no habilita recuperación/);
invoked.length = 0;

referenceLookupData = { success: false, read_only: true, state: 'UNKNOWN', code: 'TRANSACTION_ID_UNAVAILABLE',
  provider_lookup_performed: false, local_evidence: { attempt_status: 'INITIATED', transaction_id_present: false } };
elements.get('attemptRef').value = REF;
await elements.get('verifyByReference').fire('click');
assert.deepEqual(invoked.map(item => item.name), [READ], 'UNKNOWN resolution invokes only the local read-only function');
assert.equal(elements.get('recover').disabled, true, 'UNKNOWN never enables recovery');
assert.match(elements.get('status').textContent,/UNKNOWN/);
assert.match(elements.get('status').textContent,/No se llamó a Wompi/);
assert.match(elements.get('verificationResult').textContent,/"providerLookupPerformed": false/);
invoked.length = 0;

elements.get('orderRef').value = ORDER;
elements.get('txId').value = TX;
await elements.get('txId').fire('input');
await elements.get('verify').fire('click');
assert.deepEqual(invoked.map(item => item.name), [READ], 'verification uses the read-only function first');
assert.equal(elements.get('recover').disabled, true, 'recovery stays disabled until explicit checkbox confirmation');
await elements.get('recover').fire('click');
assert.deepEqual(invoked.map(item => item.name), [READ], 'unchecked confirmation must not invoke recovery POST');
assert.match(elements.get('status').textContent,/Confirma la solicitud de recuperación/);

elements.get('confirm').checked = true;
await elements.get('confirm').fire('change');
assert.equal(elements.get('recover').disabled, false, 'checked confirmation enables the separate recovery button');
await elements.get('recover').fire('click');
assert.deepEqual(invoked.map(item => item.name), [READ, RECOVERY], 'recovery POST occurs only after explicit confirmation');
assert.deepEqual({ ...invoked[1].options.body }, { transaction_id: TX, order_reference: ORDER, confirm_exceptional_recovery: true });
assert.equal(elements.get('recover').disabled, true, 'successful submission clears verification and confirmation');
await elements.get('recover').fire('click');
assert.equal(invoked.length, 2, 'a second click without fresh verification cannot submit again');

// Manual no-transaction attestation is a separate admin-only action with two
// explicit checks. Changing either reference invalidates both prior checks.
const manualOrder = ORDER;
const manualAttempt = 'SW-' + 'B'.repeat(32);
elements.get('manualOrderRef').value = manualOrder;
elements.get('manualAttemptRef').value = manualAttempt;
elements.get('manualSupportRef').value = 'SCRATCH-CASE-1';
await elements.get('manualOrderRef').fire('input');
await elements.get('manualAttemptRef').fire('input');
assert.equal(elements.get('manualExactSearch').checked, false);
assert.equal(elements.get('manualNoTransaction').checked, false);
assert.equal(elements.get('manualAttest').disabled, true);
elements.get('manualExactSearch').checked = true;
await elements.get('manualExactSearch').fire('change');
assert.equal(elements.get('manualAttest').disabled, true, 'both manual confirmations are required');
elements.get('manualNoTransaction').checked = true;
await elements.get('manualNoTransaction').fire('change');
assert.equal(elements.get('manualAttest').disabled, false);
await elements.get('manualAttest').fire('click');
assert.deepEqual(invoked.map(item => item.name), [READ, RECOVERY, MANUAL]);
assert.deepEqual({ ...invoked[2].options.body }, {
  order_reference: manualOrder,
  attempt_reference: manualAttempt,
  confirm_exact_search: true,
  confirm_no_transaction: true,
  support_reference: 'SCRATCH-CASE-1',
});
assert.equal(elements.get('manualAttestationResult').textContent.includes('"provider_response": false'), true);
assert.equal(elements.get('manualAttestationResult').textContent.includes('"payment_started": false'), true);
assert.match(elements.get('status').textContent,/Atestación manual registrada en Sandbox/);
elements.get('manualOrderRef').value = 'SBX-' + 'C'.repeat(32);
await elements.get('manualOrderRef').fire('input');
assert.equal(elements.get('manualExactSearch').checked, false);
assert.equal(elements.get('manualNoTransaction').checked, false);
assert.equal(elements.get('manualAttest').disabled, true);
await elements.get('manualAttest').fire('click');
assert.equal(invoked.length, 3, 'changing the order must invalidate confirmations and block a repeated manual attestation');

console.log('PASS sandbox_wompi_admin_panel_isolation_regression: strict Sandbox project, persistent session, admin-only UI, no native confirm, checkbox-gated approved recovery and separate two-confirmation no-transaction attestation.');
