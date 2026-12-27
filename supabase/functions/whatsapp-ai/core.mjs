const STOP_WORDS = new Set(['hola','buenas','buenos','dias','tardes','noches','quiero','quisiera','por','favor','tienes','tiene','hay','me','la','el','los','las','un','una','de','del','en','para','con','que','es','son','mi','tu','su','como','cuanto','cuesta','vale','venden','mostrar','muestrame','ver','saber','necesito','donde','cuando','si','disponible','disponibilidad','producto','productos','esa','ese','esto','esa','anterior','misma','mismo','algo','algun','alguna','bonito','bonita','ayuda','recomiendas','recomiendame']);
const INTENT_WORDS = new Set(['precio','precios','valor','talla','tallas','medida','medidas','color','colores','stock','existencia','recomendar','recomiendas','envio','envios','pago','pagos','pse','nequi','tarjeta','contraentrega','cuidado','lavar','lavado','devolucion','devoluciones','cambio','cambios','garantia','asesor','humano','persona','agente','horario','direccion','privacidad','pedido','estado','promocion','promociones','promo','oferta','ofertas','descuento','descuentos','combo','combos','rebaja','rebajas','comprar','compra','adquirir','agregar','carrito','hacer']);
const CATALOG_QUERY_VERBS = new Set(['tienen','vendes','venden','manejas','maneja','manejan']);
const PUBLIC_EMAIL = 'sirevya99@gmail.com';
const STOREFRONT = 'https://sirevya.com.co';

/** @typedef {{id:string,code:string,name:string,category:string,sale_price:number|null,quantity:number,colors:string[],sizes:string[],variants:{color:string,size:string,stock:number}[],description:string,size_guide:string}} CatalogProduct */
/** @typedef {Record<string, any>} BotState */
/** @typedef {{reply:string,intent:string,handoff:boolean,state:BotState,handoffReason?:string}} BotReply */

export const SIREVYA_BOT_SYSTEM_INSTRUCTIONS = `Eres el asistente virtual de ventas de Sirevya, una tienda colombiana de moda y accesorios. Responde en español cálido, claro y breve. Usa solo el catálogo público consultado y los datos comerciales explícitos entregados en el contexto. Nunca inventes nombres, códigos, precios, tallas, colores, existencias, composición, medidas, descuentos, tarifas, plazos, cobertura, horarios, condiciones legales, estados de pedido o pagos. Disponibilidad y precio son una consulta puntual y pueden cambiar antes del checkout. Si un dato no está confirmado, dilo y ofrece atención humana. No pidas ni aceptes números completos de tarjeta, contraseñas, códigos de verificación ni datos financieros sensibles por el chat. Si la persona quiere comprar, comparte la ficha pública canónica del producto cuando el ID sea válido y guía a elegir variante, carrito y checkout oficial; si no puedes validar la ficha, comparte solo el catálogo oficial. No crees pedidos, reservas de inventario ni cobros, y no confirmes compras o pagos. Para medios de pago, indica que el checkout Wompi muestra las opciones realmente habilitadas; la tienda no puede forzar tarjeta, PSE o Nequi con su formulario actual. La tarifa y cobertura de envío se verifican en el checkout. Para talla, usa únicamente la guía del producto cargada bajo demanda; si no existe, no adivines equivalencias ni medidas. No publiques horarios, dirección física o punto de recogida sin fuente confirmada. Si la persona solicita atención humana o el tema no puede resolverse con datos verificados, deriva la consulta sin insistir en una respuesta automática.`;

export function normalizeBotText(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9\s|_-]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Detects explicit customer opt-out commands. Exact phrases avoid treating a
 * normal product question that merely mentions "stop" or "cancelar" as a BAJA.
 * @returns {'stop'|'baja'|'unsubscribe'|null}
 */
