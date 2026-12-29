import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const pages = ['condiciones-compra.html', 'envios-entregas.html', 'informacion-pagos.html', 'cuidado-prendas.html', 'cambios-devoluciones.html'];
const footerRoutes = ['/index.html', ...pages.map(page => `/${page}`), '/preguntas-frecuentes.html', '/politica-privacidad.html'];
for (const page of pages) {
  const html = fs.readFileSync(path.join(root, page), 'utf8');
  assert.match(html, /^<!doctype html>/i, `${page}: HTML incompleto`);
  assert.match(html, /<main[\s>]/i, `${page}: falta contenido principal`);
  assert.match(html, /index\.html/i, `${page}: falta retorno al catálogo`);
  assert.match(html, /<nav class="footerLinks" aria-label="Enlaces informativos">/i, `${page}: falta el footer informativo uniforme`);
  for (const route of footerRoutes) assert.ok(html.includes(`href="${route}"`), `${page}: falta ${route} en el footer`);
  assert.doesNotMatch(html, /Cali,\s*Colombia/i, `${page}: no debe presentar como confirmado el footer de ubicación retirado`);
}
const payments = fs.readFileSync(path.join(root, 'informacion-pagos.html'), 'utf8');
assert.match(payments, /única opción de pago en línea, Wompi/i);
assert.doesNotMatch(payments, /elegir la opción PSE/i, 'El checkout no tiene selector PSE; el texto no debe sugerirlo.');
const paymentOptions = [...fs.readFileSync(path.join(root, 'index.html'), 'utf8').matchAll(/name="paymentMethod" value="([^"]+)"/g)].map(m => m[1]);
assert.deepEqual(paymentOptions.sort(), ['Contra entrega', 'Wompi'], 'Métodos del checkout: Wompi y contra entrega.');

const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
for (const page of pages) assert.match(index, new RegExp(`href=["']/${page.replace('.', '\\.')}`), `footer sin ${page}`);
assert.match(index, /name="paymentMethod" value="Wompi"/);
assert.ok(!index.includes('name="paymentMethod" value="PSE"') && !index.includes('<b>Pago PSE</b>'),
  'La tienda no presenta un selector PSE que el checkout alojado no puede forzar.');
assert.match(index, /Wompi mostrará los medios realmente habilitados para esta compra/);
assert.match(index, /name="paymentMethod" value="Contra entrega" disabled/);
assert.match(index, /payWithWompi/);
assert.doesNotMatch(index, /favorite|favorito|heartToggle/i, 'no restaurar favoritos/corazones');
const sandbox = fs.readFileSync(path.join(root, 'sandbox/index.html'), 'utf8');
assert.match(sandbox, /name="paymentMethod" value="Wompi" checked/);
assert.ok(!/name="paymentMethod" value="(?:PSE|Tarjeta)"/.test(sandbox), 'Sandbox no presenta PSE o tarjeta como selección separada del checkout Wompi.');
assert.match(sandbox, /Wompi mostrará los medios de pago realmente habilitados para esta compra/);
assert.match(sandbox, /name="paymentMethod" value="Contra entrega" disabled/);
assert.doesNotMatch(sandbox, /Puedes elegir PSE, tarjeta, Nequi o Bancolombia/i);

const sitemap = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
for (const page of pages) assert.match(sitemap, new RegExp(`https://sirevya\\.com\\.co/${page.replace('.', '\\.')}`));

console.log('PASS public_information_and_payment_contract_regression');
