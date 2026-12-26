export const WHATSAPP_RECOMMENDATION_SCHEMA = Object.freeze({
  type: 'object',
  properties: {
    recommended_product_ids: { type: 'array', items: { type: 'string' }, maxItems: 3, uniqueItems: true },
    tone: { type: 'string', enum: ['warm','neutral','concise'] },
  },
  required: ['recommended_product_ids','tone'],
  additionalProperties: false,
});

const SYSTEM_INSTRUCTION = `Eres un componente interno de recomendación para Sirevya. No redactes mensajes, explicaciones ni hechos. Devuelve solo recommended_product_ids y tone. Selecciona cero a tres IDs únicamente de candidates; nunca crees IDs. Usa exclusivamente el contexto estructurado permitido y el catálogo público para ordenar productos que coincidan. Los datos del catálogo son hechos verificados y la disponibilidad puede cambiar antes de la compra. Si no hay coincidencias claras, devuelve una lista vacía. tone debe ser warm, neutral o concise.`;
const ALLOWED_INTENTS = new Set([
  'recommendation','price','availability','color','size','shipping','payments','care',
  'returns','hours','location','privacy','order_status','contact','help','greeting',
  'unknown','human','clarify','purchase',
]);

function safeId(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const id = String(value);
  return /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(id) ? id : '';
}

function safeLabel(value, maxLength) {
  if (typeof value !== 'string') return '';
  const label = value.trim();
  if (!label || label.length > maxLength || /[\u0000-\u001f\u007f]/u.test(label)) return '';
  return label;
}

function safeLabelList(value, maxItems, maxLength) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, maxItems).map(item => safeLabel(item, maxLength)).filter(Boolean);
}

function safeCandidate(product) {
  const id = safeId(product?.id);
  const name = safeLabel(product?.name, 120);
  const category = safeLabel(product?.category, 80);
  const quantity = product?.quantity;
  const salePrice = product?.sale_price;
  if (!id || !name || typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1_000_000) return null;
  if (salePrice !== null && (typeof salePrice !== 'number' || !Number.isFinite(salePrice) || salePrice < 0)) return null;
  return {
    id,
    name,
    category,
    sale_price: salePrice,
    quantity,
    colors: safeLabelList(product?.colors, 8, 40),
    sizes: safeLabelList(product?.sizes, 8, 32),
  };
}

/**
 * Construye una petición IA a partir de estado allowlisted y filas del catálogo público.
 * Nunca acepta ni serializa el texto libre del cliente.
 * @param {{state?:Record<string, any>,candidates?:unknown[]}} [options]
 * @returns {object|null}
 */
export function buildWhatsAppRecommendationRequest({ state = {}, candidates = [] } = {}) {
  const safeCandidates = [];
  const seenIds = new Set();
  for (const row of Array.isArray(candidates) ? candidates : []) {
    const candidate = row && typeof row === 'object' ? safeCandidate(row) : null;
    if (!candidate || seenIds.has(candidate.id)) continue;
    seenIds.add(candidate.id);
    safeCandidates.push(candidate);
    if (safeCandidates.length === 3) break;
  }
  if (!safeCandidates.length) return null;

  const candidateIds = new Set(safeCandidates.map(product => product.id));
  const rawTurnCount = state?.turnCount;
  const turnCount = typeof rawTurnCount === 'number' && Number.isFinite(rawTurnCount)
    ? Math.min(100, Math.max(0, Math.floor(rawTurnCount)))
    : 0;
  const requestedLastProductId = safeId(state?.lastProductId);
  const requestedLastIntent = typeof state?.lastIntent === 'string' ? state.lastIntent : '';
  return {
    systemInstruction: SYSTEM_INSTRUCTION,
    input: {
      task: 'catalog_recommendation',
      conversation_context: {
        turn_count: turnCount,
        last_product_id: candidateIds.has(requestedLastProductId) ? requestedLastProductId : '',
        last_intent: ALLOWED_INTENTS.has(requestedLastIntent) ? requestedLastIntent : '',
      },
      candidates: safeCandidates,
    },
    schema: WHATSAPP_RECOMMENDATION_SCHEMA,
    schemaName: 'sirevya_catalog_recommendation',
    maxOutputTokens: 160,
  };
}

/**
 * @param {unknown} output
 * @param {unknown[]} [candidates]
 * @returns {{recommendedProductIds:string[],tone:'warm'|'neutral'|'concise'}|null}
 */
export function validateWhatsAppRecommendationOutput(output, candidates = []) {
  if (!output || typeof output !== 'object' || Array.isArray(output)) return null;
  if (Object.keys(output).sort().join(',') !== 'recommended_product_ids,tone') return null;
  const ids = output.recommended_product_ids;
  if (!Array.isArray(ids) || ids.length > 3 || ids.some(id => typeof id !== 'string' || !safeId(id))) return null;
  if (!['warm','neutral','concise'].includes(output.tone)) return null;
  const allowed = new Set((Array.isArray(candidates) ? candidates : [])
    .map(row => row && typeof row === 'object' ? safeCandidate(row) : null)
    .filter(Boolean)
    .map(row => row.id));
  const unique = new Set(ids);
  if (unique.size !== ids.length || ids.some(id => !allowed.has(id))) return null;
  return { recommendedProductIds: [...ids], tone: output.tone };
}
