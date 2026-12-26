import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rankCatalogProducts, replyToSirevyaMessage, sanitizePublicCatalog, selectSizeFollowupProduct } from '../supabase/functions/whatsapp-ai/core.mjs';

const worker = readFileSync(new URL('../supabase/functions/whatsapp-ai-worker/index.ts', import.meta.url), 'utf8');
const conversationReadAt = worker.indexOf("supabase.from('whatsapp_ai_conversations')");
const guideLookupAt = worker.indexOf("supabase.rpc('get_public_product_details_for_product'");
assert.ok(conversationReadAt >= 0 && guideLookupAt >= 0, 'el worker debe leer la conversación y obtener la guía bajo demanda');
assert.ok(conversationReadAt < guideLookupAt, 'el estado previo debe cargarse antes de seleccionar el producto para consultar su guía');
assert.match(worker, /selectSizeFollowupProduct\(effectiveText,\s*catalog,\s*state\?\.lastProductId\s*\|\|\s*''\)/,
  'el selector de guía debe usar el contexto de producto previo y el fallback específico de talla');
assert.match(worker, /rankCatalogProducts\(effectiveText,\s*catalog,\s*state\?\.lastProductId\s*\|\|\s*''\)\.map/,
  'el ranking de candidatos de recomendación debe conservar la referencia previa');

const catalog = sanitizePublicCatalog([
  { id: 'product-first', code: 'CAM-01', name: 'Camisola Aurora', category: 'Camisones', quantity: 3, sale_price: 65000, sizes: ['S', 'M'] },
  { id: 'product-previous', code: 'BODY-02', name: 'Body Luna', category: 'Ropa interior', quantity: 2, sale_price: 72000, sizes: ['M', 'L'] },
]);
const priorState = { lastProductId: 'product-previous', lastIntent: 'price' };
for (const followUp of ['¿Y la talla?', '¿Qué talla me queda?']) {
  const candidate = selectSizeFollowupProduct(followUp, catalog, priorState.lastProductId);
  assert.equal(candidate?.id, 'product-previous', `la pregunta «${followUp}» debe usar el producto disponible tratado previamente`);

  const result = replyToSirevyaMessage({
    message: followUp,
    catalog,
    state: priorState,
    productDetails: { id: candidate.id, size_guide: 'Medida sintética de Body Luna: pecho 90 cm.' },
  });
  assert.match(result.reply, /Body Luna: pecho 90 cm/, `la guía debe corresponder al producto previo para «${followUp}»`);
  assert.doesNotMatch(result.reply, /Camisola Aurora/);
}

const explicitProduct = selectSizeFollowupProduct('¿Qué talla tiene la Camisola Aurora?', catalog, priorState.lastProductId);
assert.equal(explicitProduct?.id, 'product-first', 'un producto nombrado debe prevalecer sobre el contexto anterior');
const unavailablePrior = sanitizePublicCatalog([
  { id: 'product-sold-out', name: 'Body sin stock', quantity: 0, sale_price: 72000, sizes: ['M'] },
]);
assert.equal(selectSizeFollowupProduct('¿Qué talla me queda?', unavailablePrior, 'product-sold-out'), null,
  'no se debe recurrir a un producto anterior que ya no está disponible en el catálogo actual');

console.log('PASS whatsapp_ai_size_followup_last_product_regression: producto previo aplicado a la guía y ranking bajo demanda; fixtures sintéticos, sin conexiones externas.');
