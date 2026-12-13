import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../supabase/functions/wompi-webhook/index.ts', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../supabase/migrations/20261213182000_wompi_production_webhook_event_inbox.sql', import.meta.url), 'utf8');

assert.match(migration, /CREATE TABLE public\.storefront_wompi_webhook_inbox/);
assert.match(migration, /environment = 'prod'/);
assert.match(migration, /processing_state IN \('captured','bound','provider_verified','retryable','review','ignored','processed'\)/);
assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
assert.match(migration, /REVOKE ALL ON TABLE public\.storefront_wompi_webhook_inbox FROM PUBLIC, anon, authenticated, service_role/);
assert.match(migration, /GRANT SELECT, INSERT, UPDATE ON TABLE public\.storefront_wompi_webhook_inbox TO service_role/);
assert.doesNotMatch(migration, /customer_phone|customer_email|card_number|cvc|full_name/i,
  'the durable event inbox must not store customer/card PII');

const capture = source.indexOf('eventInboxKey = await captureSignedWompiEvent(');
const checksum = source.indexOf('if (calculatedChecksum.toLowerCase() !== String(receivedChecksum).trim().toLowerCase())');
const providerLookup = source.indexOf('const wompiBaseUrl = "https://production.wompi.co/v1"');
assert.ok(checksum >= 0 && capture > checksum && providerLookup > capture,
  'persist only after checksum verification, and before the authenticated Wompi lookup');
assert.match(source, /const internalReconciliation = event\?\.action === "reconcile_verified_transaction"/);
assert.match(source, /if \(!internalReconciliation\)\s*\{[\s\S]*?captureSignedWompiEvent/,
  'internal reconciliation snapshots must not be mistaken for incoming provider events');
assert.match(source, /Prefer: "resolution=ignore-duplicates,return=minimal"/);
assert.match(source, /processing_state: "captured"/);
assert.match(source, /processing_state: "provider_verified"/);
assert.match(source, /processing_state: "bound"/);
assert.match(source, /processing_state: "retryable"/);
assert.match(source, /processing_state: "review"/);
assert.match(source, /async function markWompiWebhookInboxProcessed/);

const ackCalls = (source.match(/markWompiWebhookInboxProcessed\(supabaseUrl, serviceRoleKey, eventInboxKey\)/g) || []).length;
assert.ok(ackCalls >= 8, 'every successful/idempotent provider-event path must confirm durable closure');
assert.match(source, /El pedido se procesó, pero el cierre durable del evento no pudo confirmarse/);
assert.match(source, /El pedido ya está aprobado, pero el evento no pudo cerrarse durablemente/);
assert.match(source, /La aprobación quedó en conciliación, pero no se pudo cerrar el evento durablemente/);

console.log('wompi_production_webhook_inbox_regression: PASS');
