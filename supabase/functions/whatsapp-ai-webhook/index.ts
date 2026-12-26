import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { constantTimeEqual, encryptWhatsappValue, hmacSha256Hex } from "../_shared/whatsapp-crypto.ts";
import { chunkWhatsAppStatuses, extractWhatsAppMessages, extractWhatsAppStatuses, persistWhatsAppInboxBatches, parseMetaSignature, readWhatsAppRequestBodyLimited } from "../whatsapp-ai/webhook-core.mjs";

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
  if (request.method === 'GET') {
    const mode = url.searchParams.get('hub.mode') || '';
    const token = url.searchParams.get('hub.verify_token') || '';
    const challenge = url.searchParams.get('hub.challenge') || '';
    const expected = Deno.env.get('WHATSAPP_VERIFY_TOKEN') || '';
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
  const body = bodyRead.text;
  try {
    if (!(await signatureIsValid(body, request.headers.get('x-hub-signature-256'), Deno.env.get('WHATSAPP_APP_SECRET') || ''))) {
      return new Response('unauthorized', { status: 401 });
    }
  } catch (_) { return new Response('unauthorized', { status: 401 }); }
  let payload: unknown;
  try { payload = JSON.parse(body); } catch (_) { return new Response('invalid json', { status: 400 }); }
  const messages = extractWhatsAppMessages(payload);
  const statuses = extractWhatsAppStatuses(payload);
  if (!messages.length && !statuses.length) return new Response('EVENT_RECEIVED', { status: 200 });

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const encryptionKey = Deno.env.get('WHATSAPP_DATA_ENCRYPTION_KEY') || '';
  const pseudonymKey = Deno.env.get('WHATSAPP_PSEUDONYM_KEY') || '';
  const hasValidIncomingMessages = messages.some(message => /^\\d{7,20}$/.test(message.sender));
  if (!supabaseUrl || !serviceRoleKey || !pseudonymKey || (hasValidIncomingMessages && !encryptionKey)) return new Response('temporarily unavailable', { status: 503 });

  try {
    const records = [];
    for (const message of messages) {
      if (!/^\d{7,20}$/.test(message.sender)) continue;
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
    if (!records.length) return new Response('EVENT_RECEIVED', { status: 200 });
    const supabase = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
    if (records.length) {
      const persisted = await persistWhatsAppInboxBatches(records, batch =>
        supabase.from('whatsapp_ai_inbox').upsert(batch, {
          onConflict: 'provider_event_id',
          ignoreDuplicates: true,
        }),
      );
      // No confirmar a Meta hasta persistir todos los lotes inbound; los lotes aceptados son idempotentes al reintentar.
      if (!persisted.ok) return new Response('temporarily unavailable', { status: 503 });
    }

    // Los recibos statuses[] siguen su RPC independiente, en lotes de hasta 200.
    for (const statusBatch of chunkWhatsAppStatuses(statuses)) {
      const receipts = [];
      for (const status of statusBatch) {
        receipts.push({
          provider_message_id: status.providerMessageId,
          provider_status: status.providerStatus,
          provider_status_at: new Date(Number(status.timestamp) * 1000).toISOString(),
          recipient_hash: await hmacSha256Hex(status.recipient, pseudonymKey),
          error_code: status.errorCode,
        });
      }
      const { data, error } = await supabase.rpc('whatsapp_ai_record_provider_status_batch', {
        p_receipts: receipts,
      });
      if (error || data !== true) return new Response('temporarily unavailable', { status: 503 });
    }
    return new Response('EVENT_RECEIVED', { status: 200 });
  } catch (_) {
    // No registrar el contenido, número, identificador de evento ni claves.
    return new Response('temporarily unavailable', { status: 503 });
  }
});
