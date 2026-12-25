import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const pages = ['condiciones-compra.html', 'envios-entregas.html', 'informacion-pagos.html', 'cuidado-prendas.html'];
for (const page of pages) {
  const html = fs.readFileSync(path.join(root, page), 'utf8');
  assert.match(html, /^<!doctype html>/i, `${page}: HTML incompleto`);
  assert.match(html, /<main[\s>]/i, `${page}: falta contenido principal`);
  assert.match(html, /index\.html/i, `${page}: falta retorno al catálogo`);
}

const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
for (const page of pages) assert.match(index, new RegExp(`href=["']/${page.replace('.', '\\.')}`), `footer sin ${page}`);
assert.match(index, /name="paymentMethod" value="Wompi"/);
assert.match(index, /name="paymentMethod" value="PSE"/);
assert.match(index, /name="paymentMethod" value="Contra entrega" disabled/);
assert.match(index, /payWithWompi/);
assert.doesNotMatch(index, /favorite|favorito|heartToggle/i, 'no restaurar favoritos/corazones');

const sitemap = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
for (const page of pages) assert.match(sitemap, new RegExp(`https://sirevya\\.com\\.co/${page.replace('.', '\\.')}`));

console.log('PASS public_information_and_payment_contract_regression');
