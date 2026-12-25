import assert from 'node:assert/strict';
import fs from 'node:fs';
import { constantTimeEqual, extractWhatsAppMessages, parseMetaSignature } from '../supabase/functions/whatsapp-ai/webhook-core.mjs';

const webhook = fs.readFileSync(new URL('../supabase/functions/whatsapp-ai-webhook/index.ts', import.meta.url), 'utf8');
const worker = fs.readFileSync(new URL('../supabase/functions/whatsapp-ai-worker/index.ts', import.meta.url), 'utf8');
const migration = fs.readFileSync(new URL('../supabase/migrations/20261225010000_whatsapp_ai_inbox_outbox_base.sql', import.meta.url), 'utf8');
const detailsMigration = fs.readFileSync(new URL('../supabase/migrations/20261225010500_whatsapp_public_product_details.sql', import.meta.url), 'utf8');
const cryptoSource = fs.readFileSync(new URL('../supabase/functions/_shared/whatsapp-crypto.ts', import.meta.url), 'utf8');
const provider = fs.readFileSync(new URL('../supabase/functions/whatsapp-ai/provider.mjs', import.meta.url), 'utf8');
const recommendation = fs.readFileSync(new URL('../supabase/functions/whatsapp-ai/recommendation.mjs', import.meta.url), 'utf8');

const webhookPayload = {
  entry: [{ changes: [
    { value: { messages: [
      { id: 'wamid.A1', from: '573025469983', timestamp: '1798221600', type: 'text', text: { body: '¿Tienen talla M?' } },
      { id: 'wamid.A2', from: '573025469983', timestamp: '1798221601', type: 'interactive', interactive: { button_reply: { id: 'size_m', title: 'Talla M' } } },
    ] } },
    { value: { messages: [
      { id: 'wamid.A1', from: '573025469983', timestamp: '1798221600', type: 'text', text: { body: 'duplicate retry' } },
    ] } },
  ] }],
};
const extracted = extractWhatsAppMessages(webhookPayload);
assert.equal(extracted.length, 2, 'cada mensaje del batch conserva su ID y el duplicado dentro del batch se descarta');
assert.deepEqual(extracted.map(item => item.providerEventId), ['wamid.A1','wamid.A2']);
assert.equal(extracted[0].text, '¿Tienen talla M?');
assert.equal(extracted[1].text, 'Talla M');
assert.equal(extracted[1].selectedId, 'size_m');
assert.deepEqual(extractWhatsAppMessages({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.status' }] } }] }] }), [], 'eventos de estado sin mensaje entrante se omiten');
assert.equal(extractWhatsAppMessages({ entry: [{ changes: [{ value: { messages: [{ from: '573000000000', text: { body: 'sin id' } }] } }] }] }).length, 0);

assert.equal(constantTimeEqual(new Uint8Array([1,2,3]), new Uint8Array([1,2,3])), true);
assert.equal(constantTimeEqual(new Uint8Array([1,2,3]), new Uint8Array([1,2,4])), false);
assert.equal(parseMetaSignature(`sha256=${'a'.repeat(64)}`).length, 32);
assert.equal(parseMetaSignature('sha256=bad'), null);

for (const source of [webhook, worker]) {
  assert.doesNotMatch(source, /create_contra_delivery_order|reserve_inventory|inventory_reservations|create_order|wompi-create-checkout/i, 'no crear pedidos, reservas ni pagos');
  assert.doesNotMatch(source, /console\.(?:log|error|warn)\([^\n]*(?:sender|payload|message|phone|recipient)/i, 'no registrar contenido ni identificadores personales');
}
assert.match(webhook, /x-hub-signature-256/);
assert.match(webhook, /WHATSAPP_APP_SECRET/);
assert.match(webhook, /WHATSAPP_DATA_ENCRYPTION_KEY/);
assert.match(webhook, /WHATSAPP_PSEUDONYM_KEY/);
assert.match(webhook, /onConflict: 'provider_event_id'/);
assert.match(migration, /provider_event_id text NOT NULL UNIQUE/i);
assert.match(migration, /SKIP LOCKED/i);
assert.match(migration, /attempts>=8/);
assert.match(migration, /quarantined/);
assert.match(migration, /payload='\{\}'::jsonb/);
assert.match(migration, /whatsapp_ai_purge_expired/);
assert.match(migration, /whatsapp_ai_inbox_retention_idx ON public\.whatsapp_ai_inbox\(created_at,id\)/i);
assert.match(migration, /whatsapp_ai_outbox_expiry_idx ON public\.whatsapp_ai_outbox\(expires_at,id\)/i);
assert.match(migration, /SELECT id FROM public\.whatsapp_ai_inbox\s+WHERE created_at < now\(\)-interval '7 days'/i, 'la retención elimina cualquier estado viejo de la inbox');
assert.doesNotMatch(migration, /status IN \('processed','quarantined'\) AND created_at < now\(\)-interval '7 days'/i);
assert.match(migration, /SELECT id FROM public\.whatsapp_ai_outbox\s+WHERE expires_at <= now\(\)/i, 'la retención elimina outbox expiradas, incluso pendientes o en retry');
assert.doesNotMatch(migration, /status IN \('sent','quarantined'\) AND created_at < now\(\)-interval '30 days'/i);
assert.match(migration, /no configura scheduler/i, 'la purga no se presenta como programada');
assert.match(migration, /REVOKE ALL ON public\.whatsapp_ai_inbox[\s\S]*FROM PUBLIC, anon, authenticated/);
assert.match(worker, /whatsapp_ai_claim_inbox/);
assert.match(worker, /get_public_catalog/);
assert.match(worker, /get_public_product_details_for_product/);
assert.match(worker, /WHATSAPP_WORKER_TOKEN/);
assert.match(worker, /WHATSAPP_AI_ENABLED/);
assert.match(worker, /if \(!originalTime \|\| expiresAt <= Date\.now\(\)\)/, 'timestamp inválido o expirado no habilita un envío dentro de la ventana de atención');
assert.match(worker, /whatsapp_ai_finish_inbox[\s\S]{0,160}finished !== true/, 'un finish_inbox false no se marca como procesado');
assert.match(worker, /createJsonModelProvider/);
assert.match(worker, /validateWhatsAppRecommendationOutput/);
assert.match(worker, /model: recommendationProvider\.enabled \? 'enabled' : 'disabled'/);
assert.match(provider, /api\.openai\.com\/v1\/responses/);
assert.match(provider, /api\.anthropic\.com\/v1\/messages/);
assert.match(provider, /store: false/);
assert.match(provider, /timeout_unknown_outcome/);
assert.match(recommendation, /additionalProperties: false/);
assert.match(recommendation, /containsSensitiveText/);
assert.doesNotMatch(recommendation, /reply\s*:/, 'El modelo no produce texto libre que pueda inventar precios o condiciones.');
assert.doesNotMatch(worker, /api\.openai\.com|generativelanguage\.googleapis\.com|api\.anthropic\.com|graph\.facebook\.com/);
assert.match(detailsMigration, /get_public_product_details_for_product/);
assert.match(detailsMigration, /c\.quantity>0/);
assert.match(cryptoSource, /AES-GCM/);
assert.match(cryptoSource, /difference \|= a\[index\] \^ b\[index\]/);
console.log('PASS whatsapp_ai_integration_contract_regression: IDs por mensaje, duplicados, firma, cifrado, dedupe/outbox, permisos, detalles y cero conexiones externas.');