export function detectWhatsAppOptOutRequest(message) {
  const text = normalizeBotText(message);
  if (!text) return null;
  if (/^(stop|baja|unsubscribe)(?: por favor)?$/.test(text)) {
    if (text.startsWith('baja')) return 'baja';
    if (text.startsWith('unsubscribe')) return 'unsubscribe';
    return 'stop';
  }
  if (/^(cancelar(?: mensajes)?|no mas mensajes|no quiero recibir mensajes|no deseo recibir mensajes|dejar de recibir mensajes)(?: por favor)?$/.test(text)) {
    return 'baja';
  }
  return null;
}

/**
 * A customer can explicitly reactivate only customer-initiated support replies.
 * This is never an opt-in to marketing, abandoned-cart messages, or proactive sends.
 * @returns {'customer_keyword_start'|null}
 */
export function detectWhatsAppOptInRequest(message) {
  const text = normalizeBotText(message);
  if (/^(start|iniciar|reanudar|reactivar)(?: por favor)?$/.test(text)) return 'customer_keyword_start';
  return null;
}
function asArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; } catch (_) { return []; }
  }
  return [];
}

/** @param {unknown} rows @returns {CatalogProduct[]} */
export function sanitizePublicCatalog(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map(row => {
    if (!row || typeof row !== 'object') return null;
    const quantity = Math.max(0, Math.floor(Number(row.quantity) || 0));
    if (quantity <= 0) return null;
    const rawVariants = asArray(row.variants);
    const variants = rawVariants.map(variant => ({
      color: String(variant?.color ?? '').trim(),
      size: String(variant?.size ?? '').trim(),
      stock: Math.max(0, Math.floor(Number(variant?.stock) || 0)),
    })).filter(variant => variant.stock > 0);
    const rawSalePrice = row.sale_price;
    const salePrice = rawSalePrice == null || (typeof rawSalePrice === 'string' && rawSalePrice.trim() === '')
      ? null
      : Number(rawSalePrice);
    const variantProduct = rawVariants.length > 0;
    const available = variantProduct ? variants.reduce((sum, variant) => sum + variant.stock, 0) : quantity;
    return {
      id: String(row.id ?? '').trim(), code: String(row.code ?? '').trim(),
      name: String(row.name ?? '').trim(), category: String(row.category ?? '').trim(),
      sale_price: salePrice !== null && Number.isFinite(salePrice) && salePrice >= 0 ? salePrice : null,
      quantity: available,
      colors: Array.isArray(row.colors) ? row.colors.map(value => String(value ?? '').trim()).filter(Boolean) : [],
      sizes: Array.isArray(row.sizes) ? row.sizes.map(value => String(value ?? '').trim()).filter(Boolean) : [],
      variants, description: '', size_guide: '',
    };
  }).filter(row => row && row.id && row.name && row.quantity > 0);
}

/** @param {unknown} rows @param {CatalogProduct[]} catalog @param {number} [now]
 * @returns {{id:string,rule_type:string,title:string,message:string,productA:CatalogProduct,productB:CatalogProduct,categoryA:string,categoryB:string}[]}
 */
