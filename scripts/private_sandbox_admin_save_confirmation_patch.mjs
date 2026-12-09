function replaceExactly(source, before, after, label, expectedCount = 1) {
  const occurrences = source.split(before).length - 1;
  if (occurrences !== expectedCount) {
    throw new Error(`Private Sandbox save-confirmation patch ${label}: expected ${expectedCount} source anchor(s), found ${occurrences}`);
  }
  return source.replaceAll(before, after);
}

export function patchPrivateSandboxAdminSaveConfirmation(source) {
  let html = String(source);

  html = replaceExactly(
    html,
    'const {error}=await sb.from("products").update(obj).eq("id",originalProductId);if(!isCurrent())return false;if(error)throw error;',
    'const {data:updatedProduct,error}=await sb.from("products").update(obj).eq("id",originalProductId).select("id").maybeSingle();if(!isCurrent())return false;if(error)throw error;if(!updatedProduct?.id)throw new Error("Supabase no confirmó el resultado del guardado. El cambio pudo haberse aplicado; verifica el producto antes de reintentar. El formulario se conservó.");',
    'product edit must confirm one affected row'
  );

  html = replaceExactly(
    html,
    'const updateVariants=await sb.from("products").update({variants:updatedVariants,quantity:totalVariantStock(updatedVariants)}).eq("id",originalProductId);if(!isCurrent())return false;if(updateVariants.error)throw new Error("Las fotos de variantes se subieron, pero no se pudo guardar su inventario: "+updateVariants.error.message);',
    'const updateVariants=await sb.from("products").update({variants:updatedVariants,quantity:totalVariantStock(updatedVariants)}).eq("id",originalProductId).select("id").maybeSingle();if(!isCurrent())return false;if(updateVariants.error)throw new Error("Las fotos de variantes se subieron, pero no se pudo guardar su inventario: "+updateVariants.error.message);if(!updateVariants.data?.id)throw new Error("Las fotos de variantes se subieron, pero Supabase no confirmó que se guardara el inventario del producto.");',
    'existing product variant update must confirm one affected row'
  );

  html = replaceExactly(
    html,
    'const updateVariants=await sb.from("products").update({variants:updatedVariants,quantity:totalVariantStock(updatedVariants)}).eq("id",savedProductId);if(!isCurrent())return false;if(updateVariants.error)throw new Error("El producto quedó creado, pero no se pudo guardar el inventario de variantes: "+updateVariants.error.message);',
    'const updateVariants=await sb.from("products").update({variants:updatedVariants,quantity:totalVariantStock(updatedVariants)}).eq("id",savedProductId).select("id").maybeSingle();if(!isCurrent())return false;if(updateVariants.error)throw new Error("El producto quedó creado, pero no se pudo guardar el inventario de variantes: "+updateVariants.error.message);if(!updateVariants.data?.id)throw new Error("El producto quedó creado y las fotos de variantes se subieron, pero Supabase no confirmó el guardado del inventario.");',
    'new product variant update must confirm one affected row'
  );

  return html;
}
