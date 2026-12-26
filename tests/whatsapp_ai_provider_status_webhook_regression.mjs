import assert from 'node:assert/strict';
import { chunkWhatsAppStatuses, extractWhatsAppMessages, extractWhatsAppStatuses } from '../supabase/functions/whatsapp-ai/webhook-core.mjs';

const nowSeconds = Math.floor(Date.now() / 1000);
const payload = {
  entry: [{ changes: [
    { value: { statuses: [
      { id: 'wamid.status-sent', recipient_id: '573000000001', status: 'sent', timestamp: String(nowSeconds - 4) },
      { id: 'wamid.status-delivered', recipient_id: '573000000002', status: 'delivered', timestamp: String(nowSeconds - 3) },
      { id: 'wamid.status-read', recipient_id: '573000000003', status: 'read', timestamp: String(nowSeconds - 2) },
      { id: 'wamid.status-failed', recipient_id: '573000000004', status: 'failed', timestamp: String(nowSeconds - 1), errors: [{ code: 131026, title: 'must not be persisted' }] },
      { id: 'wamid.status-read', recipient_id: '573000000003', status: 'read', timestamp: String(nowSeconds - 2) },
      { id: 'not-a-wamid', recipient_id: '573000000005', status: 'read', timestamp: String(nowSeconds) },
      { id: 'wamid.bad-recipient', recipient_id: 'contact-5', status: 'read', timestamp: String(nowSeconds) },
      { id: 'wamid.unknown-status', recipient_id: '573000000006', status: 'queued', timestamp: String(nowSeconds) },
      { id: 'wamid.bad-time', recipient_id: '573000000007', status: 'delivered', timestamp: 'soon' },
      { id: 'wamid.future-time', recipient_id: '573000000008', status: 'delivered', timestamp: String(nowSeconds + 3600) },
      null,
    ] } },
    { value: { messages: [
      { id: 'wamid.incoming', from: '573000000009', timestamp: String(nowSeconds), type: 'text', text: { body: 'mensaje sintético' } },
    ] } },
  ] }],
};

const statuses = extractWhatsAppStatuses(payload);
assert.equal(statuses.length, 4, 'solo conserva los cuatro estados válidos y deduplica el duplicado del mismo batch');
assert.deepEqual(statuses.map(item => item.providerStatus), ['sent','delivered','read','failed']);
assert.deepEqual(statuses.map(item => item.providerMessageId), [
  'wamid.status-sent','wamid.status-delivered','wamid.status-read','wamid.status-failed',
]);
assert.equal(statuses[3].errorCode, 'meta_131026', 'solo conserva un código numérico acotado, no título ni mensaje del proveedor');
assert.equal(Object.hasOwn(statuses[3], 'recipient_id'), false, 'el parser no devuelve el campo crudo con el nombre de Meta');
assert.equal(extractWhatsAppStatuses({ entry: [{ changes: [{ value: { messages: [{ id: 'wamid.incoming' }] } }] }] }).length, 0);

const bulkInput = Array.from({ length: 237 }, (_, index) => ({
  id: `wamid.bulk.${index}`,
  recipient_id: `573${String(index).padStart(9, '0')}`,
  status: 'delivered',
  timestamp: String(nowSeconds - 5),
}));
const bulkStatuses = extractWhatsAppStatuses({ entry: [{ changes: [{ value: { statuses: bulkInput } }] }] });
assert.equal(bulkStatuses.length, 237, 'no se truncan estados válidos después del elemento 100');
const statusBatches = chunkWhatsAppStatuses(bulkStatuses);
assert.deepEqual(statusBatches.map(batch => batch.length), [200, 37], 'cada RPC queda limitada a 200 recibos');
assert.deepEqual(statusBatches.flat().map(item => item.providerMessageId), bulkInput.map(item => item.id), 'todos los estados llegan una sola vez y en el mismo orden');
assert.equal(new Set(statusBatches.flat().map(item => item.providerMessageId)).size, 237);

const messages = extractWhatsAppMessages(payload);
assert.equal(messages.length, 1, 'el parser de mensajes entrantes permanece separado del parser de recibos');
assert.equal(messages[0].text, 'mensaje sintético');
assert.equal(extractWhatsAppMessages({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.status-read' }] } }] }] }).length, 0);

console.log('PASS whatsapp_ai_provider_status_webhook_regression: estados Meta acotados, deduplicados y validados; 237 recibos completos en lotes 200+37; entradas inválidas descartadas.');
