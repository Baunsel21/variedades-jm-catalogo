import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const checkoutStart = source.indexOf("form.action='https://checkout.wompi.co/p/'");
assert.notEqual(checkoutStart, -1, 'Debe conservarse el destino oficial Web Checkout de Wompi.');
const formBlockStart = source.lastIndexOf('const form=document.createElement(\'form\')', checkoutStart);
assert.ok(formBlockStart >= 0, 'Debe construirse un formulario HTML estándar.');
const fieldsStart = source.indexOf('const fields={', checkoutStart);
assert.ok(fieldsStart > checkoutStart, 'Debe existir el objeto de campos GET de Web Checkout.');
const fieldsEnd = source.indexOf('\n\t  };', fieldsStart);
assert.ok(fieldsEnd > fieldsStart, 'El objeto de campos debe estar cerrado.');
const fieldsBlock = source.slice(fieldsStart, fieldsEnd);

assert.match(source.slice(formBlockStart, fieldsStart), /form\.method='GET'/);
assert.match(source.slice(formBlockStart, fieldsStart), /form\.action='https:\/\/checkout\.wompi\.co\/p\/'/);
for (const required of ["'public-key'", "'currency'", "'amount-in-cents'", "'reference'", "'signature:integrity'"]) {
  assert.ok(fieldsBlock.includes(required), `Falta el campo documentado obligatorio ${required}.`);
}
for (const optionalPII of ['customer-data:', 'shipping-address:']) {
  assert.equal(fieldsBlock.includes(optionalPII), false, `${optionalPII} no debe exponerse en la URL GET.`);
}
assert.match(fieldsBlock, /'expiration-time'/, 'Se conserva el vencimiento configurado del intento.');
assert.match(fieldsBlock, /'redirect-url'/, 'Se conserva la recuperación del retorno de pago.');
assert.match(source.slice(fieldsEnd), /form\.submit\(\)/, 'Se conserva el envío del formulario estándar.');
console.log('PASS: Web Checkout sigue usando GET con campos requeridos; customer-data y shipping-address opcionales no se envían.');
