import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 6)) throw new Error('Node 22.6+ is required for --experimental-strip-types');
if (process.env.WOMPI_APPROVED_GUARD_CHILD !== '1') {
  const child = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', fileURLToPath(import.meta.url)], {
    encoding: 'utf8', env: { ...process.env, WOMPI_APPROVED_GUARD_CHILD: '1' },
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(child.stderr || child.stdout || `approved-cart guard child exited ${child.status}`);
  process.stdout.write(child.stdout); process.stderr.write(child.stderr); process.exit(0);
}

const { decideApprovedCartGuard } = await import(
  new URL('../supabase/functions/_shared/wompi_checkout_approved_guard.ts', import.meta.url).href
);
const approved = { reference: 'JMRES-APPROVED-PRIOR-001', payment_status: 'APPROVED' };
const currentReference = 'JMRES-NEW-CART-001';

assert.deepEqual(decideApprovedCartGuard([], currentReference, ''), { kind: 'clear' });
assert.deepEqual(decideApprovedCartGuard([{ reference: 'PENDING-001', payment_status: 'PENDING' }], currentReference, ''), { kind: 'clear' });
assert.deepEqual(decideApprovedCartGuard([approved], currentReference, ''), {
  kind: 'confirmation_required', existingReference: approved.reference,
}, 'a second reference must not automatically create another payment for an approved matching cart');
assert.deepEqual(decideApprovedCartGuard([approved], currentReference, approved.reference), {
  kind: 'confirmed_new_purchase', existingReference: approved.reference,
}, 'a legitimate repeat purchase is allowed only after confirming the exact approved reference');
assert.deepEqual(decideApprovedCartGuard([approved], currentReference, 'JMRES-OTHER-APPROVED-999'), {
  kind: 'confirmation_required', existingReference: approved.reference,
}, 'confirmation for a different approval cannot bypass the guard');
assert.deepEqual(decideApprovedCartGuard([approved], approved.reference, approved.reference), {
  kind: 'already_approved', existingReference: approved.reference,
}, 'the same approved reference can never be charged again');
assert.deepEqual(decideApprovedCartGuard([{ payment_status: 'APPROVED' }], currentReference, ''), {
  kind: 'unverified', existingReference: '',
}, 'an approval with a missing reference fails closed');

console.log('PASS wompi_approved_cart_guard_regression: approval with a new reference is blocked automatically; explicit matching-reference confirmation permits a distinct legitimate purchase; wrong/missing references fail closed.');
