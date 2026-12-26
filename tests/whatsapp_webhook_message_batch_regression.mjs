import assert from 'node:assert/strict';
import { chunkWhatsAppInboxRecords, extractWhatsAppMessages, persistWhatsAppInboxBatches } from '../supabase/functions/whatsapp-ai/webhook-core.mjs';

const messages = Array.from({ length: 237 }, (_, index) => ({
  id: `wamid.synthetic-${String(index + 1).padStart(4, '0')}`,
  from: '573000000000',
  timestamp: String(1_800_000_000 + index),
  type: 'text',
  text: { body: `mensaje sintético ${index + 1}` },
}));
const payload = {
  object: 'whatsapp_business_account',
  entry: [
    { changes: [{ value: { messages: messages.slice(0, 120) } }] },
    { changes: [{ value: { messages: messages.slice(120) } }] },
  ],
};

const extracted = extractWhatsAppMessages(payload);
assert.equal(extracted.length, 237, 'todos los mensajes válidos se conservan aunque superen 100');
assert.equal(extracted[0].providerEventId, messages[0].id);
assert.equal(extracted[236].providerEventId, messages[236].id);
assert.equal(extracted[236].text, 'mensaje sintético 237');

const withDuplicate = {
  entry: [{ changes: [{ value: { messages: [...messages.slice(0, 120), messages[0], ...messages.slice(120)] } }] }],
};
const deduplicated = extractWhatsAppMessages(withDuplicate);
assert.equal(deduplicated.length, 237, 'deduplicación por ID continúa funcionando sin truncar el lote');
assert.equal(new Set(deduplicated.map(message => message.providerEventId)).size, 237);

console.log('PASS whatsapp_webhook_message_batch_regression: 237 mensajes y deduplicación sin truncamiento.');

const records = Array.from({ length: 237 }, (_, index) => ({ provider_event_id: `event-${index + 1}` }));
const batches = chunkWhatsAppInboxRecords(records);
assert.deepEqual(batches.map(batch => batch.length), [100, 100, 37], 'los registros se envían en lotes acotados');
assert.deepEqual(batches.flat(), records, 'los lotes conservan todos los registros y su orden');
assert.deepEqual(chunkWhatsAppInboxRecords([], 100), []);
assert.deepEqual(chunkWhatsAppInboxRecords(records, 0).map(batch => batch.length), [100, 100, 37], 'tamaño inválido vuelve al límite seguro');

console.log('PASS whatsapp_webhook_message_batch_regression: 237 mensajes, deduplicación y upserts por lotes.');

// Simulate a partial database failure: the webhook must not ACK until every batch is durable.
const persistedRecords = Array.from({ length: 237 }, (_, index) => ({ provider_event_id: `retry-event-${index + 1}` }));
const durable = new Map();
let failSecondBatch = true;
let upsertCalls = 0;
const upsert = async batch => {
  upsertCalls += 1;
  if (failSecondBatch && batch[0].provider_event_id === 'retry-event-101') return { error: new Error('synthetic database failure') };
  for (const record of batch) {
    if (!durable.has(record.provider_event_id)) durable.set(record.provider_event_id, record);
  }
  return { error: null };
};
const partial = await persistWhatsAppInboxBatches(persistedRecords, upsert);
assert.deepEqual(partial, { ok: false, completedBatches: 1, failedBatchSize: 100 }, 'a failed later batch is reported as retryable, not successful');
assert.equal(durable.size, 100, 'the first accepted batch remains durable after a later failure');
assert.equal(upsertCalls, 2, 'the persistence loop stops at the first failed batch');

failSecondBatch = false;
const retried = await persistWhatsAppInboxBatches(persistedRecords, upsert);
assert.deepEqual(retried, { ok: true, completedBatches: 3, failedBatchSize: 0 });
assert.equal(durable.size, 237, 'redelivery fills the missing batches without duplicating the first accepted batch');
assert.equal(new Set(durable.keys()).size, 237, 'idempotent provider IDs remain unique after redelivery');
assert.equal(upsertCalls, 5, 'the retry replays all batches so an uncertain first write is safe');

const webhookSource = (await import('node:fs')).readFileSync(new URL('../supabase/functions/whatsapp-ai-webhook/index.ts', import.meta.url), 'utf8');
const failureGuard = webhookSource.indexOf("if (!persisted.ok) return new Response('temporarily unavailable', { status: 503 });");
const successAck = webhookSource.indexOf("return new Response('EVENT_RECEIVED', { status: 200 });", failureGuard);
assert.ok(failureGuard >= 0 && successAck > failureGuard, 'the handler returns 503 on partial persistence and only ACKs after the guard');
console.log('PASS whatsapp_webhook_message_batch_regression: partial failure returns retryable status; redelivery is idempotent and ACK follows complete persistence.');
