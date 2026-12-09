function replaceExactly(source, before, after, label, expectedCount = 1) {
  const occurrences = source.split(before).length - 1;
  if (occurrences !== expectedCount) {
    throw new Error(`Private Sandbox create-guard patch ${label}: expected ${expectedCount} source anchor(s), found ${occurrences}`);
  }
  return source.replaceAll(before, after);
}

export function patchPrivateSandboxAdminCreateGuard(source) {
  let html = String(source);

  html = replaceExactly(
    html,
    ' async function guardarProducto(agregarOtro=false){\n const userId=adminSessionUserId,authEpoch=adminAuthEpoch,editorToken=editingProductImageLoadToken;',
    ' let privateSandboxProductSaveInFlight=false;\n async function guardarProducto(agregarOtro=false){\n if(privateSandboxProductSaveInFlight){toast("Ya hay un guardado de producto en curso. Espera a que termine antes de volver a guardar.");return false}\n privateSandboxProductSaveInFlight=true;\n try{\n const userId=adminSessionUserId,authEpoch=adminAuthEpoch,editorToken=editingProductImageLoadToken;',
    'install private-only save reentry guard'
  );

  html = replaceExactly(
    html,
    '\n}\nfunction limpiarProducto(){',
    '\n }finally{privateSandboxProductSaveInFlight=false}\n}\nfunction limpiarProducto(){',
    'release guard after every save outcome'
  );

  return html;
}