export function sanitizePublicCombos(rows, catalog = [], now = Date.now()) {
  if (!Array.isArray(rows) || !Array.isArray(catalog)) return [];
  const availableById = new Map(catalog.filter(product => Number(product?.quantity) > 0).map(product => [String(product.id), product]));
  const cleanCopy = value => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
  return rows.map(row => {
    if (!row || typeof row !== 'object') return null;
    const startAt = row.start_at == null ? null : Date.parse(row.start_at);
    const endAt = row.end_at == null ? null : Date.parse(row.end_at);
    if ((startAt !== null && (!Number.isFinite(startAt) || startAt > now)) ||
        (endAt !== null && (!Number.isFinite(endAt) || endAt <= now))) return null;
    const ruleType = String(row.rule_type ?? '');
    let productA = null, productB = null, categoryA = '', categoryB = '', steps = [];
    if (ruleType === 'product_pair') {
      productA = availableById.get(String(row.product_a_id ?? row.productA?.id ?? '')) || null;
      productB = availableById.get(String(row.product_b_id ?? row.productB?.id ?? '')) || null;
      if (!productA || !productB) return null;
    } else if (ruleType === 'category_pair') {
      categoryA = cleanCopy(row.category_a ?? row.categoryA);
      categoryB = cleanCopy(row.category_b ?? row.categoryB);
      const categoryAKey = normalizeBotText(categoryA), categoryBKey = normalizeBotText(categoryB);
      productA = catalog.find(product => Number(product?.quantity) > 0 && normalizeBotText(product.category) === categoryAKey) || null;
      productB = catalog.find(product => Number(product?.quantity) > 0 && normalizeBotText(product.category) === categoryBKey) || null;
      if (!categoryAKey || !categoryBKey || !productA || !productB) return null;
    } else if (ruleType === 'flow_steps') {
      if (!Array.isArray(row.steps) || row.steps.length < 2 || row.steps.length > 50) return null;
      steps = row.steps.map(step => {
        if (!step || typeof step !== 'object') return null;
        const selectionType = String(step.selection_type ?? '');
        if (selectionType === 'product') {
          const selectedProduct = availableById.get(String(step.product_id ?? step.product?.id ?? '')) || null;
          return selectedProduct
            ? { selection_type: selectionType, product: selectedProduct, category: '', is_gift: step.is_gift === true }
            : null;
        }
        if (selectionType === 'category') {
          const selectedCategory = cleanCopy(step.category);
          const categoryKey = normalizeBotText(selectedCategory);
          const sampleProduct = catalog.find(product => Number(product?.quantity) > 0 && normalizeBotText(product.category) === categoryKey) || null;
          return categoryKey && sampleProduct
            ? { selection_type: selectionType, product: sampleProduct, category: selectedCategory, is_gift: step.is_gift === true }
            : null;
        }
        return null;
      });
      if (steps.some(step => !step)) return null;
      productA = steps[0].product;
      productB = steps[1].product;
    } else return null;
    const rawDiscountType = String(row.discount_type ?? 'none');
    const discountType = ['percent','fixed_amount','combo_price','none'].includes(rawDiscountType) ? rawDiscountType : 'none';
    const discountValue = row.discount_value == null ? Number.NaN : Number(row.discount_value);
    const comboPrice = row.combo_price == null ? Number.NaN : Number(row.combo_price);
    return {
      id: String(row.id ?? ''), rule_type: ruleType,
      title: cleanCopy(row.title) || 'Combinación activa',
      message: cleanCopy(row.message), productA, productB, categoryA, categoryB,
      discount_type: discountType,
      discount_value: Number.isFinite(discountValue) && discountValue >= 0 ? discountValue : null,
      combo_price: Number.isFinite(comboPrice) && comboPrice >= 0 ? comboPrice : null,
      steps,
    };
  }).filter(Boolean).slice(0, 3);
}

