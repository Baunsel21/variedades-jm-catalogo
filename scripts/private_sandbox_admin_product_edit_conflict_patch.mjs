function replaceExactly(source, before, after, label, expectedCount = 1) {
  const count = source.split(before).length - 1;
  if (count !== expectedCount) {
    throw new Error(`Private Sandbox product conflict patch ${label}: expected ${expectedCount} source anchor(s), found ${count}`);
  }
  return source.replaceAll(before, after);
}

export function patchPrivateSandboxProductEditConflictGuard(source) {
  let html = String(source);

  const helper = `
async function assertAdminProductEditSnapshotUnchanged(productId, snapshot, isCurrent = () => true) {
  const fields = [
    'code', 'name', 'category', 'quantity', 'cost_price', 'sale_price',
    'colors', 'sizes', 'variants', 'location', 'description',
    'size_guide', 'size_guide_image', 'image_url'
  ];
  if (!snapshot || fields.some(field => !Object.prototype.hasOwnProperty.call(snapshot, field))) {
    const error = new Error('PRODUCT_EDIT_CONFLICT: No se pudo recuperar la versión completa del producto que abriste. Recarga el inventario y vuelve a editarlo.');
    error.code = 'PRODUCT_EDIT_CONFLICT';
    throw error;
  }
  const { data, error: readError } = await sb.from('products')
    .select(fields.join(','))
    .eq('id', productId)
    .maybeSingle();
  if (!isCurrent()) return false;
  if (readError) {
    const error = new Error('No se pudo verificar si otra sesión modificó el producto: ' + (readError.message || readError));
    error.code = 'PRODUCT_EDIT_SNAPSHOT_CHECK_FAILED';
    throw error;
  }
  if (!data) {
    const error = new Error('PRODUCT_EDIT_CONFLICT: El producto ya no existe o dejó de estar disponible. No se sobrescribió ningún dato.');
    error.code = 'PRODUCT_EDIT_CONFLICT';
    throw error;
  }
  const normalize = value => value == null ? null : value;
  const changed = fields.filter(field => JSON.stringify(normalize(snapshot[field])) !== JSON.stringify(normalize(data[field])));
  if (changed.length) {
    const labels = {
      code: 'SKU', name: 'nombre', category: 'categoría', quantity: 'stock',
      cost_price: 'precio de compra', sale_price: 'precio de venta',
      colors: 'colores', sizes: 'tallas', variants: 'variantes',
      location: 'ubicación', description: 'descripción',
      size_guide: 'guía de tallas', size_guide_image: 'foto de guía',
      image_url: 'foto principal'
    };
    const error = new Error('PRODUCT_EDIT_CONFLICT: Este producto cambió en otra sesión desde que lo abriste (' + changed.map(field => labels[field] || field).join(', ') + '). No se sobrescribieron los cambios nuevos. Recarga el inventario y vuelve a editar.');
    error.code = 'PRODUCT_EDIT_CONFLICT';
    error.changedFields = changed;
    throw error;
  }
  return true;
}
`;

  html = replaceExactly(
    html,
    'async function guardarProducto(agregarOtro=false){',
    helper + '\nasync function guardarProducto(agregarOtro=false){',
    'insert product snapshot guard'
  );

  html = replaceExactly(
    html,
    'const existing=await sb.from("products").select("id,image_url,size_guide_image,variants").eq("id",originalProductId).maybeSingle();',
    'const existing=await sb.from("products").select("*").eq("id",originalProductId).maybeSingle();',
    'fallback editor snapshot must include every conflict-checked field'
  );

  html = replaceExactly(
    html,
    'if(isEditing){\n     const {data:updatedProduct,error}=await sb.from("products").update(obj).eq("id",originalProductId).select("id").maybeSingle();',
    'if(isEditing){\n     await assertAdminProductEditSnapshotUnchanged(originalProductId,previousProduct,isCurrent);if(!isCurrent())return false;\n     const {data:updatedProduct,error}=await sb.from("products").update(obj).eq("id",originalProductId).select("id").maybeSingle();',
    'block stale editor before first database write'
  );

  html = replaceExactly(
    html,
    'const retryHint=savedProductId?"\\n\\nEl producto puede haber quedado guardado. No lo crees de nuevo: verifica que el formulario siga en modo “Completar/Editar producto” y vuelve a intentar la subida.":"";',
    'const retryHint=savedProductId&&error?.code!=="PRODUCT_EDIT_CONFLICT"?"\\n\\nEl producto puede haber quedado guardado. No lo crees de nuevo: verifica que el formulario siga en modo “Completar/Editar producto” y vuelve a intentar la subida.":"";',
    'do not show post-save retry hint for a pre-write stale conflict'
  );

  return html;
}
