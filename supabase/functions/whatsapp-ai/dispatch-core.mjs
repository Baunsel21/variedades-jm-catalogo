function retryAfterSeconds(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds < 0) return 60;
  return Math.min(Math.max(Math.ceil(seconds), 5), 3600);
}
function safeErrorCode(value, fallback) {
  const text = String(value || '').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0,80);
  return text || fallback;
}

/**
 * Adaptador puro y simulable. Meta no documenta idempotencia para POST /messages:
 * los resultados ambiguos se ponen en cuarentena, no se reenvían automáticamente.
 */
/**
 * @param {{fetchImpl?:typeof fetch,apiVersion?:string,phoneNumberId?:string,accessToken?:string,recipient?:string,text?:string,dedupeKey?:string,timeoutMs?:number}} [options]
 * @returns {Promise<{kind:'accepted',retryable:false,httpStatus:number,providerMessageId:string}|{kind:'retryable_error',retryable:true,httpStatus:number,retryAfterSeconds:number,errorCode:string}|{kind:'permanent_error'|'unknown_outcome',retryable:false,httpStatus?:number,errorCode:string}>}
 */
export async function sendWhatsAppText({ fetchImpl = globalThis.fetch, apiVersion, phoneNumberId, accessToken, recipient, text, dedupeKey, timeoutMs = 8_000 } = {}) {
  if (typeof fetchImpl !== 'function' || !/^v\d+\.\d+$/.test(String(apiVersion || '')) || !/^\d{5,32}$/.test(String(phoneNumberId || '')) || !String(accessToken || '') || !/^\d{7,20}$/.test(String(recipient || '')) || typeof text !== 'string' || !text.trim() || text.length > 4096) {
    return { kind: 'permanent_error', errorCode: 'invalid_or_incomplete_configuration', retryable: false };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.min(Math.max(Math.floor(Number(timeoutMs) || 8_000), 500), 15_000));
  const body = {
    messaging_product: 'whatsapp',
    to: recipient,
    type: 'text',
    text: { body: text },
    biz_opaque_callback_data: String(dedupeKey || '').slice(0,128),
  };
  try {
    const response = await fetchImpl(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    let payload = null;
    try { payload = await response.json(); } catch (_) { payload = null; }
    if (response.status === 429) {
      return { kind: 'retryable_error', retryable: true, httpStatus: 429, retryAfterSeconds: retryAfterSeconds(response.headers?.get?.('retry-after')), errorCode: safeErrorCode(payload?.error?.code, 'rate_limited') };
    }
    if (!response.ok) {
      const unknown = response.status >= 500 || response.status === 408;
      return { kind: unknown ? 'unknown_outcome' : 'permanent_error', retryable: false, httpStatus: response.status, errorCode: safeErrorCode(payload?.error?.code, unknown ? 'http_outcome_unknown' : `http_${response.status}`) };
    }
    const messageId = String(payload?.messages?.[0]?.id || '');
    if (!/^wamid[.\w:-]{1,250}$/.test(messageId)) return { kind: 'unknown_outcome', retryable: false, httpStatus: response.status, errorCode: 'missing_provider_message_id' };
    return { kind: 'accepted', retryable: false, httpStatus: response.status, providerMessageId: messageId };
  } catch (error) {
    return { kind: 'unknown_outcome', retryable: false, errorCode: error?.name === 'AbortError' ? 'send_timeout_unknown' : 'network_outcome_unknown' };
  } finally {
    clearTimeout(timeout);
  }
}

export function dispatcherIsEnabled(environment = {}) {
  return environment.WHATSAPP_SENDER_ENABLED === 'true'
    && !!environment.WHATSAPP_ACCESS_TOKEN
    && !!environment.WHATSAPP_PHONE_NUMBER_ID
    && /^v\d+\.\d+$/.test(String(environment.WHATSAPP_GRAPH_API_VERSION || ''))
    && !!environment.WHATSAPP_DISPATCHER_TOKEN
    && !!environment.WHATSAPP_DATA_ENCRYPTION_KEY
    && !!environment.SUPABASE_URL
    && !!environment.SUPABASE_SERVICE_ROLE_KEY;
}
