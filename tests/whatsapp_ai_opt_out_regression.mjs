import assert from 'node:assert/strict';
import fs from 'node:fs';
import { detectBotIntent, detectWhatsAppOptInRequest, detectWhatsAppOptOutRequest } from '../supabase/functions/whatsapp-ai/core.mjs';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const core = read('../supabase/functions/whatsapp-ai/core.mjs');
const worker = read('../supabase/functions/whatsapp-ai-worker/index.ts');
const webhook = read('../supabase/functions/whatsapp-ai-webhook/index.ts');
const dispatcher = read('../supabase/functions/whatsapp-ai-dispatcher/index.ts');
const migration = read('../supabase/migrations/20261227025905_20261226120000_whatsapp_ai_customer_opt_out.sql');
const orderingMigration = read('../supabase/migrations/20261227025912_20261226130000_whatsapp_ai_inbox_enqueue_ordering.sql');
const manualReplyMigration = read('../supabase/migrations/20261227025902_20261226110000_whatsapp_ai_human_manual_reply.sql');
const outboxMigration = read('../supabase/migrations/20261227025830_20261225010000_whatsapp_ai_inbox_outbox_base.sql');

assert.equal(detectWhatsAppOptOutRequest('STOP'), 'stop');
assert.equal(detectWhatsAppOptOutRequest('stop por favor'), 'stop');
assert.equal(detectWhatsAppOptOutRequest('BAJA'), 'baja');
assert.equal(detectWhatsAppOptOutRequest('No quiero recibir mensajes'), 'baja');
assert.equal(detectWhatsAppOptOutRequest('No deseo recibir mensajes, por favor'), 'baja');
assert.equal(detectWhatsAppOptOutRequest('Cancelar mensajes'), 'baja');
assert.equal(detectWhatsAppOptOutRequest('UNSUBSCRIBE'), 'unsubscribe');
assert.equal(detectWhatsAppOptOutRequest('¿Qué colores tienen los bodys?'), null,
  'una consulta normal de producto no debe convertirse en una baja');
assert.equal(detectWhatsAppOptOutRequest('No quiero comprar ese producto'), null,
  'la palabra no/cancelar fuera de la frase de baja no debe activar el bloqueo');
assert.equal(detectWhatsAppOptInRequest('START'), 'customer_keyword_start');
assert.equal(detectWhatsAppOptInRequest('INICIAR'), 'customer_keyword_start');
assert.equal(detectWhatsAppOptInRequest('Reanudar'), 'customer_keyword_start');
assert.equal(detectWhatsAppOptInRequest('reactivar'), 'customer_keyword_start');
assert.equal(detectWhatsAppOptInRequest('quiero volver a comprar'), null,
  'la reactivación requiere una palabra explícita y no una inferencia de lenguaje natural');
