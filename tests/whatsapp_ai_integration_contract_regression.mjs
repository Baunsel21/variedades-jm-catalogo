import assert from 'node:assert/strict';
import fs from 'node:fs';
import { constantTimeEqual, extractWhatsAppMessages, parseMetaSignature } from '../supabase/functions/whatsapp-ai/webhook-core.mjs';

const webhook = fs.readFileSync(new URL('../supabase/functions/whatsapp-ai-webhook/index.ts', import.meta.url), 'utf8');
const webhookCore = fs.readFileSync(new URL('../supabase/functions/whatsapp-ai/webhook-core.mjs', import.meta.url), 'utf8');
const worker = fs.readFileSync(new URL('../supabase/functions/whatsapp-ai-worker/index.ts', import.meta.url), 'utf8');
const sender = fs.readFileSync(new URL('../supabase/functions/whatsapp-ai-dispatcher/index.ts', import.meta.url), 'utf8');
const migration = fs.readFileSync(new URL('../supabase/migrations/20261227025830_20261225010000_whatsapp_ai_inbox_outbox_base.sql', import.meta.url), 'utf8');
const senderLeaseMigration = fs.readFileSync(new URL('../supabase/migrations/20261227025846_20261225012500_whatsapp_sender_hash_processing_lease.sql', import.meta.url), 'utf8');
const senderFencingMigration = fs.readFileSync(new URL('../supabase/migrations/20261227025851_20261225021000_whatsapp_sender_lease_fencing.sql', import.meta.url), 'utf8');
const detailsMigration = fs.readFileSync(new URL('../supabase/migrations/20261227031747_whatsapp_public_product_details_guarded.sql', import.meta.url), 'utf8');
const statusMigration = fs.readFileSync(new URL('../supabase/migrations/20261227025854_20261226090000_whatsapp_provider_status_receipts.sql', import.meta.url), 'utf8');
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
assert.match(webhook, /readWhatsAppRequestBodyLimited\(request\)/, 'el body se limita durante lectura streaming');
assert.doesNotMatch(webhook, /request\.text\(\)/, 'el webhook no acumula el body completo con text()');
assert.match(webhook, /WHATSAPP_DATA_ENCRYPTION_KEY/);
assert.match(webhook, /WHATSAPP_PSEUDONYM_KEY/);
assert.match(webhook, /onConflict: 'provider_event_id'/);
assert.match(webhook, /extractWhatsAppStatuses\(payload\)/, 'el webhook extrae también los recibos Meta');
assert.match(webhook, /persistWhatsAppWebhookBatches\(/, 'el handler delega el recorrido durable a un único helper común');
assert.match(webhookCore, /for \(const statusBatch of chunkWhatsAppStatuses\(statuses\)\)/, 'el helper común recorre todos los recibos en lotes acotados');
assert.match(webhook, /whatsapp_ai_record_provider_status_batch/, 'el webhook persiste estados mediante RPC batch, no DML REST');
assert.doesNotMatch(webhook, /rpc\('whatsapp_ai_record_provider_status'/, 'el handler ya no genera una llamada RPC por cada estado');
assert.match(statusMigration, /whatsapp_ai_provider_status_receipts/);
assert.match(statusMigration, /UNIQUE \(provider_message_id,recipient_hash,provider_status,provider_status_at\)/);
assert.match(statusMigration, /ALTER TABLE public\.whatsapp_ai_provider_status_receipts ENABLE ROW LEVEL SECURITY/);
assert.match(statusMigration, /REVOKE ALL ON public\.whatsapp_ai_provider_status_receipts FROM PUBLIC,anon,authenticated,service_role/);
assert.match(statusMigration, /GRANT EXECUTE ON FUNCTION public\.whatsapp_ai_record_provider_status[\s\S]*TO service_role/);
assert.match(statusMigration, /CREATE FUNCTION public\.whatsapp_ai_record_provider_status_batch\(p_receipts jsonb\)/);
assert.match(statusMigration, /IF v_count<1 OR v_count>200 THEN RETURN false/,
  'la RPC batch valida el límite sin truncar recibos');
assert.match(statusMigration, /whatsapp_ai_record_provider_status_batch\(jsonb\)[\s\S]*TO service_role/,
  'solo service_role tiene EXECUTE sobre la RPC batch');
assert.match(statusMigration, /v_current_rank:=CASE v_current_status WHEN 'accepted' THEN 1 WHEN 'failed' THEN 2 WHEN 'delivered' THEN 3 WHEN 'read' THEN 4/,
  'los recibos tardíos no degradan una evidencia superior');
assert.match(statusMigration, /provider_error_at/,
  'el timestamp propio del código impide que un fallo tardío reemplace el código más reciente');
assert.match(statusMigration, /whatsapp_ai_outbox_apply_status_receipts_after_accept/,
  'un recibo que llega antes del registro del wamid queda aplicado al aceptar');
assert.match(statusMigration, /pg_advisory_xact_lock\(pg_catalog\.hashtextextended\(p_provider_message_id,0\)\)/,
  'el recibo se serializa con el guardado concurrente del wamid');
assert.match(statusMigration, /BEFORE UPDATE OF provider_message_id[\s\S]*?whatsapp_ai_outbox_lock_provider_status_message_id/,
  'la aceptación toma el mismo cerrojo transaccional antes de asociar el wamid');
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
assert.match(worker, /whatsapp_ai_renew_sender_lease/);
assert.match(worker, /whatsapp_ai_release_sender_lease/);
assert.match(worker, /p_lease_seconds: 1800/);
assert.match(worker, /get_public_catalog/);
assert.match(worker, /get_public_storefront_product_combos_v2/);
assert.match(worker, /intent === 'promotion' && catalogAvailable/, 'promociones solo consultan la RPC pública cuando el catálogo pudo leerse');
assert.match(worker, /get_public_product_details_for_product/);
assert.match(worker, /WHATSAPP_WORKER_TOKEN/);
assert.match(worker, /WHATSAPP_AI_ENABLED/);
assert.ok(worker.includes('const isWithinServiceWindow = !!originalTime && expiresAt > Date.now();'),
  'solo una marca de tiempo válida y menor de 24 horas abre la ventana de respuesta');
const consentAndExpiryStart = worker.indexOf('const optOutSource = detectWhatsAppOptOutRequest(text);');
const expiryGate = worker.indexOf('if (!isWithinServiceWindow)', consentAndExpiryStart);
const ordinaryMessageStart = worker.indexOf('const messageType =', expiryGate);
assert.ok(consentAndExpiryStart >= 0 && expiryGate > consentAndExpiryStart && ordinaryMessageStart > expiryGate,
  'STOP/BAJA se registra antes del control de 24 horas, y los mensajes ordinarios se bloquean antes de procesarse');
const consentHandling = worker.slice(consentAndExpiryStart, expiryGate);
assert.ok(consentHandling.includes('if (isWithinServiceWindow) {')
  && consentHandling.includes('allow_opt_out_confirmation: true'),
  'una confirmación STOP solo se prepara dentro de la ventana válida de atención');
const expiryHandling = worker.slice(expiryGate, ordinaryMessageStart);
assert.ok(expiryHandling.includes('whatsapp_ai_retry_inbox')
  && expiryHandling.includes('p_quarantine: true')
  && expiryHandling.includes('quarantined++')
  && expiryHandling.includes('continue;'),
  'un mensaje ordinario con hora inválida o vencida se pone en cuarentena y no llega al catálogo, IA ni outbox');
assert.match(worker, /whatsapp_ai_complete_inbox[\s\S]{0,300}finished !== true/, 'un complete atómico falso no se marca como procesado');
assert.match(worker, /setInterval\(/);
assert.match(worker, /\},\s*15_000\)/, 'el worker renueva el lease durante procesamiento prolongado');
assert.doesNotMatch(worker, /supabase\.from\('whatsapp_ai_(?:conversations|outbox|human_handoff_queue)'\)\.(?:upsert|insert)/,
  'el worker no escribe conversaciones, outbox o handoff por REST sin fencing');
assert.match(worker, /createJsonModelProvider/);
assert.match(worker, /validateWhatsAppRecommendationOutput/);
assert.match(worker, /buildWhatsAppRecommendationRequest\(\{ state, candidates \}\)/);
assert.match(worker, /recommendationProvider\.generateStructured\(aiRequest\)/);
assert.doesNotMatch(worker, /recommendationProvider\.generateStructured\(\s*\{[^}]*message\s*:/s,
  'el worker no entrega el mensaje del cliente directamente al adaptador');
assert.match(worker, /model: recommendationProvider\.enabled \? 'enabled' : 'disabled'/);
assert.match(provider, /api\.openai\.com\/v1\/responses/);
assert.match(provider, /api\.anthropic\.com\/v1\/messages/);
assert.match(provider, /store: false/);
assert.match(provider, /timeout_unknown_outcome/);
assert.match(recommendation, /additionalProperties: false/);
assert.match(recommendation, /ALLOWED_INTENTS/);
assert.doesNotMatch(recommendation, /containsSensitiveText|customer_message/,
  'el modelo no recibe texto libre del cliente ni depende de regex de detección de PII');
assert.match(recommendation, /contexto estructurado permitido y el catálogo público/);
assert.doesNotMatch(recommendation, /reply\s*:/, 'El modelo no produce texto libre que pueda inventar precios o condiciones.');
assert.match(senderLeaseMigration, /ON CONFLICT \(sender_hash\) DO UPDATE/);
assert.match(senderLeaseMigration, /current_lease\.lease_until <= clock_timestamp\(\)/);
assert.match(senderLeaseMigration, /least\(greatest\(coalesce\(p_lease_seconds,1800\),120\),1800\)/i,
  'la lease persistente tiene duración mínima superior a 60 s y máximo acotado');
assert.match(senderLeaseMigration, /whatsapp_ai_renew_sender_lease/);
assert.match(senderLeaseMigration, /whatsapp_ai_release_sender_lease/);
assert.match(senderFencingMigration, /DROP FUNCTION IF EXISTS public\.whatsapp_ai_finish_inbox\(bigint,text\)/);
assert.match(senderFencingMigration, /DROP FUNCTION IF EXISTS public\.whatsapp_ai_retry_inbox\(bigint,integer,boolean\)/);
assert.match(senderFencingMigration, /CREATE FUNCTION public\.whatsapp_ai_complete_inbox/);
assert.match(senderFencingMigration, /FOR UPDATE OF i,lease/);
assert.match(senderFencingMigration, /REVOKE INSERT, UPDATE, DELETE ON TABLE public\.whatsapp_ai_conversations FROM service_role/);
assert.match(senderFencingMigration, /REVOKE INSERT, UPDATE, DELETE ON TABLE public\.whatsapp_ai_outbox FROM service_role/);
assert.match(senderFencingMigration, /GRANT EXECUTE ON FUNCTION public\.whatsapp_ai_renew_sender_lease[\s\S]*TO service_role/);
assert.match(senderLeaseMigration, /ON DELETE RESTRICT/);
assert.match(senderLeaseMigration, /interval '30 days'/, 'sender_hash se conserva con TTL de 30 días tras inactividad');
assert.match(senderLeaseMigration, /PERFORM public\.whatsapp_ai_purge_sender_leases/, 'la recuperación se ejecuta al reclamar inbox, sin scheduler');
assert.match(senderLeaseMigration, /REVOKE INSERT, UPDATE, DELETE ON public\.whatsapp_ai_sender_leases FROM service_role/);
const outboxMigration = fs.readFileSync(new URL('../supabase/migrations/20261227025836_20261225012000_whatsapp_ai_handoff_dispatch.sql', import.meta.url), 'utf8');
assert.match(outboxMigration, /lease_token uuid/);
assert.match(outboxMigration, /whatsapp_ai_claim_outbox_fenced/);
assert.match(outboxMigration, /whatsapp_ai_claim_outbox\(p_limit integer[\s\S]*?RETURN;/,
  'la RPC legacy de claim no entrega filas a dispatchers sin token');
assert.match(outboxMigration, /whatsapp_ai_renew_outbox/);
assert.match(outboxMigration, /whatsapp_ai_begin_outbox_send/);
assert.match(outboxMigration, /provider_status='sending'/);
assert.match(outboxMigration, /legacy_processing_outcome_unknown/);
assert.match(outboxMigration, /RETURN false;/, 'las firmas legacy de finalización permanecen fail-closed');
assert.match(sender, /whatsapp_ai_renew_outbox/);
assert.match(sender, /whatsapp_ai_begin_outbox_send/);
assert.match(sender, /p_lease_token: lease\.token/);
assert.match(sender, /\}, 20_000\)/, 'el dispatcher renueva leases de todas las filas del lote');
assert.doesNotMatch(sender, /supabase\.from\('whatsapp_ai_outbox'\)\.update/, 'los estados de outbox solo cambian por RPC fenced');
assert.match(sender, /if \(!dispatcherIsEnabled\(env\)\)[\s\S]*?rpc\('whatsapp_ai_claim_outbox_fenced'/, 'el dispatcher sigue desactivado sin configuración explícita');
assert.doesNotMatch(worker, /api\.openai\.com|generativelanguage\.googleapis\.com|api\.anthropic\.com|graph\.facebook\.com/);
assert.match(detailsMigration, /get_public_product_details_for_product/);
assert.match(detailsMigration, /c\.quantity\s*>\s*0/);
assert.match(detailsMigration, /SET search_path TO 'pg_catalog', 'public', 'pg_temp'/);
const legacyDetailsAclMigration = fs.readFileSync(new URL('../supabase/migrations/20261227031849_revoke_legacy_public_product_details_rpc.sql', import.meta.url), 'utf8');
assert.match(legacyDetailsAclMigration, /REVOKE ALL ON FUNCTION public\.get_public_product_details\(\) FROM PUBLIC, anon, authenticated/);
assert.match(legacyDetailsAclMigration, /get_public_product_details_for_product\(text\)/);
assert.match(cryptoSource, /AES-GCM/);
assert.match(cryptoSource, /difference \|= a\[index\] \^ b\[index\]/);
console.log('PASS whatsapp_ai_integration_contract_regression: mensajes y statuses[], idempotencia, firma, cifrado, outbox fenced, permisos, detalles y cero conexiones externas.');
