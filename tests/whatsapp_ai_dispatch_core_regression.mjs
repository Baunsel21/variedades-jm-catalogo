import assert from 'node:assert/strict';
import { dispatcherIsEnabled, sendWhatsAppText } from '../supabase/functions/whatsapp-ai/dispatch-core.mjs';

assert.equal(dispatcherIsEnabled({}), false, 'El envío permanece apagado sin configuración explícita.');
const fakeEnv={WHATSAPP_SENDER_ENABLED:'true',WHATSAPP_ACCESS_TOKEN:'synthetic',WHATSAPP_PHONE_NUMBER_ID:'123456789',WHATSAPP_GRAPH_API_VERSION:'v99.0',WHATSAPP_DISPATCHER_TOKEN:'internal',WHATSAPP_DATA_ENCRYPTION_KEY:'enc',SUPABASE_URL:'local',SUPABASE_SERVICE_ROLE_KEY:'local'};
assert.equal(dispatcherIsEnabled(fakeEnv), true);
assert.equal(dispatcherIsEnabled({...fakeEnv,WHATSAPP_SENDER_ENABLED:'false'}), false);
assert.equal(dispatcherIsEnabled({...fakeEnv,WHATSAPP_DISPATCHER_TOKEN:''}), false);

let seen;
const accepted = await sendWhatsAppText({
  apiVersion: 'v99.0', phoneNumberId: '123456789', accessToken: 'synthetic-secret', recipient: '573000000000',
  text: 'Respuesta sintética', dedupeKey: 'wa:synthetic-event',
  fetchImpl: async (url, options) => {
    seen = { url, options };
    return { ok: true, status: 200, headers: { get: () => null }, async json() { return { messages: [{ id: 'wamid.synthetic-1' }] }; } };
  },
});
assert.equal(accepted.kind, 'accepted');
assert.equal(accepted.providerMessageId, 'wamid.synthetic-1');
assert.match(seen.url, /^https:\/\/graph\.facebook\.com\/v99\.0\/123456789\/messages$/);
assert.equal(seen.options.headers.authorization, 'Bearer synthetic-secret');
assert.equal(JSON.parse(seen.options.body).biz_opaque_callback_data, 'wa:synthetic-event', 'Solo permite correlacionar; no garantiza idempotencia remota.');
assert.equal(seen.options.body.includes('synthetic-secret'), false, 'La credencial no se envía en el payload.');

const rateLimited = await sendWhatsAppText({ apiVersion: 'v99.0', phoneNumberId: '123456789', accessToken: 'fake', recipient: '573000000000', text: 'x', fetchImpl: async () => ({ ok: false, status: 429, headers: { get: name => name === 'retry-after' ? '17' : null }, async json() { return { error: { code: 4 } }; } }) });
assert.deepEqual({ kind: rateLimited.kind, retryable: rateLimited.retryable, retryAfterSeconds: rateLimited.retryAfterSeconds }, { kind: 'retryable_error', retryable: true, retryAfterSeconds: 17 });

const ambiguousServer = await sendWhatsAppText({ apiVersion: 'v99.0', phoneNumberId: '123456789', accessToken: 'fake', recipient: '573000000000', text: 'x', fetchImpl: async () => ({ ok: false, status: 500, headers: { get: () => null }, async json() { return {}; } }) });
assert.deepEqual({ kind: ambiguousServer.kind, retryable: ambiguousServer.retryable }, { kind: 'unknown_outcome', retryable: false }, 'No se reenvía a ciegas un resultado remoto incierto.');
const ambiguousNetwork = await sendWhatsAppText({ apiVersion: 'v99.0', phoneNumberId: '123456789', accessToken: 'fake', recipient: '573000000000', text: 'x', fetchImpl: async () => { throw new Error('simulated network loss'); } });
assert.equal(ambiguousNetwork.kind, 'unknown_outcome');
const invalid = await sendWhatsAppText({ apiVersion: 'invalid', phoneNumberId: 'x', accessToken: '', recipient: 'not-a-phone', text: '' , fetchImpl: async () => { throw new Error('must not call'); } });
assert.equal(invalid.kind, 'permanent_error');

console.log('PASS whatsapp_ai_dispatch_core_regression: fake transport only, explicit disable gate, callback correlation, 429 retry and ambiguous outcomes quarantined.');
