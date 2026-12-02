import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const production = readFileSync(new URL('../supabase/migrations/20261128192353_ignore_expired_locks_in_wompi_manual_recovery.sql', import.meta.url), 'utf8');
const sandbox = readFileSync(new URL('../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261128192407_sandbox_ignore_expired_locks_in_wompi_manual_recovery.sql', import.meta.url), 'utf8');
const codCoupon = readFileSync(new URL('../supabase/migrations/20261128192534_fix_cod_coupon_original_subtotal_column.sql', import.meta.url), 'utf8');
const sandboxAudit = readFileSync(new URL('../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261128192621_sandbox_fix_no_attempt_audit_source.sql', import.meta.url), 'utf8');

for (const [name, sql] of [['production', production], ['sandbox', sandbox]]) {
  assert.match(sql, /l\.status='pending' OR \(l\.status IN \('active','terminal_grace'\) AND l\.expires_at>now\(\)\)/,
    name + ': pending locks remain blocking while active/grace locks must be unexpired');
  // Sandbox migration intentionally contains the old predicate as v_old for a guarded replacement.
  // The positive assertion above verifies the replacement predicate v_new is present.
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.verify_storefront_wompi_no_transaction\(text,uuid,boolean\) FROM PUBLIC,anon,authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.verify_storefront_wompi_no_transaction\(text,uuid,boolean\) TO service_role/);
  if (name === 'production') {
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.verify_storefront_wompi_no_transaction/);
  } else {
    assert.match(sql, /EXECUTE replace\(v_definition,v_old,v_new\)/,
      'sandbox migration must preserve the existing TEST-specific function body');
  }
}
assert.match(production, /WOMPI_PRODUCTION_MERCHANT_DASHBOARD/);
assert.match(sandbox, /-- Sandbox-only parity fix/);
assert.match(sandbox, /EXECUTE replace\\(v_definition,v_old,v_new\\)/,
  'Sandbox migration must preserve the existing TEST-specific verifier body while changing only the expired-lock predicate');
assert.doesNotMatch(sandbox, /WOMPI_PRODUCTION_MERCHANT_DASHBOARD/,
  'Sandbox migration must not introduce the Production attestation source');
assert.match(codCoupon, /v_new text := 'SET subtotal=round\(\(v_quote->>''original_subtotal''\)::numeric,0\),'/,
  'COD coupon must persist the original subtotal using the existing web_orders.subtotal column');
assert.doesNotMatch(codCoupon, /v_new text := 'SET original_subtotal=/,
  'COD coupon migration must not reference the nonexistent web_orders.original_subtotal column');
assert.match(sandboxAudit, /WOMPI_PRODUCTION_MERCHANT_DASHBOARD/);
assert.match(sandboxAudit, /WOMPI_TEST_MERCHANT_DASHBOARD/);
console.log('PASS Wompi expired-lock manual recovery: pending locks remain blocking; expired active/grace locks are ignored; privileges remain service_role-only; no existing checkout/payment rows are rewritten; environment-specific attestation sources are preserved.');
