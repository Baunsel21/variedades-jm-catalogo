import assert from 'node:assert/strict';
import { createJsonModelProvider } from '../supabase/functions/whatsapp-ai/provider.mjs';
import { buildWhatsAppRecommendationRequest, validateWhatsAppRecommendationOutput } from '../supabase/functions/whatsapp-ai/recommendation.mjs';

const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
const response = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: name => headers[name.toLowerCase()] || null },
  async json() { return body; },
});

const disabled = createJsonModelProvider({ provider: 'openai', model: 'test-model', apiKey: '', enabled: true, fetchImpl: async () => { throw new Error('must not call'); } });
assert.equal(disabled.enabled, false, 'El proveedor permanece apagado sin credencial de servidor.');
assert.deepEqual(await disabled.generateStructured({}), { ok: false, code: 'disabled', retryable: false });

for (const provider of ['openai','anthropic']) {
  let requestSeen;
  const fake = createJsonModelProvider({
    provider, model: 'synthetic-model', apiKey: 'synthetic-secret-not-real', enabled: true,
    fetchImpl: async (url, options) => {
      requestSeen = { url, options };
      return provider === 'openai'
        ? response(200, { status: 'completed', output_text: '{"ok":true}' }, { 'x-request-id': 'synthetic-openai-request' })
        : response(200, { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"ok":true}' }] }, { 'request-id': 'synthetic-anthropic-request' });
    },
  });
  const result = await fake.generateStructured({ systemInstruction: 'solo JSON', input: { query: 'sintético' }, schema, maxOutputTokens: 100 });
  assert.equal(result.ok, true, `${provider}: acepta una respuesta JSON válida del fake.`);
  assert.deepEqual(result.output, { ok: true });
  assert.equal(result.model, 'synthetic-model');
  assert.equal(requestSeen.options.method, 'POST');
  assert.ok(requestSeen.options.headers.authorization || requestSeen.options.headers['x-api-key']);
  assert.equal(requestSeen.options.body.includes('synthetic-secret-not-real'), false, 'La clave no se filtra en el cuerpo.');
  assert.ok(requestSeen.url.includes(provider === 'openai' ? 'api.openai.com/v1/responses' : 'api.anthropic.com/v1/messages'));
  const body = JSON.parse(requestSeen.options.body);
  assert.equal(body.store, provider === 'openai' ? false : undefined, 'OpenAI no guarda estado de respuesta en la API.');
  assert.equal(body.max_output_tokens ?? body.max_tokens, 100, 'El límite de salida se traduce a cada API.');
}

for (const [status, body, expected, retryable] of [
  [401, { error: { message: 'bad key' } }, 'authentication', false],
  [429, { error: { type: 'rate_limit_error' } }, 'rate_limited', true],
  [429, { error: { code: 'billing_hard_limit_reached' } }, 'quota_or_spend_limit', false],
  [503, { error: { message: 'busy' } }, 'overloaded', true],
]) {
  const provider = createJsonModelProvider({ provider: 'openai', model: 'synthetic', apiKey: 'synthetic', enabled: true, fetchImpl: async () => response(status, body, { 'retry-after': '2' }) });
  const result = await provider.generateStructured({ systemInstruction: 'test', input: {}, schema });
  assert.equal(result.code, expected);
  assert.equal(result.retryable, retryable);
  if (retryable) assert.equal(result.retryAfterMs, 2000);
}

const catalog = [
  { id: 'p-1', code: 'CAM-1', name: 'Camisola Luna', category: 'Camisones', sale_price: 79900, quantity: 2, colors: ['Rojo'], sizes: ['M'], variants: [{ color: 'Rojo', size: 'M', stock: 2 }] },
  { id: 'p-0', code: 'CAM-0', name: 'Camisón agotado', category: 'Camisones', sale_price: 50000, quantity: 0, colors: [], sizes: [], variants: [] },
];
const request = buildWhatsAppRecommendationRequest({ message: 'Busco una camisola roja', state: { turnCount: 3, lastProductId: 'p-1' }, candidates: catalog });
assert.ok(request);
assert.equal(request.input.candidates.length, 1, 'Solo se envían productos disponibles verificados.');
assert.deepEqual(request.input.conversation_context, { turn_count: 3, last_product_id: 'p-1', last_intent: '' });
assert.equal(buildWhatsAppRecommendationRequest({ message: 'Mi teléfono es +57 300 123 4567', candidates: catalog }), null,
  'No se envía texto con teléfono detectable al proveedor.');
assert.equal(buildWhatsAppRecommendationRequest({ message: 'mi correo ana@example.com', candidates: catalog }), null,
  'No se envía texto con correo detectable al proveedor.');
assert.deepEqual(validateWhatsAppRecommendationOutput({ recommended_product_ids: ['p-1'], tone: 'warm' }, catalog), { recommendedProductIds: ['p-1'], tone: 'warm' });
assert.equal(validateWhatsAppRecommendationOutput({ recommended_product_ids: ['p-0'], tone: 'warm' }, catalog), null, 'Rechaza productos agotados.');
assert.equal(validateWhatsAppRecommendationOutput({ recommended_product_ids: ['invented'], tone: 'warm' }, catalog), null, 'Rechaza IDs inventados.');
assert.equal(validateWhatsAppRecommendationOutput({ recommended_product_ids: ['p-1'], tone: 'warm', reply: 'inventado' }, catalog), null, 'No acepta prosa libre generada por el modelo.');

console.log('PASS whatsapp_ai_provider_adapter_regression: fake OpenAI/Anthropic, configuración apagada, JSON estructurado, errores normalizados y recomendaciones limitadas a catálogo disponible.');
