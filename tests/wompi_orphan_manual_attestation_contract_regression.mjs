import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(new URL('../supabase/migrations/20261214013000_wompi_attest_orphan_no_transaction_batch_v2.sql', import.meta.url), 'utf8');
const edge = readFileSync(new URL('../supabase/functions/admin-wompi-legacy-recovery/index.ts', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

const expected = [
  'SW-2814CA5CEB514C24A2183669A515BC69',
  'SW-0960DB1AA8E248C69CA3679143862038',
  'SW-135C8EE785944B7DA5EC5F0B09957F0B',
  'SW-043E6288A49F411BAC088155FFF47A7D',
];
for (const ref of expected) {
  assert.ok(migration.includes(ref), `migration must bind exact orphan ref ${ref}`);
  assert.ok(admin.includes(ref), `admin must expose manual review for exact orphan ref ${ref}`);
}
assert.match(migration, /CREATE OR REPLACE FUNCTION public\.attest_storefront_wompi_orphan_no_transaction_once_v2/);
assert.match(migration, /coalesce\(auth\.role\(\), ''\) <> 'service_role'/);
assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.attest_storefront_wompi_orphan_no_transaction_once_v2[^;]+TO service_role/i);
assert.match(migration, /REVOKE ALL ON FUNCTION public\.attest_storefront_wompi_orphan_no_transaction_once_v2[^;]+FROM PUBLIC, anon, authenticated, service_role/i);
assert.match(migration, /status='INITIATED'[\s\S]*transaction_id IS NULL/);
assert.match(migration, /upper\(status\)='EXPIRED'/);
assert.match(migration, /storefront_wompi_webhook_inbox/);
assert.match(migration, /reservation_released',false/);
assert.match(migration, /payment_started',false/);
assert.doesNotMatch(migration, /UPDATE public\.products|DELETE FROM public\.inventory_reservations|DELETE FROM public\.orders/i);
assert.match(edge, /attest_storefront_wompi_orphan_no_transaction_once_v2/);
assert.match(edge, /knownOrphanAttemptReferences\.has\(attemptReference\)/);
assert.match(admin, /REVISION MANUAL WOMPI PRODUCCION/);
assert.match(admin, /no consulta Wompi automáticamente/i);
console.log('PASS exact allowlisted manual Wompi orphan attestation contract: service-role only, expired reservation checks, inbox/order conflict guards, no stock or order mutation, and explicit merchant-dashboard confirmation.');
