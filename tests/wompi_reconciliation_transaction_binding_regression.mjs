import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync('supabase/migrations/20261224133000_wompi_reconciliation_transaction_binding.sql','utf8');
const regression = fs.readFileSync('tests/coupons_regression.sql','utf8');

assert.ok(migration.includes('FOR UPDATE'));
assert.ok(migration.includes("nullif(btrim(o.transaction_id),'')"));
assert.ok(migration.includes('transaction_link_conflict'));
assert.ok(migration.includes("WHEN o.transaction_id IS NULL OR btrim(o.transaction_id)='' THEN v_transaction_id"));
assert.ok(migration.includes('REVOKE ALL ON FUNCTION public.mark_storefront_wompi_reconciliation(text,text) FROM PUBLIC,anon,authenticated'));
assert.ok(migration.includes('GRANT EXECUTE ON FUNCTION public.mark_storefront_wompi_reconciliation(text,text) TO service_role'));
assert.ok(regression.includes('TX-NEW-'));
assert.ok(regression.includes('TX-CONFLICT-'));
assert.ok(regression.includes('transaction_link_conflict'));
console.log('PASS Wompi reconciliation transaction binding');
