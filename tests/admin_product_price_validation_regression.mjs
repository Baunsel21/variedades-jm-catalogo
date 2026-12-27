import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../admin.html', import.meta.url), 'utf8');
const start = html.indexOf('async function guardarProducto(');
assert.notEqual(start, -1, 'missing product save handler');
const signatureEnd = html.indexOf(')', start);
const open = html.indexOf('{', signatureEnd);
assert.ok(open > signatureEnd, 'missing product save handler body');
let depth = 0, end = -1;
for (let i = open; i < html.length; i += 1) {
  if (html[i] === '{') depth += 1;
  if (html[i] === '}') {
    depth -= 1;
    if (depth === 0) { end = i + 1; break; }
  }
}
assert.ok(end > open, 'unclosed product save handler');
const save = html.slice(start, end);
const priceRead = save.indexOf('const salePrice=Number($("pVenta").value);');
const priceReject = save.indexOf('if(!Number.isFinite(salePrice)||salePrice<=0)');
const imageUpload = save.indexOf('const selectedUploadFiles=');
const compareAndSwapWrite = save.indexOf('saveAdminProductCompareAndSwap(originalProductId,editingProductSnapshot,obj,isCurrent)');
const productInsert = save.indexOf('sb.from("products").insert(obj)');
assert.ok(priceRead >= 0 && priceReject > priceRead, 'product save must reject empty, invalid, zero and negative sale prices');
assert.ok(imageUpload > priceReject && compareAndSwapWrite > priceReject && productInsert > priceReject,
  'price validation must run before image preparation, CAS edits, or product inserts');
assert.match(save, /sale_price:salePrice/,
  'the exact validated sale price must be persisted');
console.log('PASS admin product price validation: invalid sale prices rejected before storage or database writes.');
