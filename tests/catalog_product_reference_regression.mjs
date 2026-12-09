import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const sandbox = readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');

for (const [label, source] of [['Production', root], ['Sandbox', sandbox]]) {
  assert.doesNotMatch(source, /catalogProductReferenceMarkup|<div class=\"productReference\">/,
    `${label}: no se renderiza ni se conserva el formateador de referencias técnicas.`);
  assert.match(source, /class="catalogCardTitle"><div class="name">/,
    `${label}: el nombre comercial permanece visible.`);
  assert.match(source, /class="price"/,
    `${label}: el precio comercial permanece visible.`);
}
console.log('catalog_product_reference_regression: OK (referencia técnica retirada de ambas tiendas).');
