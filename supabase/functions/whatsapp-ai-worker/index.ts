import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { decryptWhatsappValue, encryptWhatsappValue, constantTimeEqual } from "../_shared/whatsapp-crypto.ts";
import { buildConversationContext, detectBotIntent, rankCatalogProducts, replyToSirevyaMessage, sanitizePublicCatalog } from "../whatsapp-ai/core.mjs";

const encoder = new TextEncoder();
const CATALOG_INTENTS = new Set(['price','availability','color','size','recommendation']);
function bearerIsValid(header: string | null, expected: string): boolean {
  if (!header?.startsWith('Bearer ') || !expected) return false;
  return constantTimeEqual(encoder.encode(header.slice(7)), encoder.encode(expected));
}
function asSingle(row: unknown): any {
  if (Array.isArray(row)) return row[0] || null;
  return row && typeof row === 'object' ? row : null;
}
function messageTime(timestamp: string): number {
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || seconds <= 0) return Date.now();
  const value = seconds * 1000;
  return value > Date.now() + 5 * 60_000 ? Date.now() : value;
}
function needsCatalog(intent: string): boolean { return CATALOG_INTENTS.has(intent); }

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const workerToken = Deno.env.get('WHATSAPP_WORKER_TOKEN') || '';
  if (!bearerIsValid(request.headers.get('authorization'), workerToken)) return new Response('unauthorized', { status: 401 });
  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const encryptionKey = Deno.env.get('WHATSAPP_DATA_ENCRYPTION_KEY') || '';
  if (!supabaseUrl || !serviceRoleKey || !encryptionKey) return new Response('not configured', { status: 503 });

  let requestedLimit = 10;
  try { requestedLimit = Number((await request.json())?.limit) || 10; } catch (_) { /* optional empty body */ }
  const limit = Math.min(Math.max(Math.floor(requestedLimit), 1), 25);
  const supabase = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: claimedRows, error: claimError } = await supabase.rpc('whatsapp_ai_claim_inbox', { p_limit: limit, p_lease_seconds: 60 });
  if (claimError) return new Response('queue unavailable', { status: 503 });
  const rows = Array.isArray(claimedRows) ? claimedRows : [];
  let processed = 0, retryable = 0, quarantined = 0;
  let catalogPromise: Promise<{ ok: boolean; rows: any[] }> | null = null;
  const loadCatalog = () => {
    if (!catalogPromise) catalogPromise = (async () => {
      try {
        const { data, error } = await supabase.rpc('get_public_catalog');
        if (error || !Array.isArray(data)) return { ok: false, rows: [] };
        return { ok: true, rows: sanitizePublicCatalog(data) };
      } catch (_) { return { ok: false, rows: [] }; }
    })();
    return catalogPromise;
  };

  for (const row of rows) {
    const id = Number(row?.id);
    if (!Number.isSafeInteger(id) || id <= 0) { quarantined++; continue; }
    try {
      const incoming = await decryptWhatsappValue<any>(row.payload, encryptionKey);
      const originalTime = messageTime(String(incoming?.timestamp || ''));
      const expiresAt = originalTime + 24 * 60 * 60_000;
      if (expiresAt <= Date.now()) {
        await supabase.rpc('whatsapp_ai_retry_inbox', { p_id: id, p_delay_seconds: 60, p_quarantine: true });
        quarantined++;
        continue;
      }

      const text = String(incoming?.text || '').slice(0,4000);
      const effectiveText = text || (String(incoming?.messageType || row.message_type) === 'text' ? '' : 'tipo de mensaje no compatible');
      const intent = detectBotIntent(effectiveText);
      let catalogAvailable = true;
      let catalog: any[] = [];
      if (needsCatalog(intent)) {
        const snapshot = await loadCatalog();
        catalogAvailable = snapshot.ok;
        catalog = snapshot.rows;
      }

      let productDetails: any = null;
      if (intent === 'size' && catalogAvailable) {
        const candidate = rankCatalogProducts(effectiveText, catalog, '')[0]?.product;
        if (candidate?.id) {
          try {
            const detailResult = await supabase.rpc('get_public_product_details_for_product', { p_product_id: candidate.id });
            const detail = asSingle(detailResult?.data);
            if (!detailResult?.error && detail && String(detail.id) === String(candidate.id)) {
              productDetails = {
                id: String(detail.id),
                size_guide: String(detail.size_guide || '').slice(0,1200),
              };
            }
          } catch (_) { productDetails = null; }
        }
      }

      const { data: prior, error: conversationError } = await supabase.from('whatsapp_ai_conversations')
        .select('state,human_handoff,expires_at').eq('sender_hash', String(row.sender_hash)).maybeSingle();
      if (conversationError) throw new Error('conversation read failed');
      const activePrior = prior && new Date(prior.expires_at).getTime() > Date.now() ? prior : null;
      const state = activePrior?.human_handoff ? { ...(activePrior.state || {}), humanHandoff: true } : (activePrior?.state || {});
      const result = replyToSirevyaMessage({ message: effectiveText, catalog, catalogAvailable, state, productDetails });
      const conversationState = buildConversationContext(state, result);
      const updatedAt = new Date().toISOString();
      const { error: upsertConversationError } = await supabase.from('whatsapp_ai_conversations').upsert({
        sender_hash: String(row.sender_hash),
        state: conversationState,
        human_handoff: conversationState.humanHandoff,
        last_activity_at: updatedAt,
        updated_at: updatedAt,
        expires_at: new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString(),
      }, { onConflict: 'sender_hash' });
      if (upsertConversationError) throw new Error('conversation save failed');

      const encryptedBody = await encryptWhatsappValue(result.reply, encryptionKey);
      const encryptedRecipient = await encryptWhatsappValue(String(incoming?.sender || ''), encryptionKey);
      const { error: outboxError } = await supabase.from('whatsapp_ai_outbox').insert({
        inbox_id: id,
        dedupe_key: `wa:${String(row.provider_event_id).slice(0,256)}`,
        recipient_hash: String(row.sender_hash),
        recipient_ciphertext: JSON.stringify(encryptedRecipient),
        payload: encryptedBody,
        expires_at: new Date(expiresAt).toISOString(),
      });
      if (outboxError && !/23505|duplicate|unique/i.test(`${outboxError.code || ''} ${outboxError.message || ''}`)) throw new Error('outbox write failed');
      const { error: finishError } = await supabase.rpc('whatsapp_ai_finish_inbox', { p_id: id, p_intent: result.intent });
      if (finishError) throw new Error('inbox finish failed');
      processed++;
    } catch (_) {
      // Reintento acotado con cuarentena automática a ocho intentos; no registrar PII.
      const { data: retryResult, error: retryError } = await supabase.rpc('whatsapp_ai_retry_inbox', { p_id: id, p_delay_seconds: 60, p_quarantine: false });
      if (retryError || retryResult !== true) quarantined++;
      else retryable++;
    }
  }
  return Response.json({ claimed: rows.length, processed, retryable, quarantined, sender: 'disabled', model: 'disabled' });
});
