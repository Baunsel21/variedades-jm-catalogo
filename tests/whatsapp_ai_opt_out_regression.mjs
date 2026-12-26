import assert from 'node:assert/strict';
import fs from 'node:fs';
import { detectWhatsAppOptOutRequest } from '../supabase/functions/whatsapp-ai/core.mjs';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const core = read('../supabase/functions/whatsapp-ai/core.mjs');
const worker = read('../supabase/functions/whatsapp-ai-worker/index.ts');
const webhook = read('../supabase/functions/whatsapp-ai-webhook/index.ts');
const dispatcher = read('../supabase/functions/whatsapp-ai-dispatcher/index.ts');
const migration = read('../supabase/migrations/20261226120000_whatsapp_ai_customer_opt_out.sql');
const manualReplyMigration = read('../supabase/migrations/20261226110000_whatsapp_ai_human_manual_reply.sql');
const outboxMigration = read('../supabase/migrations/20261225010000_whatsapp_ai_inbox_outbox_base.sql');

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
assert.match(core, /export function detectWhatsAppOptOutRequest\(/);

assert.ok(worker.indexOf(".from('whatsapp_ai_opt_outs')") < worker.indexOf('detectWhatsAppOptOutRequest(text)'),
  'el estado de baja se consulta antes de clasificar y responder el mensaje');
assert.match(worker, /whatsapp_ai_complete_suppressed_inbox/);
assert.match(worker, /whatsapp_ai_complete_opt_out_inbox/);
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
assert.match(migration, /REVOKE ALL ON public\.whatsapp_ai_opt_outs FROM PUBLIC, anon, authenticated/);
assert.match(migration, /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.whatsapp_ai_opt_outs TO service_role/);
assert.match(migration, /allow_opt_out_confirmation boolean NOT NULL DEFAULT false/);
assert.match(migration, /CREATE TRIGGER whatsapp_ai_outbox_opt_out_guard/);
assert.match(migration, /customer has opted out; outbound message rejected/i);
assert.match(migration, /CREATE OR REPLACE FUNCTION public\.whatsapp_ai_complete_opt_out_inbox/);
assert.match(migration, /ON CONFLICT \(sender_hash\) DO NOTHING/);
assert.match(migration, /CREATE OR REPLACE FUNCTION public\.whatsapp_ai_complete_suppressed_inbox/);
assert.match(migration, /intent = 'opt_out_suppressed'/);
assert.match(migration, /CREATE OR REPLACE FUNCTION public\.whatsapp_ai_begin_outbox_send/);
assert.match(migration, /o\.allow_opt_out_confirmation = true/);
assert.match(migration, /last_error_code = 'customer_opted_out'/);
assert.match(migration, /payload = '\{\}'::jsonb/);
assert.match(migration, /recipient_ciphertext = ''/);
assert.equal((migration.match(/\bCOMMIT;/g) || []).length, 1);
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

console.log('PASS whatsapp_ai_opt_out_regression: STOP/BAJA recognition, HMAC-only opt-out, one acknowledgement, future suppression, pending outbox cancellation and sender gate.');
