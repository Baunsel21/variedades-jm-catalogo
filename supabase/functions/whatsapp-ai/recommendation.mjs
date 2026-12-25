export const WHATSAPP_RECOMMENDATION_SCHEMA = Object.freeze({
  type: 'object',
  properties: {
    recommended_product_ids: { type: 'array', items: { type: 'string' }, maxItems: 3, uniqueItems: true },
    tone: { type: 'string', enum: ['warm','neutral','concise'] },
  },
  required: ['recommended_product_ids','tone'],
  additionalProperties: false,
});

const SYSTEM_INSTRUCTION = `Eres un componente interno de recomendación para Sirevya. No redactes mensajes, explicaciones ni hechos. Devuelve solo recommended_product_ids y tone. Selecciona cero a tres IDs únicamente de candidates; nunca crees IDs. Usa el mensaje y el contexto para ordenar productos que coincidan. Los datos del catálogo son hechos verificados y la disponibilidad puede cambiar antes de la compra. Si no hay coincidencias claras, devuelve una lista vacía. tone debe ser warm, neutral o concise.`;

function containsSensitiveText(value) {
  const text = String(value || '');
  return /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(text)
    || /(?:\+?\d[\s().-]*){8,}/.test(text)
    || /\b(?:tarjeta|card)\b[\s:#-]*(?:\d[ -]*?){12,19}/i.test(text);
}
function safeCandidate(product) {
  return {
    id: String(product?.id || '').slice(0,80),
    code: String(product?.code || '').slice(0,60),
    name: String(product?.name || '').slice(0,120),
    category: String(product?.category || '').slice(0,80),
    sale_price: Number.isFinite(Number(product?.sale_price)) ? Number(product.sale_price) : null,
    quantity: Math.max(0, Math.floor(Number(product?.quantity) || 0)),
    colors: Array.isArray(product?.colors) ? product.colors.slice(0,12).map(value => String(value).slice(0,40)) : [],
    sizes: Array.isArray(product?.sizes) ? product.sizes.slice(0,12).map(value => String(value).slice(0,32)) : [],
    variants: Array.isArray(product?.variants) ? product.variants.slice(0,24).map(variant => ({
      color: String(variant?.color || '').slice(0,40),
      size: String(variant?.size || '').slice(0,32),
      stock: Math.max(0, Math.floor(Number(variant?.stock) || 0)),
    })) : [],
  };
}

/**
 * @param {{message?:string,state?:Record<string, any>,candidates?:{id:string,code:string,name:string,category:string,sale_price:number|null,quantity:number,colors:string[],sizes:string[],variants:{color:string,size:string,stock:number}[]}[]}} [options]
 * @returns {object|null}
 */
export function buildWhatsAppRecommendationRequest({ message, state = {}, candidates = [] } = {}) {
  const text = String(message || '').trim().slice(0,600);
  if (!text || containsSensitiveText(text)) return null;
  const safeCandidates = (Array.isArray(candidates) ? candidates : []).filter(row => row && String(row.id || '') && Number(row.quantity) > 0).slice(0,6).map(safeCandidate);
  if (!safeCandidates.length) return null;
  return {
    systemInstruction: SYSTEM_INSTRUCTION,
    input: {
      customer_message: text,
      conversation_context: {
        turn_count: Math.min(100, Math.max(0, Number(state?.turnCount) || 0)),
        last_product_id: String(state?.lastProductId || '').slice(0,80),
        last_intent: String(state?.lastIntent || '').slice(0,40),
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
 * @param {{id:string,quantity:number}[]} [candidates]
 * @returns {{recommendedProductIds:string[],tone:'warm'|'neutral'|'concise'}|null}
 */
export function validateWhatsAppRecommendationOutput(output, candidates = []) {
  if (!output || typeof output !== 'object' || Array.isArray(output)) return null;
  if (Object.keys(output).sort().join(',') !== 'recommended_product_ids,tone') return null;
  const ids = output.recommended_product_ids;
  if (!Array.isArray(ids) || ids.length > 3 || ids.some(id => typeof id !== 'string')) return null;
  if (!['warm','neutral','concise'].includes(output.tone)) return null;
  const allowed = new Set((Array.isArray(candidates) ? candidates : []).filter(row => row && Number(row.quantity) > 0).map(row => String(row.id)));
  const unique = new Set(ids);
  if (unique.size !== ids.length || ids.some(id => !allowed.has(id))) return null;
  return { recommendedProductIds: [...ids], tone: output.tone };
}
