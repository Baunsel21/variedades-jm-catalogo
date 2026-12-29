import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../supabase/migrations/20261229221608_20261227010100_admin_product_compare_and_swap_pos_idempotency.sql', import.meta.url), 'utf8');

assert.match(admin, /let sb=null,editingId=null,editingProductSnapshot=null/);
assert.match(admin, /editingProductSnapshot=p;/,
  'El formulario guarda la fila completa que realmente devolvió Supabase.');
assert.match(admin, /editingProductSnapshot=null;editingProductImageLoadToken\+\+/,
  'Limpiar el editor descarta el snapshot anterior.');
assert.match(admin, /saveAdminProductCompareAndSwap\(originalProductId,editingProductSnapshot,obj,isCurrent\)/,
  'Guardar una edición usa la comparación atómica del snapshot.');
assert.doesNotMatch(admin, /\.update\(obj\)\.eq\("id",originalProductId\)/,
  'No queda una actualización ciega del producto editado.');
assert.match(admin, /saveAdminProductCompareAndSwap\(originalProductId,editingProductSnapshot,\{variants:updatedVariants,quantity:totalVariantStock\(updatedVariants\)\},isCurrent\)/,
  'La escritura posterior de variantes avanza con el snapshot CAS confirmado.');
assert.match(admin, /uploadSizeGuidePhoto\(originalProductId,sizeGuideFile,isCurrent,editingProductSnapshot\)/,
  'La imagen guía también usa la versión confirmada.');
assert.match(migration, /SELECT p\.\* INTO v_current[\s\S]*?FOR UPDATE/,
  'La RPC bloquea y compara la fila del producto.');
assert.match(migration, /to_jsonb\(v_current\) IS DISTINCT FROM p_expected_snapshot/);
assert.match(migration, /'CONFLICT'/);
assert.match(migration, /v_allowed constant text\[\]/,
  'La RPC solo admite campos del editor y no permite cambiar owner/id.');
assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.admin_update_product_if_unchanged_secure\(uuid,jsonb,jsonb\) TO authenticated/);

console.log('PASS admin_product_compare_and_swap_regression: edición usa snapshot, compara bajo FOR UPDATE y rechaza versiones obsoletas sin update ciego.');