function hasAny(text, words) { return words.some(word => text.includes(word)); }
export function detectBotIntent(message) {
  const text = normalizeBotText(message);
  if (!text) return 'unknown';
  if (hasAny(text, ['hablar con una persona','hablar con alguien','asesor','asesora','humano','agente','atencion humana','persona real','representante'])) return 'human';
  if (/^(hola|buenas|buenos dias|buenas tardes|buenas noches|hey|buen dia)$/.test(text)) return 'greeting';
  if (detectWhatsAppOptInRequest(text)) return 'help';
  if (hasAny(text, ['talla','tallas','medida','medidas','me queda','guia de talla','guia de tallas','que talla'])) return 'size';
  if (hasAny(text, ['color','colores','rojo','roja','negro','negra','blanco','blanca','azul','verde','beige','tono'])) return 'color';
  if (hasAny(text, ['disponible','disponibilidad','stock','existencia','hay unidades','unidades','agotado','agotada'])) return 'availability';
  if (hasAny(text, ['envio','envios','entrega','entregan','transportadora','domicilio','tarifa','cuando llega','cuando entregan','plazo de entrega','tiempo de entrega'])) return 'shipping';
  if (hasAny(text, ['promocion','promociones','promo','promos','oferta','ofertas','descuento','descuentos','combo','combos','rebaja','rebajas'])) return 'promotion';
  if (hasAny(text, ['precio','precios','cuanto cuesta','cuanto vale','valor del producto'])) return 'price';
  if (hasAny(text, ['pago','pagos','pse','nequi','tarjeta','credito','debito','contraentrega','wompi','bancolombia'])) return 'payments';
  if (hasAny(text, ['cuidado','cuidar','cuido','lavar','lavado','secar','planchar','prenda delicada','ropa delicada'])) return 'care';
  if (hasAny(text, ['cambio','cambios','devolucion','devoluciones','reembolso','garantia','garantias','retracto'])) return 'returns';
  if (hasAny(text, ['horario','atienden','abren','cerrado','abierto'])) return 'hours';
  if (hasAny(text, ['direccion','ubicacion','recoger','recogida','punto fisico','tienda fisica'])) return 'location';
  if (hasAny(text, ['privacidad','datos personales','datos de contacto'])) return 'privacy';
  if (hasAny(text, ['estado de mi pedido','seguimiento de mi pedido','donde esta mi pedido','pedido enviado','mi compra','mi pedido'])) return 'order_status';
  if (hasAny(text, ['quiero comprar','como compro','como puedo comprar','hacer un pedido','hacer pedido','quiero pedir','quiero adquirir','agregar al carrito','comprar este producto','comprar la','comprar el'])) return 'purchase';
  if (hasAny(text, ['correo','contacto','contactar','email'])) return 'contact';
  if (hasAny(text, ['ayuda','informacion','informacion de la tienda','quienes son'])) return 'help';
  if (hasAny(text, ['recomiend','sugerenc','busco','estoy buscando','quiero ver','catalogo','que tienes','productos'])) return 'recommendation';
  if (/\b(?:tienes|tiene|tienen|vendes|venden|manejas|maneja|manejan)\b/.test(text) && wordsForProductSearch(text).length > 0) return 'recommendation';
  return 'unknown';
}
function wordsForProductSearch(message) {
  return normalizeBotText(message).split(' ').filter(token => token.length > 1 && !STOP_WORDS.has(token) && !INTENT_WORDS.has(token) && !CATALOG_QUERY_VERBS.has(token));
}
/** @param {string} message @param {CatalogProduct[]} catalog @param {string} [lastProductId] @returns {{product:CatalogProduct,score:number}[]} */
export function rankCatalogProducts(message, catalog, lastProductId = '') {
  const words = wordsForProductSearch(message);
  const normalized = normalizeBotText(message);
  const candidates = (Array.isArray(catalog) ? catalog : []).filter(row => Number(row.quantity) > 0);
  const ranked = candidates.map(product => {
    const name = normalizeBotText(product.name), code = normalizeBotText(product.code), category = normalizeBotText(product.category);
    const variantText = normalizeBotText([...(product.colors || []), ...(product.sizes || []), ...(product.variants || []).flatMap(v => [v.color,v.size])].join(' '));
    let score = 0;
    if (code && normalized.includes(code)) score += 20;
    if (name && normalized.includes(name)) score += 16;
    for (const word of words) {
      if (name.split(' ').includes(word)) score += 5;
      else if (name.includes(word)) score += 3;
      if (category.split(' ').includes(word)) score += 3;
      if (variantText.split(' ').includes(word)) score += 2;
    }
    if (!words.length && String(product.id) === String(lastProductId)) score += 8;
    return { product, score };
  }).filter(item => item.score > 0).sort((a,b) => b.score - a.score || a.product.name.localeCompare(b.product.name,'es'));
  if (!ranked.length && words.length === 0) return candidates.slice(0,3).map(product => ({product,score:0}));
  return ranked.slice(0,3);
}
/** @param {string} message @param {CatalogProduct[]} catalog @param {string} [lastProductId] @returns {CatalogProduct|null} */
export function selectSizeFollowupProduct(message, catalog, lastProductId = '') {
  const ranked = rankCatalogProducts(message, catalog, lastProductId);
  if (ranked.length) return ranked[0].product;
  if (!lastProductId) return null;
  return (Array.isArray(catalog) ? catalog : []).find(product =>
    Number(product?.quantity) > 0 && String(product?.id) === String(lastProductId)
  ) || null;
}
function money(value) {
  if (!Number.isFinite(Number(value))) return '';
  return new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',maximumFractionDigits:0}).format(Number(value));
}
function productUrl(product) {
  const id = String(product?.id ?? '').trim().toLowerCase();
  return /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) ? `${STOREFRONT}/productos/${id}/` : STOREFRONT;
}
function productLink(product) { return `Ver producto: ${productUrl(product)}`; }
function productLine(product) {
  const price = product.sale_price == null ? 'precio por confirmar en el catálogo' : money(product.sale_price);
  return `${product.name}${product.category ? ` (${product.category})` : ''} · ${price}\\n  ${productLink(product)}`;
}
function withProductLink(reply, product) { return `${reply} ${productLink(product)}`; }
function availableVariants(product) {
  return (product.variants || []).filter(variant => variant.stock > 0).map(variant => {
    const labels = [variant.color,variant.size].filter(Boolean).join(' / ') || 'Variante disponible';
    return `${labels} (${variant.stock})`;
  });
}
function handoffReply(reason = '') {
  return {
    reply: `Voy a dejar tu consulta para atención humana. También puedes escribir a ${PUBLIC_EMAIL}. No tengo un horario confirmado para prometerte una hora de respuesta.`,
    intent: 'human', handoff: true, handoffReason: reason || 'requested',
  };
}
function faqReply(intent) {
  const replies = {
    payments: 'Los pagos en línea se procesan en el checkout de Wompi, que mostrará los medios realmente habilitados para esta compra. La tienda no puede forzar PSE, Nequi o tarjeta con el formulario actual. La contraentrega depende de la ciudad que confirme el checkout. No envíes datos completos de tarjeta, contraseñas ni códigos por este chat.',
    shipping: 'El checkout calcula y muestra la tarifa según la ciudad seleccionada antes de confirmar. La entrega, transportadora y disponibilidad de contraentrega pueden depender del destino; no tengo una tarifa fija ni un plazo confirmado para prometerte por chat.',
    care: `Sigue primero la etiqueta específica de la prenda. Como orientación general, prefiere lavado delicado con agua fría y jabón suave; evita blanqueadores, retorcer y aplicar calor directo. Lee más en ${STOREFRONT}/cuidado-prendas.html.`,
    returns: `Los cambios, devoluciones, garantías y retracto se revisan según el motivo y las condiciones aplicables. Consulta ${STOREFRONT}/cambios-devoluciones.html o solicita atención humana; no puedo aprobar un reembolso desde este chat.`,
    help: 'Puedo consultar productos disponibles, precios del catálogo, variantes, orientación de talla cuando hay guía, pagos que muestre Wompi, envío cotizado por el checkout y cuidados generales. Para otro tema puedo dejar tu consulta a una persona.',
    hours: `No tengo un horario de atención publicado y confirmado para indicarte. Puedes escribir a ${PUBLIC_EMAIL}; una persona podrá confirmarlo.`,
    location: `No tengo una dirección física ni un punto de recogida confirmado para compartir. Escribe a ${PUBLIC_EMAIL} antes de desplazarte.`,
    privacy: `No compartas datos financieros sensibles por el chat. Consulta la política de privacidad en ${STOREFRONT}/politica-privacidad.html o escribe a ${PUBLIC_EMAIL}.`,
    order_status: `No puedo consultar ni confirmar el estado de pedidos desde este asistente. Usa la información de confirmación del checkout o escribe a ${PUBLIC_EMAIL}; no envíes datos de pago completos.`,
    contact: `Puedes escribir a ${PUBLIC_EMAIL}. No tengo un horario confirmado para prometerte una hora de respuesta.`,
  };
  return replies[intent] || '';
}

