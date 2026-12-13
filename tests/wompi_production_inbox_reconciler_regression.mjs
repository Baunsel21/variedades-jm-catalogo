import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/wompi-production-reconciler/index.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../supabase/migrations/20261213193000_wompi_production_inbox_reconciler.sql", import.meta.url), "utf8");

assert.match(source, /verify_wompi_production_reconciler_scheduler_secret/);
assert.match(source, /claim_storefront_wompi_webhook_inbox_batch/);
assert.match(source, /action: "reconcile_verified_transaction"/);
assert.match(source, /functions\/v1\/wompi-webhook/);
assert.match(source, /environment: "prod"/);
assert.match(source, /processing_state: "processed"/);
assert.match(source, /ATTEMPT_PATTERN/);
assert.match(source, /checkout_request_id/);
assert.match(source, /result\?\.received === true/);
assert.doesNotMatch(source, /sandbox\.wompi\.co|WOMPI_PRIVATE_KEY_TEST|environment: "test"/,
  "Production reconciler must not touch Sandbox credentials or endpoints.");
assert.doesNotMatch(source, /rest\/v1\/orders|rest\/v1\/inventory_reservations|rest\/v1\/products/,
  "The worker delegates mutations to the existing guarded Production webhook.");
assert.match(migration, /environment='prod'/);
assert.match(migration, /FOR UPDATE SKIP LOCKED/);
assert.match(migration, /reconciliation_claimed_until=now\(\)\+interval '2 minutes'/);
assert.match(migration, /vault\.create_secret/);
assert.match(migration, /cron\.schedule/);
assert.match(migration, /wompi-production-inbox-reconciler/);
assert.match(migration, /x-wompi-scheduler-secret/);
assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.claim_storefront_wompi_webhook_inbox_batch\(integer\) TO service_role/);

console.log("wompi_production_inbox_reconciler_regression: PASS");
