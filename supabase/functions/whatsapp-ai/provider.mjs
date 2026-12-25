const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses';
const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages';

function retryAfterMilliseconds(value) {
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(Math.round(seconds * 1000), 3_600_000);
  const date = Date.parse(String(value || ''));
  return Number.isFinite(date) ? Math.min(Math.max(0, date - Date.now()), 3_600_000) : undefined;
}
function providerFailure(status, body, retryAfter) {
  const code = String(body?.error?.code || body?.error?.type || body?.type || '').toLowerCase();
  const message = String(body?.error?.message || body?.message || '').toLowerCase();
  if (status === 401 || status === 403) return { ok: false, code: 'authentication', retryable: false, providerStatus: status };
  if (status === 429 && /billing|quota|spend|credit/.test(`${code} ${message}`)) return { ok: false, code: 'quota_or_spend_limit', retryable: false, providerStatus: status };
  if (status === 429) return { ok: false, code: 'rate_limited', retryable: true, retryAfterMs: retryAfter, providerStatus: status };
  if (status === 400 && /context|token limit|too many tokens/.test(`${code} ${message}`)) return { ok: false, code: 'context_limit', retryable: false, providerStatus: status };
  if (status >= 500) return { ok: false, code: 'overloaded', retryable: true, retryAfterMs: retryAfter, providerStatus: status };
  return { ok: false, code: status === 400 ? 'invalid_request' : 'provider_error', retryable: false, providerStatus: status };
}
function openAIText(body) {
  if (typeof body?.output_text === 'string') return body.output_text;
  for (const item of Array.isArray(body?.output) ? body.output : []) {
    for (const part of Array.isArray(item?.content) ? item.content : []) {
      if (part?.type === 'output_text' && typeof part.text === 'string') return part.text;
    }
  }
  return '';
}
function parseObject(text) {
  if (!text || text.length > 32_000) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch (_) { return null; }
}

/**
 * Contrato compartido de generación JSON. La selección del proveedor y modelo
 * pertenece a configuración de servidor. En pruebas se inyecta fetchImpl.
 */
export function createJsonModelProvider({ provider = 'disabled', model = '', apiKey = '', enabled = false, fetchImpl = globalThis.fetch, timeoutMs = 4_000 } = {}) {
  const name = String(provider || 'disabled').trim().toLowerCase();
  const modelId = String(model || '').trim();
  const secret = String(apiKey || '').trim();
  const timeout = Math.min(Math.max(Math.floor(Number(timeoutMs) || 4_000), 500), 10_000);
  const configured = enabled === true && ['openai','anthropic'].includes(name) && !!modelId && !!secret && typeof fetchImpl === 'function';
  if (!configured) {
    return Object.freeze({ enabled: false, provider: 'disabled', model: '', async generateStructured() { return { ok: false, code: 'disabled', retryable: false }; } });
  }

  return Object.freeze({
    enabled: true,
    provider: name,
    model: modelId,
    async generateStructured({ systemInstruction, input, schema, schemaName = 'sirevya_output', maxOutputTokens = 256 } = {}) {
      if (typeof systemInstruction !== 'string' || !systemInstruction.trim() || !input || typeof input !== 'object' || !schema || typeof schema !== 'object') {
        return { ok: false, code: 'invalid_request', retryable: false };
      }
      const maxTokens = Math.min(Math.max(Math.floor(Number(maxOutputTokens) || 256), 32), 1024);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      const url = name === 'openai' ? OPENAI_RESPONSES_URL : ANTHROPIC_MESSAGES_URL;
      const headers = name === 'openai'
        ? { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }
        : { 'x-api-key': secret, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
      const body = name === 'openai'
        ? { model: modelId, input: [{ role: 'system', content: systemInstruction }, { role: 'user', content: JSON.stringify(input) }], text: { format: { type: 'json_schema', name: schemaName, strict: true, schema } }, max_output_tokens: maxTokens, store: false }
        : { model: modelId, system: systemInstruction, messages: [{ role: 'user', content: JSON.stringify(input) }], output_config: { format: { type: 'json_schema', name: schemaName, schema } }, max_tokens: maxTokens };
      try {
        const response = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal });
        let payload = null;
        try { payload = await response.json(); } catch (_) { payload = null; }
        const requestId = response.headers?.get?.('x-request-id') || response.headers?.get?.('request-id') || undefined;
        if (!response.ok) return { ...providerFailure(response.status, payload, retryAfterMilliseconds(response.headers?.get?.('retry-after'))), providerRequestId: requestId };
        const finish = name === 'openai' ? String(payload?.status || '') : String(payload?.stop_reason || '');
        if ((name === 'openai' && finish && finish !== 'completed') || (name === 'anthropic' && finish && finish !== 'end_turn')) {
          return { ok: false, code: finish === 'incomplete' || finish === 'max_tokens' ? 'incomplete' : 'refusal', retryable: false, providerStatus: response.status, providerRequestId: requestId };
        }
        const text = name === 'openai' ? openAIText(payload) : (Array.isArray(payload?.content) ? payload.content.find(part => part?.type === 'text')?.text || '' : '');
        const output = parseObject(text);
        if (!output) return { ok: false, code: 'incomplete', retryable: false, providerStatus: response.status, providerRequestId: requestId };
        return { ok: true, output, provider: name, model: modelId, finishReason: 'complete', providerRequestId: requestId };
      } catch (error) {
        const timeoutUnknown = error?.name === 'AbortError';
        return { ok: false, code: timeoutUnknown ? 'timeout_unknown_outcome' : 'provider_error', retryable: false };
      } finally {
        clearTimeout(timer);
      }
    },
  });
}
