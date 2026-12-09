function replaceExactly(source, before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) {
    throw new Error(`Private Sandbox R2 response patch ${label}: expected exactly one source anchor, found ${count}`);
  }
  return source.replace(before, after);
}

export function patchPrivateSandboxR2DeleteResponseGuard(source) {
  let html = String(source);

  const helper = `
function parseConfirmedAdminR2DeleteResponse(body, operation, requirePendingList = false) {
  let result;
  try { result = JSON.parse(String(body || '')); }
  catch (_) {
    throw new Error(operation + ': Cloudflare respondió con un formato inválido. No se confirmó ningún borrado físico.');
  }
  if (!result || typeof result !== 'object' || Array.isArray(result) || result.ok !== true ||
      !Number.isSafeInteger(result.deleted) || result.deleted < 0 ||
      (requirePendingList && !Array.isArray(result.pending))) {
    throw new Error(operation + ': Cloudflare no confirmó el resultado completo de la limpieza. No se marcará como finalizada.');
  }
  return result;
}
`;
  html = replaceExactly(
    html,
    'async function deleteProductImagesFromR2(productId,isCurrent=()=>true){',
    helper + '\nasync function deleteProductImagesFromR2(productId,isCurrent=()=>true){',
    'insert strict delete response validator'
  );

  html = replaceExactly(
    html,
    'try{return JSON.parse(body)}catch{return {ok:true,deleted:0}}',
    "return parseConfirmedAdminR2DeleteResponse(body,'No se pudo confirmar la limpieza de imágenes del producto',true)",
    'product cleanup response must be valid JSON with ok/deleted/pending'
  );

  html = replaceExactly(
    html,
    'try{return JSON.parse(body)}catch{return {ok:true,deleted:1}}',
    "return parseConfirmedAdminR2DeleteResponse(body,'No se pudo confirmar la eliminación de la imagen',false)",
    'single image deletion response must be valid JSON with ok/deleted'
  );

  return html;
}
