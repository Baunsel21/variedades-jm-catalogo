import assert from 'node:assert/strict';
import { buildConversationContext, detectBotIntent, replyToSirevyaMessage, sanitizePublicCatalog, sanitizePublicCombos } from '../supabase/functions/whatsapp-ai/core.mjs';

const rawCatalog = [
  { id: '70d6700d-b8cb-44fa-9b09-ad7713b8035f', code: 'CAM-01', name: 'Camisola Luna', category: 'Camisones', quantity: 5, sale_price: '79900', colors: ['Negro','Rojo'], sizes: ['S','M'], variants: [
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

const comboRows = [
  { id: 'combo-active', rule_type: 'product_pair', product_a_id: '70d6700d-b8cb-44fa-9b09-ad7713b8035f', product_b_id: 'sku-accesorio', title: 'Combo Luna y Nube', message: '10% de descuento configurado en el catálogo.', discount_type: 'percent', discount_value: 10 },
  { id: 'combo-sold-out', rule_type: 'product_pair', product_a_id: '70d6700d-b8cb-44fa-9b09-ad7713b8035f', product_b_id: 'sku-agotado', title: 'No recomendar agotados' },
  { id: 'combo-ended', rule_type: 'product_pair', product_a_id: '70d6700d-b8cb-44fa-9b09-ad7713b8035f', product_b_id: 'sku-accesorio', end_at: new Date(Date.now() - 1000).toISOString(), title: 'Promoción vencida' },
  { id: 'combo-category', rule_type: 'category_pair', category_a: 'Camisones', category_b: 'Accesorios', title: 'Dos categorías', discount_type: 'fixed_amount', discount_value: 5000 },
  { id: 'combo-price', rule_type: 'product_pair', product_a_id: '70d6700d-b8cb-44fa-9b09-ad7713b8035f', product_b_id: 'sku-accesorio', title: 'Precio especial de pareja', discount_type: 'combo_price', combo_price: 60000 },
];
const publicCombos = sanitizePublicCombos(comboRows, catalog);
assert.deepEqual(publicCombos.map(combo => combo.id), ['combo-active','combo-category','combo-price'], 'solo combos activos con productos/categorías disponibles se pueden recomendar');

let state = {};
let result = replyToSirevyaMessage({ message: 'Hola', catalog, state });
assert.equal(result.intent, 'greeting');
state = buildConversationContext(state, result);

result = replyToSirevyaMessage({ message: '¿Tienes camisones?', catalog, state });
assert.equal(result.intent, 'recommendation');
assert.match(result.reply, /Camisola Luna/);
assert.match(result.reply, /https:\/\/sirevya\.com\.co\/productos\/70d6700d-b8cb-44fa-9b09-ad7713b8035f\//, 'las recomendaciones incluyen la ficha pública canónica del producto');
assert.doesNotMatch(result.reply, /Camisón agotado/);
state = buildConversationContext(state, result);

result = replyToSirevyaMessage({ message: 'Quiero comprar la Camisola Luna', catalog, state: {} });
assert.equal(result.intent, 'purchase', 'la intención de compra se reconoce sin confundirla con consulta de estado');
assert.match(result.reply, /elige el color y la talla disponibles/);
assert.match(result.reply, /agrégalo al carrito y continúa al checkout/);
assert.match(result.reply, /Ver producto: https:\/\/sirevya\.com\.co\/productos\/70d6700d-b8cb-44fa-9b09-ad7713b8035f\//);
assert.match(result.reply, /No compartas datos de pago por este chat/);
assert.equal(result.handoff, false, 'la guía de compra no requiere crear pedidos ni derivar automáticamente');
const purchaseFromPriorContext = replyToSirevyaMessage({ message: 'Quiero comprar', catalog, state: { lastProductId: '70d6700d-b8cb-44fa-9b09-ad7713b8035f' } });
assert.equal(purchaseFromPriorContext.intent, 'purchase');
assert.match(purchaseFromPriorContext.reply, /comprar Camisola Luna/);
assert.match(purchaseFromPriorContext.reply, /productos\/70d6700d-b8cb-44fa-9b09-ad7713b8035f\//, 'un producto previo aún disponible puede retomarse con seguridad');

const aiRanked = replyToSirevyaMessage({ message: '¿Tienes camisones?', catalog, state: {}, preferredProductIds: ['sku-accesorio'], responseTone: 'concise' });
assert.match(aiRanked.reply, /Opciones disponibles en el catálogo/);
assert.match(aiRanked.reply, /Bolsa Nube/);
assert.match(aiRanked.reply, /29\.900/);
assert.match(aiRanked.reply, /Ver producto: https:\/\/sirevya\.com\.co/, 'un SKU no UUID usa el catálogo oficial y nunca inventa una ficha');
assert.doesNotMatch(aiRanked.reply, /productos\/sku-accesorio/, 'no se construyen rutas profundas con SKU');
assert.doesNotMatch(aiRanked.reply, /Camisón agotado|precio inventado/,
  'La IA solo ordena IDs del catálogo disponible; las fichas y precios se componen desde el snapshot verificado.');
const invalidAIId = replyToSirevyaMessage({ message: '¿Tienes camisones?', catalog, state: {}, preferredProductIds: ['sku-agotado'] });
assert.doesNotMatch(invalidAIId.reply, /Camisón agotado/,
  'Un ID agotado o no incluido en el snapshot disponible no entra en la recomendación.');

result = replyToSirevyaMessage({ message: '¿Cuánto cuesta la Camisola Luna?', catalog, state });
assert.equal(result.intent, 'price');
assert.match(result.reply, /79\.900/);
assert.match(result.reply, /checkout confirma el valor vigente/);
assert.match(result.reply, /Ver producto: https:\/\/sirevya\.com\.co\/productos\/70d6700d-b8cb-44fa-9b09-ad7713b8035f\//);
state = buildConversationContext(state, result);

result = replyToSirevyaMessage({ message: '¿Qué colores tiene?', catalog, state });
assert.equal(result.intent, 'color');
assert.match(result.reply, /Negro, Rojo/);
assert.match(result.reply, /elegirla en el catálogo/);
assert.match(result.reply, /Ver producto: https:\/\/sirevya\.com\.co\/productos\/70d6700d-b8cb-44fa-9b09-ad7713b8035f\//);
state = buildConversationContext(state, result);

result = replyToSirevyaMessage({ message: '¿Hay talla M de la Camisola Luna?', catalog, state, productDetails: { id: '70d6700d-b8cb-44fa-9b09-ad7713b8035f', size_guide: 'Pecho: 88–94 cm; largo: 82 cm.' } });
assert.equal(result.intent, 'size');
assert.match(result.reply, /88–94 cm/);
assert.match(result.reply, /Ver producto: https:\/\/sirevya\.com\.co\/productos\/70d6700d-b8cb-44fa-9b09-ad7713b8035f\//);
assert.doesNotMatch(result.reply, /M equivale a/);
state = buildConversationContext(state, result);

result = replyToSirevyaMessage({ message: '¿Qué talla me recomiendas para la Camisola Luna?', catalog, state });
assert.equal(result.intent, 'size');
assert.match(result.reply, /tallas con existencia: S, M/);
assert.match(result.reply, /Ver producto: https:\/\/sirevya\.com\.co\/productos\/70d6700d-b8cb-44fa-9b09-ad7713b8035f\//);
assert.match(result.reply, /No puedo recomendar una talla exacta/);
state = buildConversationContext(state, result);

result = replyToSirevyaMessage({ message: '¿Qué promociones y combos tienes?', catalog, state, activeCombos: publicCombos });
assert.equal(result.intent, 'promotion');
assert.match(result.reply, /Combo Luna y Nube: Camisola Luna \+ Bolsa Nube/);
assert.match(result.reply, /Beneficio configurado: hasta 10% por pareja elegible/);
assert.match(result.reply, /hasta \$[\s\u00a0]*5\.000 de descuento por pareja elegible/);
assert.match(result.reply, /precio configurado de \$[\s\u00a0]*60\.000 por pareja, sujeto a elegibilidad/);
assert.match(result.reply, /10% de descuento configurado/);
assert.match(result.reply, /Productos de referencia: Ver producto: https:\/\/sirevya\.com\.co\/productos\/70d6700d-b8cb-44fa-9b09-ad7713b8035f\//, 'los combos también permiten abrir la ficha de los productos incluidos');
assert.match(result.reply, /precio final se confirman en el catálogo y el checkout/);
assert.doesNotMatch(result.reply, /70\.000/, 'no calcula un precio de combo que debe confirmar el checkout');
const comboPriceQuestion = replyToSirevyaMessage({ message: '¿Cuánto cuesta el combo de Camisola Luna y Bolsa Nube?', catalog, state: {}, activeCombos: publicCombos });
assert.equal(comboPriceQuestion.intent, 'promotion', 'una pregunta de precio que menciona combo prioriza la consulta de promociones');
assert.match(comboPriceQuestion.reply, /Combo Luna y Nube/);
assert.match(comboPriceQuestion.reply, /precio final se confirman en el catálogo y el checkout/);
assert.doesNotMatch(comboPriceQuestion.reply, /El precio mostrado actualmente para|Camisola Luna es \$|Bolsa Nube es \$/,
  'una pregunta por precio de combo no recibe por error el precio de un solo producto');
const flowRows = [{
  id: 'combo-flow', rule_type: 'flow_steps', title: 'Arma tu combo', message: 'Completa los dos pasos.',
  discount_type: 'none', steps: [
    { selection_type: 'product', product_id: '70d6700d-b8cb-44fa-9b09-ad7713b8035f' },
    { selection_type: 'category', category: 'Accesorios', is_gift: true },
  ],
}];
const flowCombos = sanitizePublicCombos(flowRows, catalog);
assert.equal(flowCombos.length, 1, 'flow_steps survives only when every configured step has an available catalog choice');
const flowPromotion = replyToSirevyaMessage({ message: '¿Qué ofertas tienes?', catalog, state: {}, activeCombos: flowCombos });
assert.match(flowPromotion.reply, /paso 1: Camisola Luna; paso 2: un producto de Accesorios \(regalo configurado\)/);
assert.match(flowPromotion.reply, /1 paso marcado como regalo en cada grupo elegible/);
assert.match(flowPromotion.reply, /Productos de referencia: Ver producto: https:\/\/sirevya\.com\.co\/productos\/70d6700d-b8cb-44fa-9b09-ad7713b8035f\//, 'los pasos de Arma tu combo enlazan a los productos de referencia sin calcular el precio final');
assert.doesNotMatch(flowPromotion.reply, /\$/, 'flow_steps explanation does not calculate a cart price');
const unavailableFlow = sanitizePublicCombos([{
  id: 'flow-unavailable', rule_type: 'flow_steps', discount_type: 'percent', discount_value: 15,
  steps: [{ selection_type: 'product', product_id: 'sku-agotado' }, { selection_type: 'category', category: 'Accesorios' }],
}], catalog);
assert.equal(unavailableFlow.length, 0, 'a flow requiring an unavailable product is not recommended');
const unavailablePromotions = replyToSirevyaMessage({ message: '¿Hay descuentos?', catalog, state: {}, promotionsAvailable: false });
assert.match(unavailablePromotions.reply, /no puedo verificar las promociones vigentes/);
assert.doesNotMatch(unavailablePromotions.reply, /10%|descuento de \$/);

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
assert.equal(detectBotIntent('¿Tienen promociones o combos?'), 'promotion');
assert.equal(detectBotIntent('Quiero comprar una camisola'), 'purchase');
assert.equal(detectBotIntent('¿Dónde está mi pedido?'), 'order_status', 'el seguimiento conserva prioridad frente a la intención de compra');
const purchaseWithoutProduct = replyToSirevyaMessage({ message: 'Quiero comprar', catalog, state: {} });
assert.equal(purchaseWithoutProduct.intent, 'clarify', 'no se elige un producto arbitrario si el cliente aún no lo identifica');
assert.match(purchaseWithoutProduct.reply, /¿Qué producto quieres comprar\?/);
assert.match(purchaseWithoutProduct.reply, /https:\/\/sirevya\.com\.co/);
const purchaseWithStaleContext = replyToSirevyaMessage({ message: 'Quiero comprar', catalog, state: { lastProductId: 'sku-agotado' } });
assert.equal(purchaseWithStaleContext.intent, 'clarify', 'un producto anterior agotado no se sustituye por otro producto arbitrario');
assert.match(purchaseWithStaleContext.reply, /¿Qué producto quieres comprar\?/);
console.log('PASS whatsapp_ai_conversation_regression: catálogo/variantes/stock, combos públicos activos, contexto, guía bajo demanda, FAQs y fail-closed.');
