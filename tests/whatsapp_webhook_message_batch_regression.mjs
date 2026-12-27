import assert from 'node:assert/strict';
import { chunkWhatsAppInboxRecords, chunkWhatsAppStatuses, extractWhatsAppMessages, extractWhatsAppStatuses, isWhatsAppSenderValid, persistWhatsAppInboxBatches, persistWhatsAppWebhookBatches } from '../supabase/functions/whatsapp-ai/webhook-core.mjs';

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
assert.ok(failureGuard >= 0 && successAck > failureGuard, 'the handler source places its 503 guard before the success ACK');
console.log('PASS whatsapp_webhook_message_batch_regression: persistence helper handles partial failure and idempotent redelivery; handler source has 503 guard before ACK.');

const statusTimestamp = String(Math.floor(Date.now() / 1000) - 60);
const statusEvents = Array.from({ length: 401 }, (_, index) => ({
  id: `wamid.status-${index + 1}`,
  recipient_id: '573000000000',
  status: index % 2 ? 'delivered' : 'read',
  timestamp: statusTimestamp,
}));
const statusPayload = { entry: [{ changes: [{ value: { statuses: statusEvents } }] }] };
const extractedStatuses = extractWhatsAppStatuses(statusPayload);
assert.equal(extractedStatuses.length, 401, 'status receipts are extracted independently from inbound messages');
assert.deepEqual(chunkWhatsAppStatuses(extractedStatuses).map(batch => batch.length), [200, 200, 1], 'status RPC batches remain capped at 200, separate from inbound batches of 100');
const mixedPayload = { entry: [{ changes: [{ value: { messages: [messages[0]], statuses: [statusEvents[0]] } }] }] };
assert.equal(extractWhatsAppMessages(mixedPayload).length, 1);
assert.equal(extractWhatsAppStatuses(mixedPayload).length, 1, 'mixed webhook payload preserves both message and status paths');
const handlerWithStatuses = webhookSource.includes('extractWhatsAppStatuses(payload)')
  && webhookSource.includes("whatsapp_ai_record_provider_status_batch")
  && webhookSource.includes('chunkWhatsAppStatuses(statuses)');
assert.ok(handlerWithStatuses || webhookSource.includes('persistWhatsAppWebhookBatches'), 'handler retains the independent statuses[] RPC path');

assert.equal(isWhatsAppSenderValid('573000000000'), true, 'valid Colombian sender numbers pass the eligibility guard');
assert.equal(isWhatsAppSenderValid('1234567'), true, 'the minimum accepted digit length remains seven');
assert.equal(isWhatsAppSenderValid('573000000000x'), false, 'non-digit senders remain excluded');
assert.equal(isWhatsAppSenderValid('\\d1234567'), false, 'a literal backslash is not treated as a valid sender');

let statusOnlyRpcCalls = 0;
const statusOnly = await persistWhatsAppWebhookBatches({
  records: [],
  statuses: [extractedStatuses[0]],
  upsertInboxBatch: async () => { throw new Error('inbox must not be called without records'); },
  recordStatusBatch: async receipts => {
    statusOnlyRpcCalls += 1;
    assert.deepEqual(receipts, [{
      provider_message_id: extractedStatuses[0].providerMessageId,
      provider_status: extractedStatuses[0].providerStatus,
      provider_status_at: new Date(Number(statusTimestamp) * 1000).toISOString(),
      recipient_hash: 'synthetic-recipient-hash',
      error_code: null,
    }]);
    return { data: true, error: null };
  },
  hashRecipient: async recipient => recipient === '573000000000' ? 'synthetic-recipient-hash' : 'unexpected-recipient',
});
assert.deepEqual(statusOnly, { ok: true, completedStatusBatches: 1 }, 'a status-only/mixed payload still persists receipts when inbound filtering yields no rows');
assert.equal(statusOnlyRpcCalls, 1, 'the status RPC is reached even when records is empty');

const callOrder = [];
const mixedPersisted = await persistWhatsAppWebhookBatches({
  records: [{ provider_event_id: 'synthetic-inbound' }],
  statuses: [extractedStatuses[0]],
  upsertInboxBatch: async batch => { callOrder.push(`inbox:${batch.length}`); return { error: null }; },
  recordStatusBatch: async receipts => { callOrder.push(`statuses:${receipts.length}`); return { data: true, error: null }; },
  hashRecipient: async () => 'synthetic-recipient-hash',
});
assert.equal(mixedPersisted.ok, true, 'both event families persist in the same invocation');
assert.deepEqual(callOrder, ['inbox:1', 'statuses:1'], 'inbound batches remain first and status receipts follow independently');

let skippedStatusesAfterInboundFailure = 0;
const failedMixedPersisted = await persistWhatsAppWebhookBatches({
  records: [{ provider_event_id: 'synthetic-inbound-failure' }],
  statuses: [extractedStatuses[0]],
  upsertInboxBatch: async () => ({ error: new Error('synthetic persistence failure') }),
  recordStatusBatch: async () => { skippedStatusesAfterInboundFailure += 1; return { data: true, error: null }; },
  hashRecipient: async () => 'synthetic-recipient-hash',
});
assert.equal(failedMixedPersisted.ok, false, 'a partial inbound persistence failure is retryable');
assert.equal(failedMixedPersisted.stage, 'inbox');
assert.equal(skippedStatusesAfterInboundFailure, 0, 'failed inbound persistence never reaches a success ACK path');
const failureResponse = webhookSource.indexOf("if (!persisted.ok) return new Response('temporarily unavailable', { status: 503 });");
const successResponse = webhookSource.indexOf("return new Response('EVENT_RECEIVED', { status: 200 });", failureResponse);
assert.ok(failureResponse >= 0 && successResponse > failureResponse, 'handler converts any batch failure to 503 before the success ACK');
console.log('PASS whatsapp_webhook_message_batch_regression: valid senders, empty-inbound statuses, mixed persistence order, retries, and 100/200-record limits.');
