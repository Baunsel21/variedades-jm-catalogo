import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

assert.match(
  source,
  /const savedProduct=await sb\.from\("products"\)\.update\(obj\)\.eq\("id",originalProductId\)\.select\("id,category"\)\.maybeSingle\(\)/,
  'Editar producto debe devolver id y categoría confirmados, no confiar solo en error=null.'
);
assert.match(source, /if\(savedProduct\.error\)throw savedProduct\.error/);
assert.match(source, /if\(!savedProduct\.data\?\.id\)throw new Error\("Supabase no confirmó la actualización del producto/);
assert.match(
  source,
  /if\(String\(savedProduct\.data\.category\|\|""\)\.trim\(\)!==String\(obj\.category\|\|""\)\.trim\(\)\)throw new Error\("La categoría confirmada por Supabase no coincide con la seleccionada\./,
  'Editar producto debe rechazar una categoría distinta a la que confirmó Supabase.'
);

const variantWrites = [...source.matchAll(
  /const updateVariants=await sb\.from\("products"\)\.update\(\{variants:updatedVariants,quantity:totalVariantStock\(updatedVariants\)\}\)\.eq\("id",(?:originalProductId|savedProductId)\)\.select\("id"\)\.maybeSingle\(\)/g
)];
assert.equal(variantWrites.length, 2, 'Crear y editar deben verificar la fila de variantes guardada.');
assert.equal((source.match(/if\(updateVariants\.error\|\|!updateVariants\.data\?\.id\)/g) || []).length, 2,
  'Crear y editar deben rechazar los updates de variantes que afecten cero filas.');

console.log('admin_product_editor_save_confirmation_regression: PASS');
