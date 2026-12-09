function replaceExactly(source, before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) {
    throw new Error(`Private Sandbox cost-profile patch ${label}: expected exactly one source anchor, found ${count}`);
  }
  return source.replace(before, after);
}

export function patchPrivateSandboxProductCostConfirmation(source) {
  let html = String(source);

  const helper = `
function adminCostProfileResponseMatches(row, expected) {
  if (!row || typeof row !== 'object') return false;
  return String(row.product_id || '') === String(expected.product_id || '')
    && String(row.variant_key || '') === String(expected.variant_key || '')
    && Number(row.purchase_cost) === Number(expected.purchase_cost)
    && Number(row.import_cost) === Number(expected.import_cost)
    && Number(row.other_cost) === Number(expected.other_cost)
    && String(row.effective_from || '') === String(expected.effective_from || '');
}
`;
  html = replaceExactly(
    html,
    'async function guardarPerfilCosto(){',
    helper + '\nasync function guardarPerfilCosto(){',
    'insert exact cost profile response validator'
  );

  html = replaceExactly(
    html,
    "const {error}=await sb.rpc('admin_upsert_product_cost',{p_product_id:productId,p_variant_key:variant,p_purchase_cost:purchase,p_import_cost:importCost,p_other_cost:otherCost,p_effective_from:effective});\n   if(error){if(status)status.textContent=/function .* does not exist|schema cache/i.test(error.message||'')?'La migración financiera todavía no está activa en Supabase.':'No se pudo guardar el coste histórico: '+error.message;return}\n   if(status)status.textContent='Coste histórico guardado. Las ventas anteriores conservan su coste original.';",
    "const {data,error}=await sb.rpc('admin_upsert_product_cost',{p_product_id:productId,p_variant_key:variant,p_purchase_cost:purchase,p_import_cost:importCost,p_other_cost:otherCost,p_effective_from:effective});\n   if(error){if(status)status.textContent=/function .* does not exist|schema cache/i.test(error.message||'')?'La migración financiera todavía no está activa en Supabase.':'No se pudo guardar el coste histórico: '+error.message;return}\n   const savedProfile=Array.isArray(data)?data[0]:data;if(!adminCostProfileResponseMatches(savedProfile,{product_id:productId,variant_key:variant,purchase_cost:purchase,import_cost:importCost,other_cost:otherCost,effective_from:effective})){if(status)status.textContent='Supabase no confirmó el registro exacto del coste histórico. No se informó un guardado exitoso; vuelve a consultar antes de repetir.';return}\n   if(status)status.textContent='Coste histórico guardado. Las ventas anteriores conservan su coste original.';",
    'require returned persisted cost profile'
  );
  return html;
}
