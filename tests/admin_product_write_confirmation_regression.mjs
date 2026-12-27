import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

function extractFunction(signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `missing ${signature}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.fail(`unclosed ${signature}`);
}

const client = extractFunction('async function agregarCliente()');
assert.match(client, /from\("clients"\)\.insert\([\s\S]*?\.select\("id"\)\.single\(\)/,
  'El alta de cliente exige una fila devuelta.');
assert.match(client, /if\(!data\?\.id\)alert\("Supabase no confirmó el registro del cliente/);
assert.ok(client.indexOf('if(!data?.id)') < client.indexOf('$(' + '"cNombre"' + ').value=""'),
  'El formulario del cliente solo se limpia después de confirmar la fila.');

const supplier = extractFunction('async function agregarProveedor()');
assert.match(supplier, /from\("suppliers"\)\.insert\([\s\S]*?\.select\("id"\)\.single\(\)/);
assert.match(supplier, /if\(!data\?\.id\)\{?alert\("Supabase no confirmó el registro del proveedor/);
assert.ok(supplier.indexOf('if(!data?.id)') < supplier.indexOf('$(' + '"prNombre"' + ').value=""'),
  'El formulario del proveedor solo se limpia después de confirmar la fila.');

const expense = extractFunction('async function agregarGasto()');
assert.match(expense, /\.update\(payload\)[\s\S]*?\.select\('id'\)\.maybeSingle\(\)/,
  'La edición del gasto debe confirmar que afectó una fila.');
assert.match(expense, /\.insert\(\{[\s\S]*?\}\)\.select\('id'\)\.single\(\)/,
  'El alta de gasto debe devolver la fila creada.');
assert.match(expense, /if\(!data\?\.id\)\{alert\("Supabase no confirmó el guardado del gasto/);
assert.ok(expense.indexOf('if(!data?.id)') < expense.indexOf('cancelarEdicionGasto()'),
  'Ante cero filas el gasto conserva el formulario, edición y valores.');
assert.match(expense, /state\.inFlight/,
  'La protección existente contra doble envío de gastos se conserva.');

for (const signature of ['async function borrarProveedor(id)', 'async function borrarGasto(id)']) {
  const deletion = extractFunction(signature);
  assert.match(deletion, /\.delete\(\)\.eq\("id",id\)\.select\("id"\)\.maybeSingle\(\)/,
    `${signature} debe comprobar la fila afectada.`);
  assert.match(deletion, /if\(!data\?\.id\)alert\("Supabase no confirmó la eliminación/);
}

console.log('PASS admin_product_write_confirmation_regression: altas, actualizaciones y eliminaciones solo muestran éxito con id confirmado; formularios se conservan ante cero filas.');
