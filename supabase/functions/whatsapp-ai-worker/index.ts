import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { decryptWhatsappValue, encryptWhatsappValue, constantTimeEqual } from "../_shared/whatsapp-crypto.ts";
import { buildConversationContext, detectBotIntent, detectWhatsAppOptInRequest, detectWhatsAppOptOutRequest, rankCatalogProducts, replyToSirevyaMessage, sanitizePublicCatalog, selectSizeFollowupProduct } from "../whatsapp-ai/core.mjs";
import { createJsonModelProvider } from "../whatsapp-ai/provider.mjs";
import { buildWhatsAppRecommendationRequest, validateWhatsAppRecommendationOutput } from "../whatsapp-ai/recommendation.mjs";
import { buildUnsupportedMediaHandoff } from "../whatsapp-ai/media-core.mjs";

const encoder = new TextEncoder();
const CATALOG_INTENTS = new Set(['price','availability','color','size','recommendation','promotion','purchase']);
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
  if (!Number.isSafeInteger(seconds) || seconds <= 0) return 0;
  const value = seconds * 1000;
  return !Number.isSafeInteger(value) || value > Date.now() + 5 * 60_000 ? 0 : value;
}
function needsCatalog(intent: string): boolean { return CATALOG_INTENTS.has(intent); }
const configuredAIProvider = Deno.env.get('WHATSAPP_AI_PROVIDER') || 'disabled';
const configuredAIKey = configuredAIProvider === 'openai' ? Deno.env.get('OPENAI_API_KEY') || '' : configuredAIProvider === 'anthropic' ? Deno.env.get('ANTHROPIC_API_KEY') || '' : '';
const recommendationProvider = createJsonModelProvider({
  provider: configuredAIProvider,
  model: Deno.env.get('WHATSAPP_AI_MODEL') || '',
  apiKey: configuredAIKey,
  enabled: Deno.env.get('WHATSAPP_AI_ENABLED') === 'true',
  timeoutMs: 4_000,
});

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
  const { data: claimedRows, error: claimError } = await supabase.rpc('whatsapp_ai_claim_inbox', { p_limit: limit, p_lease_seconds: 1800 });
  if (claimError) return new Response('queue unavailable', { status: 503 });
  const rows = Array.isArray(claimedRows) ? claimedRows : [];
  let processed = 0, retryable = 0, quarantined = 0, leaseLost = 0;
  let catalogPromise: Promise<{ ok: boolean; rows: any[] }> | null = null;
  let publicCombosPromise: Promise<{ ok: boolean; rows: any[] }> | null = null;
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
  const loadPublicCombos = () => {
    if (!publicCombosPromise) publicCombosPromise = (async () => {
      try {
        const { data, error } = await supabase.rpc('get_public_storefront_product_combos_v2');
        if (error || !Array.isArray(data)) return { ok: false, rows: [] };
        return { ok: true, rows: data };
      } catch (_) { return { ok: false, rows: [] }; }
    })();
    return publicCombosPromise;
  };

  for (const row of rows) {
    const id = Number(row?.id);
    const senderHash = String(row?.sender_hash || '');
    const senderLeaseToken = String(row?.sender_lease_token || '');
    let senderLeaseReady = false;
    let senderLeaseLost = false;
    let heartbeatInFlight = false;
    let heartbeatPromise: Promise<void> | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    try {
      if (!Number.isSafeInteger(id) || id <= 0) { quarantined++; continue; }
      const { data: leaseRenewed, error: leaseError } = await supabase.rpc('whatsapp_ai_renew_sender_lease', {
        p_sender_hash: senderHash, p_lease_token: senderLeaseToken, p_lease_seconds: 1800,
      });
      if (leaseError || leaseRenewed !== true) { leaseLost++; continue; }
      senderLeaseReady = true;
      const assertSenderLease = async () => {
        if (heartbeatPromise) await heartbeatPromise;
        if (senderLeaseLost) throw new Error('sender lease ownership lost');
        const { data, error } = await supabase.rpc('whatsapp_ai_renew_sender_lease', {
          p_sender_hash: senderHash, p_lease_token: senderLeaseToken, p_lease_seconds: 1800,
        });
        if (error || data !== true) {
          senderLeaseLost = true;
          throw new Error('sender lease ownership lost');
        }
      };
      heartbeatTimer = setInterval(() => {
        if (heartbeatInFlight || senderLeaseLost) return;
        heartbeatInFlight = true;
        heartbeatPromise = (async () => {
          try {
            const { data, error } = await supabase.rpc('whatsapp_ai_renew_sender_lease', {
              p_sender_hash: senderHash, p_lease_token: senderLeaseToken, p_lease_seconds: 1800,
            });
            if (error || data !== true) senderLeaseLost = true;
          } catch (_) { senderLeaseLost = true; }
          finally { heartbeatInFlight = false; }
        })();
      }, 15_000);
      const incoming = await decryptWhatsappValue<any>(row.payload, encryptionKey);
      const originalTime = messageTime(String(incoming?.timestamp || ''));
      const expiresAt = originalTime + 24 * 60 * 60_000;
      const isWithinServiceWindow = !!originalTime && expiresAt > Date.now();
      // Una baja/reativación explícita es un evento de consentimiento aunque la
      // ventana de respuesta ya haya vencido. Con timestamp inválido se registra
      // el momento de procesamiento y nunca se habilita una respuesta saliente.
      const consentAt = new Date(originalTime || Date.now());
      const text = String(incoming?.text || '').slice(0,4000);

      // El consentimiento prevalece sobre la expiración del mensaje comercial.
      // El remitente se consulta únicamente mediante su HMAC.
      const { data: priorOptOut, error: optOutReadError } = await supabase
        .from('whatsapp_ai_opt_outs')
        .select('sender_hash')
        .eq('sender_hash', senderHash)
        .maybeSingle();
      if (optOutReadError) throw new Error('opt-out state read failed');
      if (priorOptOut) {
        // Repetir STOP/BAJA debe mantener el ledger cronológico actualizado,
        // pero jamás generar una segunda confirmación ni una salida fuera de ventana.
        const repeatedOptOutSource = detectWhatsAppOptOutRequest(text);
        if (repeatedOptOutSource) {
          await assertSenderLease();
          const { data: repeatedOptOut, error: repeatedOptOutError } = await supabase.rpc('whatsapp_ai_complete_opt_out_inbox', {
            p_id: id,
            p_sender_hash: senderHash,
            p_lease_token: senderLeaseToken,
            p_source: repeatedOptOutSource,
            p_opted_out_at: consentAt.toISOString(),
            p_outbox: null,
          });
          if (repeatedOptOutError || repeatedOptOut !== true) throw new Error('repeated opt-out completion failed');
          processed++;
          continue;
        }

        const optInSource = detectWhatsAppOptInRequest(text);
        if (optInSource) {
          let optInOutbox: Record<string, unknown> | null = null;
          if (isWithinServiceWindow) {
            const confirmation = 'Registramos tu solicitud para reactivar el asistente de Sirevya. Solo responderá las consultas que tú inicies durante la ventana de atención de WhatsApp; no enviaremos publicidad ni mensajes proactivos.';
            const encryptedConfirmation = await encryptWhatsappValue(confirmation, encryptionKey);
            const encryptedRecipient = await encryptWhatsappValue(String(incoming?.sender || ''), encryptionKey);
            optInOutbox = {
              inbox_id: id,
              dedupe_key: `wa:${String(row.provider_event_id).slice(0,256)}`,
              recipient_hash: senderHash,
              recipient_ciphertext: JSON.stringify(encryptedRecipient),
              payload: encryptedConfirmation,
              expires_at: new Date(expiresAt).toISOString(),
              allow_opt_out_confirmation: false,
            };
          }
          await assertSenderLease();
          const { data: optedIn, error: optInError } = await supabase.rpc('whatsapp_ai_complete_opt_in_inbox', {
            p_id: id,
            p_sender_hash: senderHash,
            p_lease_token: senderLeaseToken,
            p_source: optInSource,
            p_consented_at: consentAt.toISOString(),
            p_outbox: optInOutbox,
          });
          if (optInError || optedIn !== true) throw new Error('opt-in completion failed');
          processed++;
          continue;
        }

        const { data: suppressed, error: suppressError } = await supabase.rpc('whatsapp_ai_complete_suppressed_inbox', {
          p_id: id, p_sender_hash: senderHash, p_lease_token: senderLeaseToken,
        });
        if (suppressError || suppressed !== true) throw new Error('opt-out suppression failed');
        processed++;
        continue;
      }

      const optOutSource = detectWhatsAppOptOutRequest(text);
      if (optOutSource) {
        let optOutOutbox: Record<string, unknown> | null = null;
        if (isWithinServiceWindow) {
          const confirmation = 'Registramos tu solicitud para dejar de recibir mensajes automáticos de Sirevya por WhatsApp. No enviaremos más mensajes por este canal. Si más adelante deseas volver a contactarnos, puedes hacerlo desde sirevya.com.co.';
          const encryptedConfirmation = await encryptWhatsappValue(confirmation, encryptionKey);
          const encryptedRecipient = await encryptWhatsappValue(String(incoming?.sender || ''), encryptionKey);
          optOutOutbox = {
            inbox_id: id,
            dedupe_key: `wa:${String(row.provider_event_id).slice(0,256)}`,
            recipient_hash: senderHash,
            recipient_ciphertext: JSON.stringify(encryptedRecipient),
            payload: encryptedConfirmation,
            expires_at: new Date(expiresAt).toISOString(),
            allow_opt_out_confirmation: true,
          };
        }
        await assertSenderLease();
        const { data: optedOut, error: optOutError } = await supabase.rpc('whatsapp_ai_complete_opt_out_inbox', {
          p_id: id,
          p_sender_hash: senderHash,
          p_lease_token: senderLeaseToken,
          p_source: optOutSource,
          p_opted_out_at: consentAt.toISOString(),
          p_outbox: optOutOutbox,
        });
        if (optOutError || optedOut !== true) throw new Error('opt-out completion failed');
        processed++;
        continue;
      }

      // Solo consultas no relacionadas con consentimiento se ponen en cuarentena
      // al superar 24 horas. Nunca se abre la ventana ni se programa una salida.
      if (!isWithinServiceWindow) {
        const { data: quarantinedResult, error: quarantineError } = await supabase.rpc('whatsapp_ai_retry_inbox', {
          p_id: id, p_sender_hash: senderHash, p_lease_token: senderLeaseToken, p_delay_seconds: 60, p_quarantine: true,
        });
        if (quarantineError || quarantinedResult !== true) leaseLost++;
        else quarantined++;
        continue;
      }

      const messageType = String(incoming?.messageType || row.message_type || 'unknown').slice(0,32).toLowerCase();
      const mediaHandoff = buildUnsupportedMediaHandoff(messageType, text);
      const effectiveText = mediaHandoff?.safeText || text || (messageType === 'text' ? '' : 'tipo de mensaje no compatible');
      const intent = mediaHandoff ? 'human' : detectBotIntent(effectiveText);
      let catalogAvailable = true;
      let catalog: any[] = [];
      let activeCombos: any[] = [];
      let promotionsAvailable = true;
      if (needsCatalog(intent)) {
        const snapshot = await loadCatalog();
        catalogAvailable = snapshot.ok;
        catalog = snapshot.rows;
      }
      if (intent === 'promotion' && catalogAvailable) {
        const comboSnapshot = await loadPublicCombos();
        promotionsAvailable = comboSnapshot.ok;
        activeCombos = comboSnapshot.rows;
      }

      const { data: prior, error: conversationError } = await supabase.from('whatsapp_ai_conversations')
        .select('state,human_handoff,last_activity_at,expires_at,updated_at').eq('sender_hash', String(row.sender_hash)).maybeSingle();
      if (conversationError) throw new Error('conversation read failed');
      const activePrior = prior && new Date(prior.expires_at).getTime() > Date.now() ? prior : null;
      const state = activePrior?.human_handoff ? { ...(activePrior.state || {}), humanHandoff: true } : (activePrior?.state || {});

      let productDetails: any = null;
      if (intent === 'size' && catalogAvailable) {
        const candidate = selectSizeFollowupProduct(effectiveText, catalog, state?.lastProductId || '');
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

      let result = mediaHandoff ? {
        reply: mediaHandoff.reply,
        intent: 'human',
        handoff: true,
        handoffReason: mediaHandoff.reason,
        state: { ...state, humanHandoff: true, lastIntent: 'human' },
      } : replyToSirevyaMessage({ message: effectiveText, catalog, catalogAvailable, state, productDetails, activeCombos, promotionsAvailable });
      if (intent === 'recommendation' && catalogAvailable && !state?.humanHandoff && recommendationProvider.enabled) {
        try {
          const candidates = rankCatalogProducts(effectiveText, catalog, state?.lastProductId || '').map(item => item.product);
          const aiRequest = buildWhatsAppRecommendationRequest({ state, candidates });
          if (aiRequest) {
            await assertSenderLease();
            const aiResult = await recommendationProvider.generateStructured(aiRequest);
            await assertSenderLease();
            const selection = aiResult.ok ? validateWhatsAppRecommendationOutput(aiResult.output, candidates) : null;
            if (selection) {
              result = replyToSirevyaMessage({
                message: effectiveText,
                catalog,
                catalogAvailable,
                state,
                productDetails,
                preferredProductIds: selection.recommendedProductIds,
                responseTone: selection.tone,
              });
            }
          }
        } catch (_) {
          // Fail closed to the deterministic response; never log model input/output or retry an uncertain request.
        }
      }
      await assertSenderLease();
      const conversationState = buildConversationContext(state, result);
      const updatedAt = new Date().toISOString();
      const conversation = {
        sender_hash: String(row.sender_hash),
        state: conversationState,
        human_handoff: conversationState.humanHandoff,
        last_activity_at: new Date(Math.max(originalTime, Date.parse(String(prior?.last_activity_at || '')) || 0)).toISOString(),
        updated_at: updatedAt,
        expires_at: new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString(),
        base_updated_at: prior?.updated_at || null,
      };

      const encryptedBody = await encryptWhatsappValue(result.reply, encryptionKey);
      const encryptedRecipient = await encryptWhatsappValue(String(incoming?.sender || ''), encryptionKey);
      let handoff: Record<string, unknown> | null = null;
      if (result.handoff === true) {
        const handoffMessage = mediaHandoff?.queueMessage || effectiveText;
        const encryptedHandoffMessage = await encryptWhatsappValue(handoffMessage.slice(0,4000), encryptionKey);
        handoff = {
          inbox_id: id,
          sender_hash: String(row.sender_hash),
          recipient_ciphertext: encryptedRecipient,
          message_ciphertext: encryptedHandoffMessage,
          intent: String(result.intent || 'human').slice(0,40),
          reason: String(result.handoffReason || 'not_verifiable').slice(0,80),
          expires_at: new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString(),
        };
      }
      const outbox = {
        inbox_id: id,
        dedupe_key: `wa:${String(row.provider_event_id).slice(0,256)}`,
        recipient_hash: String(row.sender_hash),
        recipient_ciphertext: JSON.stringify(encryptedRecipient),
        payload: encryptedBody,
        expires_at: new Date(expiresAt).toISOString(),
      };
      await assertSenderLease();
      const { data: finished, error: finishError } = await supabase.rpc('whatsapp_ai_complete_inbox', {
        p_id: id,
        p_sender_hash: senderHash,
        p_lease_token: senderLeaseToken,
        p_intent: result.intent,
        p_conversation: conversation,
        p_outbox: outbox,
        p_handoff: handoff,
      });
      if (finishError || finished !== true) throw new Error('atomic inbox completion failed');
      processed++;
    } catch (_) {
      // Reintento acotado con cuarentena automática a ocho intentos; no registrar PII.
      if (!senderLeaseReady) {
        retryable++;
      } else {
        try {
          const { data: retryResult, error: retryError } = await supabase.rpc('whatsapp_ai_retry_inbox', {
            p_id: id, p_sender_hash: senderHash, p_lease_token: senderLeaseToken, p_delay_seconds: 60, p_quarantine: false,
          });
          if (retryError || retryResult !== true) leaseLost++;
          else if (Number(row.attempts) >= 8) quarantined++;
          else retryable++;
        } catch (_) { leaseLost++; }
      }
    } finally {
      if (heartbeatTimer !== null) clearInterval(heartbeatTimer);
      if (heartbeatPromise) await heartbeatPromise;
      if (senderHash && senderLeaseToken) {
        try {
          await supabase.rpc('whatsapp_ai_release_sender_lease', { p_sender_hash: senderHash, p_lease_token: senderLeaseToken });
        } catch (_) { /* el lease vence por sí solo si la liberación no llega */ }
      }
    }
  }
  return Response.json({ claimed: rows.length, processed, retryable, quarantined, lease_lost: leaseLost, sender: 'disabled', model: recommendationProvider.enabled ? 'enabled' : 'disabled' });
});
