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
assert.ok(footerStart >= 0 && footerEnd > footerStart, 'Los enlaces legales deben permanecer en el footer global.');
const footerMarkup = source.slice(footerStart, footerEnd);
assert.match(footerMarkup, /class="footerPolicyLinks"/, 'El footer debe conservar su grupo de políticas.');
assert.match(footerMarkup, /onclick="openPrivacy\(event\)"/, 'La política de privacidad debe poder abrirse desde el footer.');
assert.ok(footerMarkup.includes('/cambios-devoluciones.html'), 'El footer conserva el enlace de cambios y devoluciones.');
assert.ok(footerMarkup.includes('/preguntas-frecuentes.html'), 'El footer conserva el enlace de preguntas frecuentes.');

const privacyStart = source.indexOf('<div id="privacyModal"');
const privacyEnd = source.indexOf('</div>', privacyStart);
assert.ok(privacyStart >= 0 && privacyEnd > privacyStart, 'Debe existir el modal integrado de privacidad.');
assert.ok(source.slice(privacyStart, privacyStart + 1800).includes('/politica-privacidad.html'),
  'El modal conserva el acceso a la política como página independiente.');

console.log('PASS: checkout has no policy paragraph; footer opens privacy modal and retains help links.');
