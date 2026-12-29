import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { constantTimeEqual, encryptWhatsappValue, hmacSha256Hex } from "../_shared/whatsapp-crypto.ts";
import { extractWhatsAppMessages, extractWhatsAppStatuses, isWhatsAppSenderValid, parseMetaSignature, persistWhatsAppWebhookBatches, readWhatsAppRequestBodyLimited } from "../whatsapp-ai/webhook-core.mjs";
import { resolveMetaSecrets, vaultSecretFetcher } from "../whatsapp-ai/meta-secrets.mjs";

const encoder = new TextEncoder();
async function signatureIsValid(body: string, header: string | null, secret: string) {
  const supplied = parseMetaSignature(header);
  if (!supplied || !secret) return false;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(body)));
  return constantTimeEqual(expected, supplied);
}
function constantTimeStringEqual(left: string, right: string): boolean {
  return constantTimeEqual(encoder.encode(left), encoder.encode(right));
}

Deno.serve(async request => {
  const url = new URL(request.url);
  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  // Credenciales Meta: Edge (Deno.env) primero; si faltan, Supabase Vault vía RPC service_role.
  let supabase: ReturnType<typeof createClient> | null = null;
  if (supabaseUrl && serviceRoleKey) {
    supabase = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  const metaSecrets = await resolveMetaSecrets({
    names: ['WHATSAPP_VERIFY_TOKEN', 'WHATSAPP_APP_SECRET', 'WHATSAPP_PSEUDONYM_KEY'],
    getEnv: name => Deno.env.get(name) || '',
    fetchSecret: vaultSecretFetcher(supabase),
  });
  if (request.method === 'GET') {
    const mode = url.searchParams.get('hub.mode') || '';
    const token = url.searchParams.get('hub.verify_token') || '';
    const challenge = url.searchParams.get('hub.challenge') || '';
    const expected = metaSecrets.WHATSAPP_VERIFY_TOKEN || '';
    if (mode === 'subscribe' && token && challenge && expected && constantTimeStringEqual(token, expected)) return new Response(challenge);
    return new Response('verification failed', { status: 403 });
  }
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const bodyRead = await readWhatsAppRequestBodyLimited(request);
  if (!bodyRead.ok) {
    return bodyRead.code === 'too_large'
      ? new Response('payload too large', { status: 413 })
      : new Response('invalid request body', { status: 400 });
  }
  const body = typeof bodyRead.text === 'string' ? bodyRead.text : '';
  try {
    if (!(await signatureIsValid(body, request.headers.get('x-hub-signature-256'), metaSecrets.WHATSAPP_APP_SECRET || ''))) {
      return new Response('unauthorized', { status: 401 });
    }
  } catch (_) { return new Response('unauthorized', { status: 401 }); }
  let payload: unknown;
  try { payload = JSON.parse(body); } catch (_) { return new Response('invalid json', { status: 400 }); }
  const messages = extractWhatsAppMessages(payload);
  const statuses = extractWhatsAppStatuses(payload);
  if (!messages.length && !statuses.length) return new Response('EVENT_RECEIVED', { status: 200 });

  const encryptionKey = Deno.env.get('WHATSAPP_DATA_ENCRYPTION_KEY') || '';
  const pseudonymKey = metaSecrets.WHATSAPP_PSEUDONYM_KEY || '';
  const hasValidIncomingMessages = messages.some(message => isWhatsAppSenderValid(message.sender));
  if (!supabaseUrl || !serviceRoleKey || !pseudonymKey || (hasValidIncomingMessages && !encryptionKey)) return new Response('temporarily unavailable', { status: 503 });

  try {
    if (!supabase) return new Response('temporarily unavailable', { status: 503 });
    const records = [];
    for (const message of messages) {
      if (!isWhatsAppSenderValid(message.sender)) continue;
      const senderHash = await hmacSha256Hex(message.sender, pseudonymKey);
      const encryptedPayload = await encryptWhatsappValue({
        sender: message.sender,
        text: message.text,
        selectedId: message.selectedId,
        messageType: message.type,
        timestamp: message.timestamp,
      }, encryptionKey);
      records.push({
        provider_event_id: message.providerEventId,
        sender_hash: senderHash,
        message_type: message.type,
        payload: encryptedPayload,
      });
    }
    if (!records.length && !statuses.length) return new Response('EVENT_RECEIVED', { status: 200 });
    const persisted = await persistWhatsAppWebhookBatches({
      records,
      statuses,
      upsertInboxBatch: (batch: Array<{ provider_event_id: string; sender_hash: string; message_type: string; payload: { iv: string; ciphertext: string } }>) =>
        supabase.from('whatsapp_ai_inbox').upsert(batch, {
          onConflict: 'provider_event_id',
          ignoreDuplicates: true,
        }),
      recordStatusBatch: (receipts: Array<{ provider_message_id: string; provider_status: string; provider_status_at: string; recipient_hash: string; error_code: string | null }>) => supabase.rpc('whatsapp_ai_record_provider_status_batch', {
        p_receipts: receipts,
      }),
      hashRecipient: (recipient: string) => hmacSha256Hex(recipient, pseudonymKey),
    });
    // No confirmar a Meta hasta persistir todos los lotes inbound y receipts; la reentrega es idempotente.
    if (!persisted.ok) return new Response('temporarily unavailable', { status: 503 });
    return new Response('EVENT_RECEIVED', { status: 200 });
  } catch (_) {
    // No registrar el contenido, número, identificador de evento ni claves.
    return new Response('temporarily unavailable', { status: 503 });
  }
});
