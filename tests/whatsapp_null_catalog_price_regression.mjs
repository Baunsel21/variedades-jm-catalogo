import assert from 'node:assert/strict';
import { replyToSirevyaMessage, sanitizePublicCatalog } from '../supabase/functions/whatsapp-ai/core.mjs';

const rows = [
  { id: 'null-price', code: 'COR-NULL', name: 'Corset clásico', category: 'Corsets', sale_price: null, quantity: 2 },
  { id: 'undefined-price', code: 'COR-UNDEF', name: 'Corset sin precio', category: 'Corsets', quantity: 2 },
  { id: 'blank-price', code: 'COR-BLANK', name: 'Corset precio vacío', category: 'Corsets', sale_price: '   ', quantity: 2 },
  { id: 'valid-price', code: 'COR-VALID', name: 'Corset con precio', category: 'Corsets', sale_price: '50000', quantity: 2 },
  { id: 'zero-price', code: 'COR-ZERO', name: 'Corset cero explícito', category: 'Corsets', sale_price: 0, quantity: 2 },
  { id: 'bad-price', code: 'COR-BAD', name: 'Corset precio inválido', category: 'Corsets', sale_price: 'no-es-precio', quantity: 2 },
];

const catalog = sanitizePublicCatalog(rows);
const byId = new Map(catalog.map(product => [product.id, product]));
assert.equal(byId.get('null-price').sale_price, null);
assert.equal(byId.get('undefined-price').sale_price, null);
assert.equal(byId.get('blank-price').sale_price, null);
assert.equal(byId.get('valid-price').sale_price, 50000);
assert.equal(byId.get('zero-price').sale_price, 0, 'cero explícito conserva el contrato existente');
assert.equal(byId.get('bad-price').sale_price, null);

const response = replyToSirevyaMessage({ message: 'precio del corset clásico', catalog });
assert.match(response.reply, /No hay un precio legible/, 'el bot no comunica $0 cuando el origen es NULL');
assert.doesNotMatch(response.reply, /\$0(?:\s|\.|$)/);

console.log('PASS whatsapp_null_catalog_price_regression: NULL, ausente, vacío, inválido, numérico y cero explícito.');
