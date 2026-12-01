import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const edge = readFileSync(new URL('../supabase/functions/wompi-create-checkout-sandbox/index.ts', import.meta.url), 'utf8');
const frontend = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');

const approvedStart = edge.indexOf('const sameCartApproved =');
assert.notEqual(approvedStart, -1, 'Sandbox checkout must retain the approved-cart guard');
const approvedEnd = edge.indexOf('const knownPaymentStatuses', approvedStart);
assert.ok(approvedEnd > approvedStart, 'approved-cart guard block must have a clear boundary');
const approvedBlock = edge.slice(approvedStart, approvedEnd);

assert.match(approvedBlock, /if\s*\(approvedReference\s*===\s*reference\)[\s\S]*?code:\s*"WOMPI_ALREADY_APPROVED"/,
  'the same already-paid reference must remain permanently blocked');
assert.match(approvedBlock, /code:\s*"WOMPI_NEW_ORDER_CONFIRMATION_REQUIRED"/,
  'a distinct new reference must start the frontend second-confirmation handshake');
assert.match(approvedBlock, /requiresNewReference:\s*true[\s\S]*?existingReference:\s*approvedReference[\s\S]*?quote,/,
  'the confirmation response must carry the approved reference and current server quote');
assert.match(approvedBlock, /userConfirmedSeparateOrder\s*&&\s*supersedesReference\s*===\s*approvedReference[\s\S]*?approvedReplacementAuthorized\s*=\s*true[\s\S]*?forceNewOrderAuthorized\s*=\s*true/,
  'the second click must authorize only the exact approved order it reviewed');

assert.match(frontend, /if\(data\?\.code===\s*'WOMPI_NEW_ORDER_CONFIRMATION_REQUIRED'\)/,
  'Sandbox UI must handle the server confirmation response');
assert.match(frontend, /wompiNewOrderConfirmationFingerprint\s*=\s*getWompiOrderSnapshotFingerprint/,
  'Sandbox UI must bind confirmation to the exact unchanged checkout snapshot');
assert.match(frontend, /wompiNewOrderConfirmationReference\s*=\s*oldReference/,
  'Sandbox UI must remember which approved order was reviewed');
assert.match(frontend, /payload\.confirm_new_order_after_terminal_mismatch\s*=\s*true/,
  'the second click must carry explicit confirmation');
assert.match(frontend, /payload\.supersedes_reference\s*=\s*supersededOrderReference/,
  'the second click must name the exact approved order being superseded');
assert.match(frontend, /const matchingRecord=confirmedSeparateOrder\|\|safeRenewalReference\?null:reservationState\.matchingRecord/,
  'a confirmed separate purchase must not reuse the old local reservation reference');

console.log('PASS wompi_sandbox_approved_repeat_purchase_regression: first response arms the explicit confirmation flow; second click references only the exact prior approval and forces a distinct order; same approved reference remains blocked.');
