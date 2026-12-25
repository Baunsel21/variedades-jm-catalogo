import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const encoder = new TextEncoder();
const timingSafeEqual = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((value, index) => value === b[index]);
const hex = (bytes: Uint8Array) => [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');

async function signatureIsValid(body: string, header: string | null, secret: string) {
  if (!header?.startsWith('sha256=') || !secret) return false;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(body)));
  return timingSafeEqual(expected, Uint8Array.from((header.slice(7).match(/.{1,2}/g) || []).map(part => Number.parseInt(part, 16))));
}

Deno.serve(async request => {
  const url = new URL(request.url);
  if (request.method === 'GET') {
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');
    if (mode === 'subscribe' && token && challenge && token === Deno.env.get('WHATSAPP_VERIFY_TOKEN')) return new Response(challenge);
    return new Response('verification failed', { status: 403 });
  }
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const body = await request.text();
  if (!(await signatureIsValid(body, request.headers.get('x-hub-signature-256'), Deno.env.get('WHATSAPP_APP_SECRET') || ''))) return new Response('unauthorized', { status: 401 });
  let payload: unknown;
  try { payload = JSON.parse(body); } catch (_) { return new Response('invalid json', { status: 400 }); }
  const providerEventId = String((payload as any)?.entry?.[0]?.id || (payload as any)?.id || '').trim();
  if (!providerEventId) return new Response('accepted without event id', { status: 202 });
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const sender = String((payload as any)?.entry?.[0]?.changes?.[0]?.value?.messages?.[0]?.from || '');
  const senderHash = await crypto.subtle.digest('SHA-256', encoder.encode(sender));
  const { error } = await supabase.from('whatsapp_ai_inbox').insert({ provider_event_id: providerEventId, sender_hash: hex(new Uint8Array(senderHash)), payload });
  if (error && !/duplicate|unique/i.test(error.message)) return new Response('temporarily unavailable', { status: 503 });
  return new Response('EVENT_RECEIVED', { status: 200 });
});
