import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

assert.match(source, /saveAdminProductCompareAndSwap\(originalProductId,editingProductSnapshot,obj,isCurrent\)/,
  'Editar producto debe comparar la fila canónica completa antes de guardar.');
assert.doesNotMatch(source, /\.update\(obj\)\.eq\("id",originalProductId\)/,
  'No debe quedar el update ciego de la fila editada.');
assert.match(source, /if\(String\(savedProduct\.category\|\|""\)\.trim\(\)!==String\(obj\.category\|\|""\)\.trim\(\)\)throw new Error\("La categoría confirmada por Supabase no coincide con la seleccionada\./,
  'Editar producto sigue rechazando una categoría distinta a la confirmada.');

assert.match(source, /saveAdminProductCompareAndSwap\(originalProductId,editingProductSnapshot,\{variants:updatedVariants,quantity:totalVariantStock\(updatedVariants\)\},isCurrent\)/,
  'Variantes del producto editado deben actualizarse con la última versión CAS.');
assert.match(source, /saveAdminProductCompareAndSwap\(savedProductId,editingProductSnapshot,\{variants:updatedVariants,quantity:totalVariantStock\(updatedVariants\)\},isCurrent\)/,
  'Variantes del producto recién creado deben actualizarse con snapshot confirmado.');
assert.match(source, /uploadSizeGuidePhoto\(originalProductId,sizeGuideFile,isCurrent,editingProductSnapshot\)/);
assert.match(source, /uploadSizeGuidePhoto\(savedProductId,sizeGuideFile,isCurrent,editingProductSnapshot\)/);
assert.match(source, /uploadProductImages\(originalProductId,files,user\.id,isCurrent,editingProductSnapshot\)/,
  'La foto fallback usa el mismo snapshot de producto.');

const casHelper = source.match(/async function saveAdminProductCompareAndSwap\([\s\S]*?\n\}/)?.[0];
assert.ok(casHelper);
assert.match(casHelper, /result\?\.code==='CONFLICT'/,
  'Una edición concurrente se informa como conflicto, no como éxito.');
assert.match(casHelper, /No se sobrescribieron esos cambios/);
assert.match(casHelper, /result\.product/,
  'El siguiente write solo usa la fila confirmada por el CAS anterior.');

console.log('admin_product_editor_save_confirmation_regression: PASS — edición, variantes e imágenes usan el snapshot CAS confirmado.');