/**
 * @param {{message?:string,catalog?:CatalogProduct[],catalogAvailable?:boolean,state?:BotState,productDetails?:{id?:string,size_guide?:string}|null,preferredProductIds?:string[],responseTone?:'warm'|'neutral'|'concise',activeCombos?:unknown[],promotionsAvailable?:boolean}} [options]
 * @returns {BotReply}
 */
export function replyToSirevyaMessage({ message, catalog = [], catalogAvailable = true, state = {}, productDetails = null, preferredProductIds = [], responseTone = 'warm', activeCombos = [], promotionsAvailable = true } = {}) {
  const text = String(message ?? '').trim().slice(0,4000);
  const intent = detectBotIntent(text);
  if (state?.humanHandoff === true) return { ...handoffReply('already_transferred'), state: { ...state, humanHandoff: true } };
  if (!text) return { reply: 'No alcancé a leer tu mensaje. ¿Me cuentas qué producto o información necesitas?', intent: 'clarify', handoff: false, state: { ...state } };
  if (intent === 'human') return { ...handoffReply('customer_requested'), state: { ...state, humanHandoff: true, lastIntent: 'human' } };
  if (intent === 'greeting') return { reply: '¡Hola! Soy el asistente virtual de Sirevya. Puedo ayudarte con productos, precios, colores, tallas, disponibilidad, pagos, envíos y cuidados. ¿Qué estás buscando?', intent, handoff: false, state: { ...state, turnCount: (Number(state.turnCount) || 0) + 1, humanHandoff: false } };
  if (intent === 'unknown') return { ...handoffReply('not_verifiable'), state: { ...state, humanHandoff: true, lastIntent: 'unknown' } };
  const faq = faqReply(intent);
  if (faq) return { reply: faq, intent, handoff: false, state: { ...state, lastIntent: intent } };
  if (!catalogAvailable) return { reply: 'En este momento no puedo verificar el catálogo en vivo, así que prefiero no confirmar precios ni existencias. Intenta de nuevo más tarde o escribe a atención humana.', intent, handoff: false, state: { ...state, lastIntent: intent, catalogUnavailable: true } };

  if (intent === 'promotion') {
    if (!promotionsAvailable) return { reply: 'Ahora no puedo verificar las promociones vigentes. No voy a confirmar descuentos; revisa el catálogo y el checkout o solicita atención humana.', intent, handoff: false, state: { ...state, lastIntent: intent, promotionsUnavailable: true } };
    const combos = sanitizePublicCombos(activeCombos, catalog);
    if (!combos.length) return { reply: 'No encontré combos activos vinculados a productos con existencia en la consulta pública. No puedo confirmar otras campañas o descuentos por WhatsApp; el catálogo y el checkout muestran las condiciones vigentes.', intent, handoff: false, state: { ...state, lastIntent: intent } };
    const lines = combos.map(combo => {
      const products = combo.rule_type === 'product_pair'
        ? `${combo.productA.name} + ${combo.productB.name}`
        : combo.rule_type === 'category_pair'
          ? `${combo.categoryA} (${combo.productA.name}) + ${combo.categoryB} (${combo.productB.name})`
          : combo.steps.map((step,index) => `paso ${index+1}: ${step.selection_type === 'product' ? step.product.name : `un producto de ${step.category}`}${step.is_gift ? ' (regalo configurado)' : ''}`).join('; ');
      const perUnit = combo.rule_type === 'flow_steps' ? 'por grupo de pasos elegible' : 'por pareja elegible';
      const benefit = combo.discount_type === 'percent' && Number(combo.discount_value) > 0
        ? `hasta ${new Intl.NumberFormat('es-CO',{maximumFractionDigits:2}).format(Math.min(100,combo.discount_value))}% ${perUnit}`
        : combo.discount_type === 'fixed_amount' && Number(combo.discount_value) > 0
          ? `hasta ${money(combo.discount_value)} de descuento ${perUnit}`
          : combo.discount_type === 'combo_price' && combo.combo_price != null
            ? combo.rule_type === 'flow_steps'
              ? `precio configurado de ${money(combo.combo_price)} para los pasos con precio, sujeto a elegibilidad`
              : `precio configurado de ${money(combo.combo_price)} por pareja, sujeto a elegibilidad`
            : combo.rule_type === 'flow_steps' && combo.steps.some(step => step.is_gift)
              ? `${combo.steps.filter(step => step.is_gift).length} paso${combo.steps.filter(step => step.is_gift).length === 1 ? '' : 's'} marcado${combo.steps.filter(step => step.is_gift).length === 1 ? '' : 's'} como regalo en cada grupo elegible`
            : '';
      const linkedProducts = combo.rule_type === 'flow_steps' ? combo.steps.map(step => step.product) : [combo.productA, combo.productB];
      const uniqueLinkedProducts = [...new Map(linkedProducts.filter(Boolean).map(item => [String(item.id), item])).values()];
      const links = uniqueLinkedProducts.map(product => productLink(product)).join(' · ');
      return `• ${combo.title}: ${products}${benefit ? ` — Beneficio configurado: ${benefit}.` : ''}${combo.message ? ` ${combo.message}` : ''}${links ? `\\n  Productos de referencia: ${links}` : ''}`;
    });
    return { reply: `Combinaciones configuradas como activas en el catálogo:\n${lines.join('\n')}\nLa existencia, aplicación del beneficio y precio final se confirman en el catálogo y el checkout; no puedo reservar ni garantizar un descuento por chat.`, intent, handoff: false, state: { ...state, lastIntent: intent } };
  }

  const hasAvailableLastProduct = Array.isArray(catalog) && catalog.some(product => Number(product?.quantity) > 0 && String(product?.id) === String(state?.lastProductId || ''));
  if (intent === 'purchase' && wordsForProductSearch(text).length === 0 && !hasAvailableLastProduct) return { reply: `¡Con gusto! ¿Qué producto quieres comprar? Compárteme su nombre o referencia, o explora el catálogo: ${STOREFRONT}`, intent: 'clarify', handoff: false, state: { ...state, lastIntent: 'clarify' } };
  let ranked = rankCatalogProducts(text, catalog, state?.lastProductId || '');
  if (!ranked.length && intent === 'size') {
    const priorSizeProduct = selectSizeFollowupProduct(text, catalog, state?.lastProductId || '');
    if (priorSizeProduct) ranked = [{ product: priorSizeProduct, score: 0 }];
  }
  if (intent === 'recommendation' && Array.isArray(preferredProductIds)) {
    const availableById = new Map((Array.isArray(catalog) ? catalog : []).filter(row => Number(row?.quantity) > 0).map(product => [String(product.id),product]));
    const preferred = preferredProductIds.slice(0,3).map(id => availableById.get(String(id))).filter(Boolean);
    if (preferred.length) ranked = preferred.map(product => ({ product, score: 100 }));
  }
  if (!ranked.length && intent === 'recommendation' && /recomiend|que tienes|algo|sugerenc/i.test(normalizeBotText(text))) {
    ranked = (Array.isArray(catalog) ? catalog : []).filter(row => Number(row.quantity) > 0).slice(0,3).map(product => ({product,score:0}));
  }
  if (!ranked.length) return { reply: 'No encuentro un producto disponible que coincida con esos datos en el catálogo consultado. Si me compartes el nombre o código, lo reviso; si no aparece, puedo dejar tu consulta a atención humana.', intent, handoff: false, state: { ...state, lastIntent: intent } };

  if (intent === 'recommendation') {
    const lines = ranked.slice(0,3).map(({product}) => `• ${productLine(product)}`);
    const opening=responseTone==='concise'?'Opciones disponibles en el catálogo':responseTone==='neutral'?'Revisé el catálogo y estas opciones aparecen disponibles':'Encontré estas opciones disponibles en el catálogo';
    return { reply: `${opening}${wordsForProductSearch(text).length ? ' que coinciden con tu consulta' : ''}:\n${lines.join('\n')}\nLa disponibilidad se confirma nuevamente al comprar.`, intent, handoff: false, state: { ...state, lastIntent: intent, lastProductId: ranked[0].product.id } };
  }

  const product = ranked[0].product;
  const baseState = { ...state, lastIntent: intent, lastProductId: product.id };

  if (intent === 'purchase') return { reply: withProductLink(`¡Claro! Para comprar ${product.name}, abre su ficha, elige el color y la talla disponibles, agrégalo al carrito y continúa al checkout. Allí se confirman el precio, las existencias, el envío y los medios de pago antes de finalizar. No compartas datos de pago por este chat.`, product), intent, handoff: false, state: baseState };

  if (intent === 'price') return { reply: withProductLink(product.sale_price == null ? `No hay un precio legible en el catálogo consultado para ${product.name}. No voy a adivinarlo; atención humana puede confirmarlo.` : `El precio mostrado actualmente para ${product.name} es ${money(product.sale_price)}. El checkout confirma el valor vigente antes de iniciar el pago.`, product), intent, handoff: false, state: baseState };
  if (intent === 'availability') {
    const variants = availableVariants(product);
    const variantText = variants.length ? ` Variantes con unidades disponibles: ${variants.join(', ')}.` : '';
    return { reply: withProductLink(`${product.name} aparece disponible en el catálogo consultado (${product.quantity} unidad${product.quantity === 1 ? '' : 'es'}).${variantText} La cantidad puede cambiar antes del checkout.`, product), intent, handoff: false, state: baseState };
  }
  if (intent === 'color') {
    const colors = product.variants?.length ? [...new Set(product.variants.map(v => v.color).filter(Boolean))] : product.colors || [];
    return { reply: withProductLink(colors.length ? `Para ${product.name}, el catálogo muestra estos colores con disponibilidad: ${colors.join(', ')}. La existencia por variante se confirma al elegirla en el catálogo.` : `No encuentro colores registrados para ${product.name}; no voy a inferirlos por la fotografía.`, product), intent, handoff: false, state: baseState };
  }
  if (intent === 'size') {
    const details = productDetails && String(productDetails.id) === String(product.id) ? productDetails : null;
    const guide = String(details?.size_guide || '').trim();
    if (guide) return { reply: withProductLink(`Guía registrada para ${product.name}: ${guide.slice(0,1200)}\nLa etiqueta del producto prevalece y la disponibilidad se verifica al comprar.`, product), intent, handoff: false, state: baseState };
    const sizes = product.variants?.length ? [...new Set(product.variants.map(v => v.size).filter(Boolean))] : product.sizes || [];
    const available = product.variants?.length ? [...new Set(product.variants.filter(v => v.stock > 0).map(v => v.size).filter(Boolean))] : sizes;
    return { reply: withProductLink(`Para ${product.name}, ${available.length ? `el catálogo muestra estas tallas con existencia: ${available.join(', ')}.` : sizes.length ? `el catálogo registra las tallas ${sizes.join(', ')}, pero no puedo confirmar existencias por talla.` : 'no hay tallas ni una guía de medidas disponible.'} No puedo recomendar una talla exacta sin medidas verificadas. Si necesitas una orientación personal, puedo dejar la consulta a atención humana.`, product), intent, handoff: false, state: baseState };
  }
  return { ...handoffReply('unsupported_storefront_intent'), state: { ...baseState, humanHandoff: true } };
}

export function buildConversationContext(previousState = {}, result = {}) {
  return {
    turnCount: Math.min(100, Math.max(0, Number(previousState.turnCount) || 0) + 1),
    lastProductId: String(result?.state?.lastProductId || previousState.lastProductId || '').slice(0,80),
    lastIntent: String(result?.intent || '').slice(0,40),
    humanHandoff: result?.handoff === true || result?.state?.humanHandoff === true,
    lastActivityAt: new Date().toISOString(),
  };
}
