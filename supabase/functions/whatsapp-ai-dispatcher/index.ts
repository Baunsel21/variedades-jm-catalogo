import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { decryptWhatsappValue, constantTimeEqual } from "../_shared/whatsapp-crypto.ts";
import { dispatcherIsEnabled, sendWhatsAppText } from "../whatsapp-ai/dispatch-core.mjs";
import { resolveMetaSecrets, vaultSecretFetcher } from "../whatsapp-ai/meta-secrets.mjs";

const encoder = new TextEncoder();
type OutboxLease = { id: number; token: string; lost: boolean; completed: boolean };
type RetryStatus = 'not_sent' | 'failed' | 'unknown';

function bearerIsValid(header: string | null, expected: string): boolean {
  return !!header && !!expected && header.startsWith('Bearer ')
    && constantTimeEqual(encoder.encode(header.slice(7)), encoder.encode(expected));
}
function safeEnvelope(value: unknown): { iv: string; ciphertext: string } | null {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value); } catch { return null; }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const envelope = parsed as Record<string, unknown>;
  return typeof envelope.iv === 'string' && typeof envelope.ciphertext === 'string'
    ? { iv: envelope.iv, ciphertext: envelope.ciphertext }
    : null;
}
function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
function validLeaseToken(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

Deno.serve(async request => {
  if (request.method !== 'POST') return response({ error: 'method_not_allowed' }, 405);
  const env = {
    WHATSAPP_SENDER_ENABLED: Deno.env.get('WHATSAPP_SENDER_ENABLED') || '',
    WHATSAPP_ACCESS_TOKEN: Deno.env.get('WHATSAPP_ACCESS_TOKEN') || '',
    WHATSAPP_PHONE_NUMBER_ID: Deno.env.get('WHATSAPP_PHONE_NUMBER_ID') || '',
    WHATSAPP_GRAPH_API_VERSION: Deno.env.get('WHATSAPP_GRAPH_API_VERSION') || '',
    WHATSAPP_DISPATCHER_TOKEN: Deno.env.get('WHATSAPP_DISPATCHER_TOKEN') || '',
    WHATSAPP_DATA_ENCRYPTION_KEY: Deno.env.get('WHATSAPP_DATA_ENCRYPTION_KEY') || '',
    SUPABASE_URL: Deno.env.get('SUPABASE_URL') || '',
    SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '',
  };
  if (!bearerIsValid(request.headers.get('authorization'), env.WHATSAPP_DISPATCHER_TOKEN)) {
    return response({ error: 'unauthorized' }, 401);
  }
  // WHATSAPP_SENDER_ENABLED se lee SOLO de Edge: Vault no puede activar el envío.
  // Solo las tres credenciales Meta de envío admiten fallback a Vault.
  if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID || !env.WHATSAPP_GRAPH_API_VERSION) {
    const vaultClient = env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY
      ? createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
      : null;
    const metaSecrets = await resolveMetaSecrets({
      names: ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_GRAPH_API_VERSION'],
      getEnv: name => Deno.env.get(name) || '',
      fetchSecret: vaultSecretFetcher(vaultClient),
    });
    env.WHATSAPP_ACCESS_TOKEN = metaSecrets.WHATSAPP_ACCESS_TOKEN || env.WHATSAPP_ACCESS_TOKEN;
    env.WHATSAPP_PHONE_NUMBER_ID = metaSecrets.WHATSAPP_PHONE_NUMBER_ID || env.WHATSAPP_PHONE_NUMBER_ID;
    env.WHATSAPP_GRAPH_API_VERSION = metaSecrets.WHATSAPP_GRAPH_API_VERSION || env.WHATSAPP_GRAPH_API_VERSION;
  }
  if (!dispatcherIsEnabled(env)) {
    return response({ sender: 'disabled', claimed: 0, accepted: 0, retryable: 0, quarantined: 0 }, 200);
  }

  let requestedLimit = 10;
  try {
    const raw = await request.text();
    if (raw.length > 2000) return response({ error: 'payload_too_large' }, 413);
    requestedLimit = Number(JSON.parse(raw || '{}')?.limit) || 10;
  } catch {
    return response({ error: 'invalid_request' }, 400);
  }
  const limit = Math.min(Math.max(Math.floor(requestedLimit), 1), 25);
  const supabase = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  // El lote completo queda fenced; un heartbeat renueva también las filas que
  // esperan turno, no solo la llamada de red que se está procesando.
  const { data: claimedRows, error: claimError } = await supabase.rpc('whatsapp_ai_claim_outbox_fenced', {
    p_limit: limit,
    p_lease_seconds: 300,
  });
  if (claimError) return response({ error: 'outbox_unavailable' }, 503);

  const rows = Array.isArray(claimedRows) ? claimedRows : [];
  const leases = new Map<number, OutboxLease>();
  for (const row of rows) {
    const id = Number(row?.id);
    if (Number.isSafeInteger(id) && id > 0 && validLeaseToken(row?.lease_token)) {
      leases.set(id, { id, token: row.lease_token, lost: false, completed: false });
    }
  }

  let accepted = 0;
  let retryable = 0;
  let quarantined = 0;
  let leaseLost = 0;
  let heartbeatInFlight = false;
  let heartbeatPromise: Promise<void> | null = null;
  const renewLease = async (lease: OutboxLease) => {
    if (lease.lost || lease.completed) return;
    try {
      const { data, error } = await supabase.rpc('whatsapp_ai_renew_outbox', {
        p_id: lease.id,
        p_lease_token: lease.token,
        p_lease_seconds: 300,
      });
      if (error || data !== true) lease.lost = true;
    } catch {
      lease.lost = true;
    }
  };
  const heartbeatTimer = setInterval(() => {
    if (heartbeatInFlight) return;
    heartbeatInFlight = true;
    heartbeatPromise = Promise.all([...leases.values()].map(renewLease))
      .then(() => undefined)
      .finally(() => { heartbeatInFlight = false; });
  }, 20_000);

  const assertLease = async (lease: OutboxLease): Promise<boolean> => {
    if (lease.lost || lease.completed) return false;
    if (heartbeatPromise) await heartbeatPromise;
    if (lease.lost || lease.completed) return false;
    await renewLease(lease);
    return !lease.lost && !lease.completed;
  };
  const recordOutcome = async (
    lease: OutboxLease,
    status: RetryStatus,
    errorCode: string,
    options: { delaySeconds?: number; quarantine?: boolean; httpStatus?: number | null } = {},
  ): Promise<boolean> => {
    if (!await assertLease(lease)) return false;
    try {
      const { data, error } = await supabase.rpc('whatsapp_ai_retry_outbox', {
        p_id: lease.id,
        p_lease_token: lease.token,
        p_delay_seconds: options.delaySeconds || 60,
        p_quarantine: options.quarantine ?? true,
        p_provider_status: status,
        p_http_status: options.httpStatus ?? null,
        p_error_code: String(errorCode || 'dispatch_error').slice(0, 80),
      });
      if (error || data !== true) {
        lease.lost = true;
        return false;
      }
      lease.completed = true;
      return true;
    } catch {
      lease.lost = true;
      return false;
    }
  };

  try {
    for (const row of rows) {
      const id = Number(row?.id);
      const lease = leases.get(id);
      if (!Number.isSafeInteger(id) || id <= 0 || !lease) {
        leaseLost++;
        continue;
      }
      let sendAttempted = false;
      try {
        if (!await assertLease(lease)) {
          leaseLost++;
          continue;
        }
        const recipientEnvelope = safeEnvelope(row?.recipient_ciphertext);
        if (!recipientEnvelope) {
          if (await recordOutcome(lease, 'not_sent', 'invalid_recipient_envelope', { quarantine: true })) quarantined++;
          else leaseLost++;
          continue;
        }
        const recipient = await decryptWhatsappValue<string>(recipientEnvelope, env.WHATSAPP_DATA_ENCRYPTION_KEY);
        const message = await decryptWhatsappValue<string>(row?.payload, env.WHATSAPP_DATA_ENCRYPTION_KEY);
        const expiresAt = Date.parse(String(row?.expires_at || ''));
        if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
          if (await recordOutcome(lease, 'not_sent', 'outbox_expired_or_invalid', { quarantine: true })) quarantined++;
          else leaseLost++;
          continue;
        }
        if (!await assertLease(lease)) {
          leaseLost++;
          continue;
        }
        const { data: begun, error: beginError } = await supabase.rpc('whatsapp_ai_begin_outbox_send', {
          p_id: id,
          p_lease_token: lease.token,
        });
        if (beginError || begun !== true) {
          lease.lost = true;
          leaseLost++;
          continue;
        }

        sendAttempted = true;
        const result = await sendWhatsAppText({
          apiVersion: env.WHATSAPP_GRAPH_API_VERSION,
          phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
          accessToken: env.WHATSAPP_ACCESS_TOKEN,
          recipient,
          text: message,
          dedupeKey: String(row?.dedupe_key || `wa:${id}`).slice(0, 128),
          timeoutMs: 8_000,
        });

        if (result.kind === 'accepted') {
          if (!await assertLease(lease)) {
            leaseLost++;
            continue;
          }
          const { data: finished, error: finishError } = await supabase.rpc('whatsapp_ai_accept_outbox', {
            p_id: id,
            p_lease_token: lease.token,
            p_provider_message_id: result.providerMessageId,
            p_http_status: result.httpStatus,
          });
          if (!finishError && finished === true) {
            lease.completed = true;
            accepted++;
          } else if (await recordOutcome(lease, 'unknown', 'meta_accepted_local_state_unknown', {
            quarantine: true,
            httpStatus: result.httpStatus,
          })) {
            quarantined++;
          } else {
            leaseLost++;
          }
          continue;
        }

        if (result.kind === 'retryable_error' && result.retryable) {
          if (await recordOutcome(lease, 'failed', result.errorCode || 'send_error', {
            delaySeconds: result.retryAfterSeconds || 60,
            quarantine: false,
            httpStatus: result.httpStatus,
          })) retryable++;
          else leaseLost++;
          continue;
        }

        const unknown = result.kind === 'unknown_outcome';
        if (await recordOutcome(lease, unknown ? 'unknown' : 'failed', result.errorCode || 'send_error', {
          quarantine: true,
          httpStatus: result.httpStatus,
        })) quarantined++;
        else leaseLost++;
      } catch {
        // Si comenzó el POST, el resultado puede ser ambiguo: jamás se reenvía automáticamente.
        if (await recordOutcome(lease, sendAttempted ? 'unknown' : 'not_sent',
          sendAttempted ? 'dispatch_outcome_unknown' : 'dispatch_internal_before_send', { quarantine: true })) quarantined++;
        else leaseLost++;
      }
    }
  } finally {
    clearInterval(heartbeatTimer);
    if (heartbeatPromise) await heartbeatPromise;
  }

  // Purga acotada llamada por demanda; no configura ni presupone un scheduler.
  await supabase.rpc('whatsapp_ai_purge_expired', { p_batch: 200 });
  await supabase.rpc('whatsapp_ai_purge_handoff_queue', { p_batch: 200 });
  return response({
    sender: 'configured',
    claimed: rows.length,
    accepted,
    retryable,
    quarantined,
    lease_lost: leaseLost,
    providerStatus: 'accepted_is_not_delivery_confirmation',
  });
});