assert.match(core, /export function detectWhatsAppOptOutRequest\(/);
assert.match(core, /export function detectWhatsAppOptInRequest\(/);
assert.equal(detectBotIntent('START'), 'help', 'START fuera de una baja previa no se deriva como unknown ni activa otra baja');

assert.ok(worker.indexOf(".from('whatsapp_ai_opt_outs')") < worker.indexOf('detectWhatsAppOptOutRequest(text)'),
  'el estado de baja se consulta antes de clasificar y responder el mensaje');
assert.match(worker, /whatsapp_ai_complete_suppressed_inbox/);
assert.match(worker, /whatsapp_ai_complete_opt_out_inbox/);
const alreadyOptedOutBlock = worker.slice(worker.indexOf('if (priorOptOut) {'), worker.indexOf('const optOutSource = detectWhatsAppOptOutRequest(text)'));
assert.ok(alreadyOptedOutBlock.indexOf('detectWhatsAppOptOutRequest(text)') < alreadyOptedOutBlock.indexOf('whatsapp_ai_complete_suppressed_inbox'),
  'a repeated STOP/BAJA while already opted out still advances the timestamped consent ledger before silent suppression');
assert.match(alreadyOptedOutBlock, /p_outbox:\s*null/,
  'a repeated STOP/BAJA never queues a duplicate confirmation');
assert.match(worker, /detectWhatsAppOptInRequest\(text\)/);
assert.match(worker, /whatsapp_ai_complete_opt_in_inbox/);
assert.match(worker, /no enviaremos publicidad ni mensajes proactivos/i);
assert.ok(worker.indexOf('detectWhatsAppOptInRequest(text)') < worker.indexOf("rpc('whatsapp_ai_complete_opt_in_inbox'"),
  'la reactivación se realiza solo después de detectar una palabra explícita en una conversación dada de baja');
assert.match(worker, /allow_opt_out_confirmation:\s*true/);
assert.match(worker, /registramos tu solicitud para dejar de recibir mensajes automáticos/i);
assert.match(worker, /processed\+\+;\s*continue;/,
  'los mensajes posteriores a la baja finalizan sin cargar catálogo ni crear respuesta');
assert.match(webhook, /hmacSha256Hex\(message\.sender, pseudonymKey\)/,
  'el remitente se representa con HMAC en las escrituras de inbox');

assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.whatsapp_ai_opt_outs/);
assert.match(migration, /sender_hash text PRIMARY KEY/);
assert.match(migration, /CHECK \(sender_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
assert.doesNotMatch(migration, /CREATE TABLE[^;]*\b(phone|recipient|sender_number)\b/i,
  'la tabla de bajas no conserva números en claro');
assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
assert.ok(migration.includes('REVOKE ALL ON public.whatsapp_ai_opt_outs, public.whatsapp_ai_consent_events') && migration.includes('FROM PUBLIC, anon, authenticated;'));
assert.match(migration, /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.whatsapp_ai_opt_outs TO service_role/);
assert.match(migration, /allow_opt_out_confirmation boolean NOT NULL DEFAULT false/);
assert.match(migration, /CREATE TRIGGER whatsapp_ai_outbox_opt_out_guard/);
assert.match(migration, /customer has opted out; outbound message rejected/i);
assert.match(migration, /CREATE OR REPLACE FUNCTION public\.whatsapp_ai_complete_opt_out_inbox/);
assert.match(migration, /ON CONFLICT \(sender_hash\) DO UPDATE/);
assert.match(migration, /public\.whatsapp_ai_opt_outs\.opted_out_at < EXCLUDED\.opted_out_at/,
  'a newer STOP/BAJA advances the durable opt-out timestamp without allowing an older event to overwrite it');
assert.match(migration, /v_latest_recorded_at >= p_opted_out_at/,
  'a delayed older STOP cannot reverse a more recent consent event');
assert.match(migration, /v_latest_recorded_at >= p_consented_at/,
  'a delayed older START cannot reverse a more recent consent event');
assert.match(migration, /CREATE OR REPLACE FUNCTION public\.whatsapp_ai_complete_suppressed_inbox/);
assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.whatsapp_ai_consent_events/);
assert.match(migration, /consent_category text NOT NULL CHECK \(consent_category = 'customer_initiated_support'\)/);
assert.match(migration, /consent_text_version/);
assert.match(migration, /CREATE OR REPLACE FUNCTION public\.whatsapp_ai_complete_opt_in_inbox/);
assert.match(migration, /customer_keyword_start/);
assert.ok(migration.includes("'opt_in',") && migration.includes("'customer_keyword_start'"));
assert.match(migration, /DELETE FROM public\.whatsapp_ai_opt_outs/);
assert.match(migration, /no marketing|no proactiv/i);
assert.match(migration, /intent = 'opt_out_suppressed'/);
assert.match(migration, /CREATE OR REPLACE FUNCTION public\.whatsapp_ai_begin_outbox_send/);
assert.match(migration, /o\.allow_opt_out_confirmation = true/);
assert.ok(migration.includes("incoming.status IN ('pending','retryable','processing')"), 'la salida normal espera eventos entrantes pendientes');
assert.ok(migration.includes("status = 'retryable'") && migration.includes("available_at = clock_timestamp() + interval '5 seconds'") && migration.includes("lease_token = NULL"), 'la salida diferida libera el lease y reintenta pronto');
assert.ok(migration.includes('If any inbound event is waiting for this sender'), 'la barrera de orden del webhook queda documentada en el SQL');
assert.ok(migration.includes('PERFORM 1 FROM public.whatsapp_ai_sender_leases') && migration.includes('FOR UPDATE'), 'el dispatcher serializa la barrera con el lease del remitente');
assert.match(migration, /last_error_code = 'customer_opted_out'/);
assert.ok(migration.includes("status = 'quarantined'") && migration.includes("WHERE recipient_hash = p_sender_hash"), 'STOP pone en cuarentena las salidas previas');
assert.match(migration, /payload = '\{\}'::jsonb/);
assert.match(migration, /recipient_ciphertext = ''/);
assert.ok(orderingMigration.includes('CREATE OR REPLACE FUNCTION public.whatsapp_ai_serialize_inbox_enqueue'));
assert.ok(orderingMigration.includes('BEFORE INSERT ON public.whatsapp_ai_inbox'));
assert.ok(orderingMigration.includes('INSERT INTO public.whatsapp_ai_sender_leases'));
assert.match(orderingMigration,/FOR UPDATE/);
assert.ok(orderingMigration.includes('ON CONFLICT (sender_hash) DO NOTHING'));
assert.equal((orderingMigration.match(/CREATE OR REPLACE FUNCTION/g)||[]).length,1);
assert.equal((orderingMigration.match(/COMMIT;/g)||[]).length,1);
assert.ok(orderingMigration.trimEnd().endsWith('COMMIT;'));

assert.equal((migration.match(/\bCOMMIT;/g) || []).length, 1);
assert.equal((migration.match(/CREATE OR REPLACE FUNCTION/g) || []).length, 5,
  'la migración debe tener exactamente cinco funciones únicas y sin bloques repetidos');
assert.ok(migration.trimEnd().endsWith('COMMIT;'));

assert.match(manualReplyMigration, /INSERT INTO public\.whatsapp_ai_outbox/,
  'la respuesta manual usa la misma outbox protegida por el trigger');
assert.match(outboxMigration, /status IN \('pending','processing','sent','retryable','quarantined'\)/);
assert.match(dispatcher, /if\s*\(\s*!dispatcherIsEnabled\(env\)\s*\)/,
  'el sender continúa apagado si no hay activación explícita');
assert.ok(dispatcher.indexOf('if (!dispatcherIsEnabled(env))') < dispatcher.indexOf("rpc('whatsapp_ai_claim_outbox_fenced'"),
  'el sender sale antes de reclamar la outbox cuando está apagado');
assert.match(dispatcher, /rpc\('whatsapp_ai_begin_outbox_send'/,
  'el servidor comprueba la baja inmediatamente antes de la petición a Meta');

const expiryGate = worker.indexOf('if (!isWithinServiceWindow) {');
assert.ok(expiryGate >= 0, 'expired customer queries still use a dedicated quarantine gate');
assert.ok(worker.indexOf('detectWhatsAppOptOutRequest(text)') < expiryGate,
  'STOP/BAJA must be classified before the 24-hour reply-window gate');
assert.ok(worker.indexOf('detectWhatsAppOptInRequest(text)') < expiryGate,
  'explicit START/INICIAR must be classified before the 24-hour reply-window gate');
assert.match(worker, /p_outbox: optOutOutbox/);
assert.match(worker, /p_outbox: optInOutbox/);
assert.match(worker, /const isWithinServiceWindow = !!originalTime && expiresAt > Date\.now\(\)/);
assert.match(migration, /p_outbox IS NOT NULL AND jsonb_typeof\(p_outbox\) <> 'object'/,
  'consent RPCs accept a NULL outbox when the service window has expired');
assert.equal((migration.match(/IF p_outbox IS NOT NULL THEN/g) || []).length, 3,
  'both consent RPCs validate optional outbox payloads and the opt-in acknowledgement is conditional');
assert.match(migration, /IF NOT v_was_opted_out AND p_outbox IS NOT NULL THEN/,
  'a second STOP while already opted out updates the audit timestamp without queuing another acknowledgement');

console.log('PASS whatsapp_ai_opt_out_regression: STOP/BAJA, explicit START consent audit, HMAC-only opt-out, one acknowledgement, message suppression, pending outbox cancellation and sender gate.');
