function replaceFunction(source, startMarker, endMarker, replacement, label) {
  const startCount = source.split(startMarker).length - 1;
  const endCount = source.split(endMarker).length - 1;
  if (startCount !== 1 || endCount !== 1) {
    throw new Error(`Private Sandbox inventory idempotency patch ${label}: expected one function boundary, found start=${startCount}, end=${endCount}`);
  }
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  if (end < 0) throw new Error(`Private Sandbox inventory idempotency patch ${label}: function end not found`);
  return source.slice(0, start) + replacement + '\n' + source.slice(end + 1);
}

function replaceExactly(source, before, after, label) {
  const occurrences = source.split(before).length - 1;
  if (occurrences !== 1) {
    throw new Error(`Private Sandbox inventory idempotency patch ${label}: expected one source anchor, found ${occurrences}`);
  }
  return source.replace(before, after);
}

const helpers = String.raw`
function adminInventoryStorageKey(kind){
 const userId=String(adminSessionUserId||'').trim();
 if(!userId||!['sale','movement'].includes(kind))return '';
 return 'sirevya:admin:inventory:pending:v1:'+encodeURIComponent(userId)+':'+kind;
}
function readAdminInventoryRequest(kind,signature){
 const storageKey=adminInventoryStorageKey(kind);
 const blockedMessage='Hay una operación anterior sin confirmar. Repite exactamente los mismos datos para reintentarla o verifica el historial antes de iniciar otra.';
 if(!storageKey)return {blocked:true,message:'No se pudo confirmar el usuario administrativo; no se envió la operación.'};
 try{
  const storage=globalThis.localStorage;
  if(!storage||typeof storage.getItem!=='function')return {blocked:true,message:'El almacenamiento local no está disponible; no se puede proteger el reintento idempotente.'};
  const raw=storage.getItem(storageKey);
  if(!raw)return {blocked:false,storageKey,signature,isRetry:false,requestId:''};
  const pending=JSON.parse(raw);
  if(!pending||typeof pending.request_id!=='string'||!pending.request_id||typeof pending.signature!=='string')return {blocked:true,message:blockedMessage};
  if(pending.signature!==signature)return {blocked:true,message:blockedMessage};
  return {blocked:false,storageKey,signature,isRetry:true,requestId:pending.request_id,payload:pending.payload||null};
 }catch(_){return {blocked:true,message:'No se pudo leer la operación pendiente; verifica el historial antes de iniciar otra.'};}
}
function ensureAdminInventoryRequest(kind,signature,state,payload){
 const pending=state||readAdminInventoryRequest(kind,signature);
 if(pending.blocked||pending.requestId)return pending;
 try{
  const storage=globalThis.localStorage;
  const requestId=globalThis.crypto?.randomUUID?.();
  if(!storage||typeof storage.setItem!=='function'||!requestId)return {blocked:true,message:'No se pudo crear una clave idempotente; no se envió la operación.'};
  storage.setItem(pending.storageKey,JSON.stringify({request_id:requestId,signature,payload}));
  return {...pending,requestId,isRetry:false,payload};
 }catch(_){return {blocked:true,message:'No se pudo guardar la clave idempotente; no se envió la operación.'};}
}
function clearAdminInventoryRequest(kind,requestId){
 const storageKey=adminInventoryStorageKey(kind);
 if(!storageKey||!requestId)return false;
 try{
  const storage=globalThis.localStorage;
  const pending=JSON.parse(storage?.getItem(storageKey)||'null');
  if(pending?.request_id!==requestId)return false;
  storage.removeItem(storageKey);
  return true;
 }catch(_){return false;}
}
`;

const registrarVenta = String.raw`async function registrarVenta(){
 const pid=String($('vProducto').value||''),q=Number($('vCantidad').value)||0,p=productos.find(x=>String(x.id)===pid);
 const saleDateField=String($('vFecha').value||''),saleDate=saleDateField||new Date().toISOString().slice(0,10);
 if(!p||!Number.isInteger(q)||q<1)return alert('Selecciona un producto y una cantidad entera válida.');
 const variants=parseVariants(p.variants);
 const selectedKey=String($('vVariant')?.value||'');
 let color='',size='',chosen=null;
 if(variants.length){
   chosen=variants.find(v=>variantKey(v.color,v.size)===selectedKey)||null;
   if(!chosen)return alert('Selecciona una variante válida.');
   color=String(chosen.color||'');size=String(chosen.size||'');
 }
 const signature=JSON.stringify([String(p.id),q,saleDateField,color,size]);
 const requestState=readAdminInventoryRequest('sale',signature);
 if(requestState.blocked)return alert(requestState.message);
 const effectiveSaleDate=requestState.isRetry&&requestState.payload?.p_sale_date?requestState.payload.p_sale_date:saleDate;
 if(!requestState.isRetry){
   if(variants.length&&availableVariantStock(p,color,size)<q)return alert('La cantidad de esa variante no está disponible o está reservada temporalmente.');
   if(!variants.length&&availableQuantity(p)<q)return alert('La cantidad no está disponible o está reservada temporalmente.');
 }
 const rpcPayload={p_product_id:p.id,p_quantity:q,p_sale_date:effectiveSaleDate,p_color:color,p_size:size};
 const pending=ensureAdminInventoryRequest('sale',signature,requestState,rpcPayload);
 if(pending.blocked)return alert(pending.message);
 const savedPayload=pending.payload||rpcPayload;
 let rpcResult;
 try{
  rpcResult=await sb.rpc('admin_register_inventory_sale_secure',{...savedPayload,p_request_id:pending.requestId});
 }catch(error){return alert('No se pudo confirmar la venta. Conservé la misma clave; verifica el historial y reintenta con los mismos datos. '+(error?.message||String(error)));}
 if(rpcResult?.error)return alert('No se pudo confirmar la venta. Conservé la misma clave; verifica el historial y reintenta con los mismos datos. '+(rpcResult.error.message||'Error de Supabase.'));
 const result=Array.isArray(rpcResult.data)?rpcResult.data[0]:rpcResult.data;
 if(!result?.success){if(result?.code!=='SALE_REQUEST_ID_REUSED')clearAdminInventoryRequest('sale',pending.requestId);return alert(result?.message||'No se pudo registrar la venta.');}
 clearAdminInventoryRequest('sale',pending.requestId);
 notifyPublicCatalogChanged();
 toast(result.idempotent_replay?'La venta ya estaba registrada; no se volvió a descontar inventario.':'Venta registrada y stock actualizado correctamente');
 $('vCantidad').value=1;
 void cargarTodo().catch(error=>console.error('No se pudo actualizar el resumen del administrador tras registrar venta:',error));
}`;

