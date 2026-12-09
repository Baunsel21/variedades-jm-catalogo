import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const checkoutStart = source.indexOf('<div id="checkoutModal"');
const orderSuccessStart = source.indexOf('<div id="orderSuccess"', checkoutStart);
assert.ok(checkoutStart >= 0 && orderSuccessStart > checkoutStart, 'Debe existir el modal de checkout completo.');

const checkoutMarkup = source.slice(checkoutStart, orderSuccessStart);
for (const route of [
  '/politica-privacidad.html',
  '/cambios-devoluciones.html',
  '/preguntas-frecuentes.html',
]) {
  assert.equal(checkoutMarkup.includes(route), false, `El enlace ${route} no debe aparecer encima de los campos ni del botón de confirmar pedido.`);
}
assert.doesNotMatch(checkoutMarkup, /checkoutPrivacyNote/, 'No debe volver el aviso rojo de políticas a la cabecera del checkout.');

const footerStart = source.indexOf('<footer class="footer"');
const footerEnd = source.indexOf('</footer>', footerStart);
assert.ok(footerStart > orderSuccessStart && footerEnd > footerStart, 'Los enlaces legales deben permanecer en el footer global.');
const footerMarkup = source.slice(footerStart, footerEnd);
for (const route of [
  '/politica-privacidad.html',
  '/cambios-devoluciones.html',
  '/preguntas-frecuentes.html',
]) {
  assert.ok(footerMarkup.includes(route), `El footer debe conservar el enlace ${route}.`);
}

console.log('PASS: legal and help links remain in the global footer, not at the top of checkout.');
