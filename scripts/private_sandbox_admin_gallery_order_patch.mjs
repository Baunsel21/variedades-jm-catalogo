function replaceExactly(source, before, after, label) {
  const occurrences = source.split(before).length - 1;
  if (occurrences !== 1) {
    throw new Error(`Private Sandbox gallery-order patch ${label}: expected one source anchor, found ${occurrences}`);
  }
  return source.replace(before, after);
}

export function patchPrivateSandboxAdminGalleryOrder(source) {
  let html = String(source);
  html = replaceExactly(
    html,
    'const byPath=new Map();',
    'const byPath=new Map();\n  const galleryOrder=await sb.from("product_images").select("sort_order").eq("product_id",productId).order("sort_order",{ascending:false}).limit(1);\n  ensureAdminOperationCurrent(isCurrent);\n  if(galleryOrder.error)throw new Error("No se pudo comprobar el orden actual de la galería; no se subió ninguna imagen: "+galleryOrder.error.message);\n  if(!Array.isArray(galleryOrder.data))throw new Error("Supabase no confirmó el orden actual de la galería; no se subió ninguna imagen.");\n  const lastSortOrder=Number(galleryOrder.data[0]?.sort_order);\n  if(galleryOrder.data.length&&!Number.isInteger(lastSortOrder))throw new Error("Supabase devolvió un orden de galería inválido; no se subió ninguna imagen.");\n  const nextSortOrder=galleryOrder.data.length?Math.max(0,lastSortOrder)+1:0;',
    'read the latest existing gallery order before upload'
  );
  html = replaceExactly(html, 'sort_order:i});', 'sort_order:nextSortOrder+i});', 'append new rows after the existing gallery order');
  html = replaceExactly(
    html,
    'const rollback=await sb.from(\'products\').update({image_url:oldPrimary}).eq(\'id\',productId);\n     if(!isEditorCurrent())return false;\n     if(rollback.error)console.error(\'No se pudo restaurar la foto principal tras el error de galería:\',rollback.error);',
    'const rollback=await sb.from(\'products\').update({image_url:oldPrimary}).eq(\'id\',productId).select(\'id\').maybeSingle();\n     if(!isEditorCurrent())return false;\n     if(rollback.error||!rollback.data?.id){const reason=rollback.error?.message||\'no se recibió una fila confirmada\';console.error(\'No se pudo restaurar la foto principal tras el error de galería:\',rollback.error||reason);throw new Error(\'No se pudo confirmar la restauración de la foto principal. Verifica la referencia del producto antes de continuar. \'+reason)}',
    'confirm the primary image rollback after gallery-delete failure'
  );
  return html;
}