const registrarMovimiento = String.raw`async function registrarMovimiento(){
 if(window.__jmInventoryMovementBusy)return;
 window.__jmInventoryMovementBusy=true;
 const movementButton=document.querySelector('button[onclick="registrarMovimiento()"]');
 if(movementButton){movementButton.disabled=true;movementButton.dataset.originalText=movementButton.textContent;movementButton.textContent='Guardando movimiento...';}
 try{
  const productId=String($('mProducto').value||''),q=Number($('mCantidad').value)||0,t=String($('mTipo').value||'');
  const rawMotive=String($('mMotivo').value||'').trim(),selectedKey=String($('mVariante')?.value||'');
  const signature=JSON.stringify([productId,t,q,rawMotive,selectedKey]);
  const requestState=readAdminInventoryRequest('movement',signature);
  if(requestState.blocked)return alert(requestState.message);
  const p=productos.find(x=>String(x.id)===productId);
  if(!p||!Number.isInteger(q)||q<1)return alert('Selecciona un producto y una cantidad entera válida.');
  const variants=parseVariants(p.variants);
  let chosenVariant=null;
  if(variants.length){
   const idx=variants.findIndex(v=>variantKey(v.color,v.size)===selectedKey);
   if(idx<0)return alert('Selecciona una variante válida.');
   chosenVariant=variants[idx];
   const current=Math.max(0,Number(chosenVariant.stock)||0);
   if(!requestState.isRetry&&t==='salida'&&current<q)return alert('No hay suficiente stock en esa variante.');
  }else if(!requestState.isRetry&&t==='salida'&&Math.max(0,Number(p.quantity)||0)<q){
   return alert('No hay suficiente stock.');
  }
  const rpcPayload={p_product_id:p.id,p_type:t,p_quantity:q,p_motive:rawMotive,p_color:chosenVariant?.color||'',p_size:chosenVariant?.size||''};
  const pending=ensureAdminInventoryRequest('movement',signature,requestState,rpcPayload);
  if(pending.blocked)return alert(pending.message);
  const savedPayload=pending.payload||rpcPayload;
  let rpcResult;
  try{
   rpcResult=await sb.rpc('admin_adjust_inventory_movement_secure',{...savedPayload,p_request_id:pending.requestId});
  }catch(error){rpcResult={error};}
  if(!rpcResult?.error){
   const result=Array.isArray(rpcResult.data)?rpcResult.data[0]:rpcResult.data;
   if(!result?.success){if(result?.code!=='INVENTORY_REQUEST_ID_REUSED')clearAdminInventoryRequest('movement',pending.requestId);return alert(result?.message||'Supabase no confirmó el movimiento; el inventario no se modificó.');}
   clearAdminInventoryRequest('movement',pending.requestId);
   notifyPublicCatalogChanged();
   toast(result.idempotent_replay?'El movimiento ya estaba registrado; no se volvió a modificar el stock.':'Movimiento registrado');
   $('mCantidad').value=1;$('mMotivo').value='';
   void cargarTodo().catch(error=>console.error('No se pudo actualizar el resumen del administrador tras registrar movimiento:',error));
   return;
  }
  const rpcMessage=String(rpcResult.error?.message||'');
  const missingRpc=rpcResult.error?.code==='PGRST202'||/could not find the function|function .* does not exist|schema cache/i.test(rpcMessage);
  if(missingRpc){clearAdminInventoryRequest('movement',pending.requestId);return alert('No se modificó el inventario. Primero ejecuta variedades_jm_funciones_admin_atomicas_CORREGIDO.sql en Supabase para que el movimiento y su historial se guarden en una sola transacción.');}
  return alert('No se pudo confirmar el movimiento. Conservé la misma clave; verifica el historial y reintenta con los mismos datos. '+rpcMessage);
 }catch(error){
  console.error('Error registrando el movimiento de inventario:',error);
  alert('No se pudo completar el movimiento. Antes de volver a intentarlo, comprueba el stock y el historial en el administrador.');
 }finally{
  window.__jmInventoryMovementBusy=false;
  if(movementButton){movementButton.disabled=false;movementButton.textContent=movementButton.dataset.originalText||'🔄 Registrar movimiento';delete movementButton.dataset.originalText;}
 }
}`;

export function patchPrivateSandboxAdminInventoryIdempotency(source) {
  let html = String(source);
  html = replaceFunction(html, 'async function registrarVenta(){', '\nfunction adminHistoryPageInfo(', registrarVenta, 'POS sale handler');
  html = replaceFunction(html, 'async function registrarMovimiento(){', '\nconst INVENTORY_MOVEMENT_LOG_TIME_ZONE=', registrarMovimiento, 'inventory movement handler');
  html = replaceExactly(html, 'async function registrarVenta(){', helpers + '\nasync function registrarVenta(){', 'idempotency helper insertion');
  return html;
}
