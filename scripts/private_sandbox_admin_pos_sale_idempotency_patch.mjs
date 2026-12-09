function replaceExactly(source, before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) {
    throw new Error(`Private Sandbox POS idempotency patch ${label}: expected exactly one source anchor, found ${count}`);
  }
  return source.replace(before, after);
}

export function patchPrivateSandboxPosSaleIdempotency(source) {
  let html = String(source);

  const helper = `
const ADMIN_POS_SALE_PENDING_KEY = 'sirevya_admin_pos_sale_pending_v1';
let adminPosSaleSubmitting = false;
function getAdminPosSaleRequestId(payload, options = {}) {
  const userId = String(adminSessionUserId || '');
  if (!userId) throw new Error('No hay una sesión administrativa válida para registrar la venta.');
  const identity = JSON.stringify([
    userId,
    String(payload.p_product_id || ''),
    Number(payload.p_quantity),
    String(payload.p_color || ''),
    String(payload.p_size || '')
  ]);
  const fingerprint = () => JSON.stringify([
    userId,
    String(payload.p_product_id || ''),
    Number(payload.p_quantity),
    String(payload.p_sale_date || ''),
    String(payload.p_color || ''),
    String(payload.p_size || '')
  ]);
  const implicitDate = options?.implicitDate === true;
  let pending = null;
  try {
    const raw = sessionStorage.getItem(ADMIN_POS_SALE_PENDING_KEY);
    if (raw) pending = JSON.parse(raw);
  } catch (_) {
    throw new Error('No se pudo leer el intento POS pendiente del navegador. No se enviará otra venta hasta recuperar la sesión.');
  }
  if (pending) {
    if (!pending || typeof pending !== 'object' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(pending.requestId || '')) ||
        typeof pending.fingerprint !== 'string' ||
        typeof pending.identity !== 'string') {
      throw new Error('Hay un intento POS pendiente con datos inválidos. No se enviará una nueva venta; revisa el estado con soporte.');
    }
    // If the date was chosen automatically, preserve the exact original date
    // after a reload even when the calendar input comes back empty on another day.
    if (implicitDate && pending.implicitDate === true &&
        pending.identity === identity && typeof pending.payload?.p_sale_date === 'string') {
      payload.p_sale_date = pending.payload.p_sale_date;
    }
    if (pending.fingerprint !== fingerprint()) {
      throw new Error('Hay una venta anterior sin confirmación. Mantén el mismo producto, variante, cantidad y fecha y vuelve a pulsar Registrar venta para reintentar esa misma operación; no se creará una segunda venta.');
    }
    return pending.requestId;
  }
  if (!globalThis.crypto || typeof globalThis.crypto.randomUUID !== 'function') {
    throw new Error('Este navegador no ofrece un generador seguro de identificadores. No se registrará la venta para evitar duplicados.');
  }
  const requestId = globalThis.crypto.randomUUID();
  try {
    sessionStorage.setItem(ADMIN_POS_SALE_PENDING_KEY, JSON.stringify({
      requestId,
      identity,
      fingerprint: fingerprint(),
      payload: {
        p_product_id: String(payload.p_product_id || ''),
        p_quantity: Number(payload.p_quantity),
        p_sale_date: String(payload.p_sale_date || ''),
        p_color: String(payload.p_color || ''),
        p_size: String(payload.p_size || '')
      },
      implicitDate,
      createdAt: Date.now()
    }));
  } catch (_) {
    throw new Error('No se pudo guardar el identificador seguro del intento POS. No se enviará la venta.');
  }
  return requestId;
}
function clearAdminPosSaleRequestId(requestId) {
  try {
    const raw = sessionStorage.getItem(ADMIN_POS_SALE_PENDING_KEY);
    const pending = raw ? JSON.parse(raw) : null;
    if (pending?.requestId === requestId) sessionStorage.removeItem(ADMIN_POS_SALE_PENDING_KEY);
  } catch (error) {
    console.warn('La venta se confirmó, pero no se pudo limpiar el identificador POS del navegador:', error);
  }
}
`

  html = replaceExactly(
    html,
    'async function registrarVenta(){',
    helper + '\nasync function registrarVenta(){',
    'insert persistent POS request identity helpers'
  );

  const start = html.indexOf('async function registrarVenta(){');
  const end = html.indexOf('\nfunction adminHistoryPageInfo', start);
  if (start < 0 || end < 0) throw new Error('POS registrarVenta function boundaries changed');

  const replacement = `async function registrarVenta(){
 if(adminPosSaleSubmitting)return false;
 const button=document.querySelector('button[onclick="registrarVenta()"]');
 const originalButtonText=button?.textContent||'';
 adminPosSaleSubmitting=true;
 if(button){button.disabled=true;button.textContent='Registrando…';}
 let requestId='';
 try{
  const pid=$("vProducto").value,q=Number($("vCantidad").value)||0,p=productos.find(x=>String(x.id)===String(pid));
  if(!p||q<1){alert("Selecciona un producto y una cantidad válida.");return false}
  let color="",size="";
  const variants=parseVariants(p.variants);
  if(variants.length){
    const chosen=availableVariants(p).find(v=>variantKey(v.color,v.size)===$("vVariant")?.value);
    if(!chosen||availableVariantStock(p,chosen.color,chosen.size)<q){alert("La cantidad de esa variante no está disponible o está reservada temporalmente.");return false}
    color=chosen.color;size=chosen.size;
  }else if(availableQuantity(p)<q){
    alert("La cantidad no está disponible o está reservada temporalmente.");return false;
  }
  const rawSaleDate=String($("vFecha").value||'').trim();
  const implicitDate=!rawSaleDate;
  const payload={
    p_product_id:p.id,
    p_quantity:q,
    p_sale_date:rawSaleDate||new Date().toISOString().slice(0,10),
    p_color:color,
    p_size:size
  };
  requestId=getAdminPosSaleRequestId(payload,{implicitDate});
  if(implicitDate)$("vFecha").value=payload.p_sale_date;
  const {data,error}=await sb.rpc("admin_register_inventory_sale_secure",{...payload,p_request_id:requestId});
  if(error){
    alert("No se pudo confirmar la respuesta del servidor. No cambies los datos de esta venta; vuelve a pulsar Registrar venta para reintentar la misma operación sin duplicarla. Detalle: "+error.message);
    return false;
  }
  const result=Array.isArray(data)?data[0]:data;
  if(!result?.success){
    clearAdminPosSaleRequestId(requestId);
    alert(result?.message||"No se pudo registrar la venta.");
    return false;
  }
  clearAdminPosSaleRequestId(requestId);
  notifyPublicCatalogChanged();
  toast(result.idempotent_replay?"La venta ya estaba registrada; no se descontó stock otra vez.":"Venta registrada y stock actualizado correctamente");
  $("vCantidad").value=1;
  void cargarTodo().catch(error=>console.error('No se pudo actualizar el resumen del administrador tras registrar venta:',error));
  return true;
 }catch(error){
  console.error('No se pudo confirmar el registro POS:',error);
  alert((error?.message||"No se pudo confirmar la venta.")+"\\n\\nConservamos el mismo identificador de intento cuando fue posible. No cambies los datos; vuelve a pulsar Registrar venta para reintentar sin duplicar.");
  return false;
 }finally{
  adminPosSaleSubmitting=false;
  if(button){button.disabled=false;button.textContent=originalButtonText||'💰 Registrar venta';}
 }
}`;
  html = html.slice(0, start) + replacement + html.slice(end);
  return html;
}
