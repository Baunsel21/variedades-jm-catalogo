import assert from 'node:assert/strict';
import { buildConversationContext, detectBotIntent, replyToSirevyaMessage, sanitizePublicCatalog } from '../supabase/functions/whatsapp-ai/core.mjs';

const rawCatalog = [
  { id: 'sku-camisola-1', code: 'CAM-01', name: 'Camisola Luna', category: 'Camisones', quantity: 5, sale_price: '79900', colors: ['Negro','Rojo'], sizes: ['S','M'], variants: [
    { color: 'Negro', size: 'S', stock: 2 }, { color: 'Rojo', size: 'M', stock: 3 }, { color: 'Rojo', size: 'S', stock: 0 },
  ] },
  { id: 'sku-agotado', code: 'CAM-00', name: 'Camisón agotado', category: 'Camisones', quantity: 0, sale_price: 50000, variants: [{ color: 'Azul', size: 'M', stock: 8 }] },
  { id: 'sku-accesorio', code: 'ACC-12', name: 'Bolsa Nube', category: 'Accesorios', quantity: 4, sale_price: 29900, colors: ['Beige'], sizes: [], variants: [] },
];
const catalog = sanitizePublicCatalog(rawCatalog);
assert.equal(catalog.length, 2, 'productos agotados se excluyen aunque su JSONB antiguo informe stock');
assert.equal(catalog[0].quantity, 5);
assert.deepEqual(catalog[0].variants.map(v => `${v.color}/${v.size}:${v.stock}`), ['Negro/S:2','Rojo/M:3']);
assert.equal(catalog[0].description, '', 'la lista pública no inventa/despliega descripciones');

let state = {};
let result = replyToSirevyaMessage({ message: 'Hola', catalog, state });
assert.equal(result.intent, 'greeting');
state = buildConversationContext(state, result);

result = replyToSirevyaMessage({ message: '¿Tienes camisones?', catalog, state });
assert.equal(result.intent, 'recommendation');
assert.match(result.reply, /Camisola Luna/);
assert.doesNotMatch(result.reply, /Camisón agotado/);
state = buildConversationContext(state, result);

const aiRanked = replyToSirevyaMessage({ message: '¿Tienes camisones?', catalog, state: {}, preferredProductIds: ['sku-accesorio'], responseTone: 'concise' });
assert.match(aiRanked.reply, /Opciones disponibles en el catálogo/);
assert.match(aiRanked.reply, /Bolsa Nube/);
assert.match(aiRanked.reply, /29\.900/);
assert.doesNotMatch(aiRanked.reply, /Camisón agotado|precio inventado/,
  'La IA solo ordena IDs del catálogo disponible; las fichas y precios se componen desde el snapshot verificado.');
const invalidAIId = replyToSirevyaMessage({ message: '¿Tienes camisones?', catalog, state: {}, preferredProductIds: ['sku-agotado'] });
assert.doesNotMatch(invalidAIId.reply, /Camisón agotado/,
  'Un ID agotado o no incluido en el snapshot disponible no entra en la recomendación.');

result = replyToSirevyaMessage({ message: '¿Cuánto cuesta la Camisola Luna?', catalog, state });
assert.equal(result.intent, 'price');
assert.match(result.reply, /79\.900/);
assert.match(result.reply, /checkout confirma el valor vigente/);
state = buildConversationContext(state, result);

result = replyToSirevyaMessage({ message: '¿Qué colores tiene?', catalog, state });
assert.equal(result.intent, 'color');
assert.match(result.reply, /Negro, Rojo/);
assert.match(result.reply, /elegirla en el catálogo/);
state = buildConversationContext(state, result);

result = replyToSirevyaMessage({ message: '¿Hay talla M de la Camisola Luna?', catalog, state, productDetails: { id: 'sku-camisola-1', size_guide: 'Pecho: 88–94 cm; largo: 82 cm.' } });
assert.equal(result.intent, 'size');
assert.match(result.reply, /88–94 cm/);
assert.doesNotMatch(result.reply, /M equivale a/);
state = buildConversationContext(state, result);

result = replyToSirevyaMessage({ message: '¿Qué talla me recomiendas para la Camisola Luna?', catalog, state });
assert.equal(result.intent, 'size');
assert.match(result.reply, /tallas con existencia: S, M/);
assert.match(result.reply, /No puedo recomendar una talla exacta/);
state = buildConversationContext(state, result);

for (const [message, intent, expected] of [
  ['¿Puedo pagar con PSE o Nequi?', 'payments', /checkout de Wompi/],
  ['¿Cuánto cuesta el envío?', 'shipping', /muestra la tarifa/],
  ['¿Cómo cuido la prenda?', 'care', /etiqueta específica/],
  ['¿Puedo hacer un cambio?', 'returns', /cambios, devoluciones/],
  ['¿Cuál es el horario de atención?', 'hours', /No tengo un horario/],
  ['¿Dónde puedo recogerlo?', 'location', /dirección física/],
  ['¿Cómo usan mis datos personales?', 'privacy', /política de privacidad/],
]) {
  result = replyToSirevyaMessage({ message, catalog, state });
  assert.equal(result.intent, intent, message);
  assert.match(result.reply, expected, message);
  assert.equal(result.handoff, false, message);
}

result = replyToSirevyaMessage({ message: '¿Me confirmas que ya pagué?', catalog, state });
assert.equal(detectBotIntent('¿Me confirmas que ya pagué?'), 'unknown');
assert.equal(result.intent, 'human', 'una intención desconocida se deriva a una persona en la respuesta final');
assert.equal(result.handoff, true);
assert.match(result.reply, /atención humana/);
state = buildConversationContext(state, result);
assert.equal(state.humanHandoff, true);
result = replyToSirevyaMessage({ message: '¿Y el precio?', catalog, state });
assert.equal(result.handoff, true, 'no continuar automatizando después de transferir');

result = replyToSirevyaMessage({ message: '¿Hay stock de Camisola Luna?', catalogAvailable: false, state: {} });
assert.match(result.reply, /no puedo verificar el catálogo en vivo/);
assert.doesNotMatch(result.reply, /5 unidades|79\.900/);

assert.equal(detectBotIntent('¿Cuándo llega a Cali?'), 'shipping');
assert.equal(detectBotIntent('¿A qué hora atienden?'), 'hours');
assert.equal(detectBotIntent('hablar con una persona'), 'human');
assert.equal(detectBotIntent('¿Vendes camisones?'), 'recommendation');
assert.equal(detectBotIntent('¿Tienes talla M?'), 'size', 'la pregunta de talla específica conserva prioridad sobre el catálogo genérico');
assert.equal(detectBotIntent('¿Tienes PSE?'), 'payments', 'la pregunta de pago conserva prioridad sobre el catálogo genérico');
console.log('PASS whatsapp_ai_conversation_regression: 14 turnos sintéticos, catálogo/variantes/stock, contexto, guía bajo demanda, FAQs y fail-closed.');
