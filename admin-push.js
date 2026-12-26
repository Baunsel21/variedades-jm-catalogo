'use strict';

let adminPushBusy=false;
function pushStatus(message,kind='info'){
  const node=document.getElementById('adminPushStatus');
  if(node){node.textContent=message;node.dataset.kind=kind;}
}
function pushContext(){try{return window.getSirevyaAdminRuntime?.()||null}catch{return null}}
function supportsAdminPush(){return window.isSecureContext&&'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window}
function decodeVapidPublicKey(value){
  const normalized=String(value||'').replace(/-/g,'+').replace(/_/g,'/');
  if(!/^[A-Za-z0-9+/]+={0,2}$/.test(normalized))throw new Error('invalid key');
  const bytes=Uint8Array.from(atob(normalized.padEnd(Math.ceil(normalized.length/4)*4,'=')),character=>character.charCodeAt(0));
  if(bytes.length!==65)throw new Error('invalid public key');
  return bytes;
}
async function getAdminPushSubscription(){
  if(!('serviceWorker' in navigator))return null;
  const registration=await navigator.serviceWorker.getRegistration('/');
  return registration?.pushManager?.getSubscription?.()||null;
}
async function adminPushCall(context,body){
  if(!context?.client?.functions?.invoke)throw new Error('admin_session_unavailable');
  if(context.isCurrent&&!context.isCurrent())throw new Error('admin_session_changed');
  const {data,error}=await context.client.functions.invoke('admin-push-subscriptions',{body});
  if(error||!data?.ok)throw new Error(data?.error||'push_request_failed');
  if(context.isCurrent&&!context.isCurrent())throw new Error('admin_session_changed');
  return data;
}
async function refreshAdminPushControl(){
  const button=document.getElementById('adminPushToggle');
  const context=pushContext();
  if(!button)return false;
  if(!context?.authorized){button.disabled=true;button.textContent='Push (requiere admin)';return false;}
  button.disabled=false;
  if(!supportsAdminPush()){
    button.disabled=true;button.textContent='Push no disponible';
    pushStatus('Este navegador o contexto no admite Push; los avisos locales existentes siguen separados.','err');
    return false;
  }
  try{
    const subscription=await getAdminPushSubscription();
    button.textContent=subscription?'Desactivar Push':'Configurar notificaciones Push';
    button.setAttribute('aria-pressed',String(Boolean(subscription)));
    pushStatus(subscription?'Push tiene una suscripción en este navegador. La entrega depende del navegador y sistema operativo.':'Push apagado; no se pidió permiso ni se creó una suscripción.');
    return Boolean(subscription);
  }catch(_){pushStatus('No se pudo consultar el estado local de Push.','err');return false;}
}
async function toggleAdminPush(){
  if(adminPushBusy)return;
  const context=pushContext();
  if(!context?.authorized||!context?.userId){pushStatus('Inicia sesión con la cuenta administradora autorizada.','err');return;}
  if(!supportsAdminPush()){pushStatus('Push requiere HTTPS y un navegador compatible.','err');return;}
  const button=document.getElementById('adminPushToggle');
  adminPushBusy=true;if(button)button.disabled=true;
  try{
    const existing=await getAdminPushSubscription();
    if(existing){
      await adminPushCall(context,{action:'unsubscribe',endpoint:existing.endpoint});
      const removed=await existing.unsubscribe();
      if(!removed)throw new Error('browser_subscription_revoke_failed');
      pushStatus('Push desactivado en este navegador. No se modificó ningún pedido ni Telegram.','ok');
      return;
    }
    // Comprobar primero que el servidor tiene la función y VAPID público;
    // solo después de un clic explícito se solicita permiso al navegador.
    const config=await adminPushCall(context,{action:'config'});
    if(Notification.permission==='denied')throw new Error('permission_denied');
    const permission=Notification.permission==='default'?await Notification.requestPermission():Notification.permission;
    if(permission!=='granted')throw new Error('permission_not_granted');
    const registration=await navigator.serviceWorker.register('/sw.js',{scope:'/'});
    await navigator.serviceWorker.ready;
    const subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:decodeVapidPublicKey(config.publicKey)});
    try{
      await adminPushCall(context,{action:'subscribe',subscription:subscription.toJSON()});
    }catch(error){await subscription.unsubscribe().catch(()=>{});throw error;}
    pushStatus('Push activado. Solo se envía un aviso genérico; abre el administrador para revisar el pedido.','ok');
  }catch(error){
    const code=String(error?.message||'');
    pushStatus(code==='push_not_enabled'?'Push aún no está configurado en el servidor; no se solicitó permiso.':code==='permission_denied'?'Chrome bloqueó Push; revisa el permiso del sitio.':code==='permission_not_granted'?'No se concedió permiso; Push continúa apagado.':'No se pudo configurar Push; no se activó el envío.','err');
  }finally{
    adminPushBusy=false;if(button)button.disabled=false;
    await refreshAdminPushControl();
  }
}
async function isAdminPushSubscriptionActive(){
  try{
    const context=pushContext();
    if(!context?.authorized||!context?.userId)return false;
    const subscription=await getAdminPushSubscription();
    if(!subscription)return false;
    // La suscripción del navegador por sí sola no confirma que el backend pueda entregar.
    const status=await adminPushCall(context,{action:'status',endpoint:subscription.endpoint});
    return status.active===true;
  }catch{return false}
}
window.toggleAdminPush=toggleAdminPush;
window.refreshAdminPushControl=refreshAdminPushControl;
window.isAdminPushSubscriptionActive=isAdminPushSubscriptionActive;
