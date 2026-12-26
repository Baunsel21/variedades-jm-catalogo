'use strict';

let whatsappHumanQueueBusy=false;
function setWhatsAppHumanQueueStatus(message,kind='info'){
  const node=document.getElementById('whatsappHumanQueueStatus');
  if(node){node.textContent=message;node.dataset.kind=kind;}
}
function currentSirevyaAdmin(){try{return window.getSirevyaAdminRuntime?.()||null}catch{return null}}
function createQueueButton(label,action,id){
  const button=document.createElement('button');button.type='button';button.className='softbtn';button.textContent=label;button.addEventListener('click',()=>void updateWhatsAppHandoffItem(action,id));return button;
}
function humanQueueDate(value){
  const date=new Date(value);if(!Number.isFinite(date.getTime()))return 'Fecha no disponible';
  try{return new Intl.DateTimeFormat('es-CO',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Bogota'}).format(date)}catch{return 'Fecha no disponible'}
}
function renderWhatsAppHumanQueue(items){
  const root=document.getElementById('whatsappHumanQueueList');if(!root)return;
  root.replaceChildren();
  if(!items.length){const empty=document.createElement('p');empty.className='muted';empty.textContent='No hay solicitudes humanas activas.';root.appendChild(empty);return;}
  for(const item of items){
    const card=document.createElement('article');card.style.cssText='display:grid;grid-template-columns:minmax(0,1fr);gap:8px;padding:14px;margin:10px 0;border:1px solid #eadfd8;border-radius:12px;background:#fff';
    const heading=document.createElement('strong');heading.textContent=`Atención ${item.status==='assigned'?'asignada':'pendiente'} · ${humanQueueDate(item.created_at)}`;
    const contact=document.createElement('p');contact.style.margin='0';contact.textContent=item.recipient?`WhatsApp: ${item.recipient}`:'Número no disponible';
    const reason=document.createElement('p');reason.style.margin='0';reason.textContent=`Motivo: ${String(item.reason||'consulta').replace(/[_-]+/g,' ')}`;
    const message=document.createElement('p');message.style.cssText='margin:0;white-space:pre-wrap;overflow-wrap:anywhere';message.textContent=item.message||'El contenido cifrado no pudo leerse.';
    const actions=document.createElement('div');actions.style.cssText='display:flex;flex-wrap:wrap;gap:8px';
    if(item.status==='open')actions.appendChild(createQueueButton('Tomar solicitud','assign',item.id));
    actions.appendChild(createQueueButton('Resolver y borrar datos','resolve',item.id));
    card.append(heading,contact,reason,message,actions);root.appendChild(card);
  }
}
async function invokeWhatsAppHumanQueue(context,body){
  if(!context?.client?.functions?.invoke||!context.authorized)throw new Error('admin_required');
  if(context.isCurrent&&!context.isCurrent())throw new Error('session_changed');
  const {data,error}=await context.client.functions.invoke('whatsapp-ai-human-queue',{body});
  if(error||data?.error)throw new Error(data?.error||'queue_unavailable');
  if(context.isCurrent&&!context.isCurrent())throw new Error('session_changed');
  return data;
}
async function loadWhatsAppHumanQueue(){
  if(whatsappHumanQueueBusy)return;
  const context=currentSirevyaAdmin();
  if(!context?.authorized){setWhatsAppHumanQueueStatus('Inicia sesión con una cuenta administradora autorizada.','err');return;}
  whatsappHumanQueueBusy=true;const button=document.getElementById('whatsappHumanQueueRefresh');if(button)button.disabled=true;
  setWhatsAppHumanQueueStatus('Consultando solicitudes cifradas…');
  try{const result=await invokeWhatsAppHumanQueue(context,{action:'list'});if(!Array.isArray(result.items))throw new Error('invalid_queue_response');const items=result.items;renderWhatsAppHumanQueue(items);setWhatsAppHumanQueueStatus(`${items.length} solicitud${items.length===1?'':'es'} activa${items.length===1?'':'s'} · solo lectura hasta tomar o resolver.`,'ok');}
  catch(_){setWhatsAppHumanQueueStatus('No se pudo consultar la cola humana. No se asumió que estuviera vacía.','err');}
  finally{whatsappHumanQueueBusy=false;if(button)button.disabled=false;}
}
async function updateWhatsAppHandoffItem(action,id){
  if(!['assign','resolve'].includes(action)||whatsappHumanQueueBusy)return;
  if(action==='resolve'&&!window.confirm('¿Resolver esta solicitud y borrar permanentemente el mensaje y número cifrados?'))return;
  const context=currentSirevyaAdmin();
  if(!context?.authorized){setWhatsAppHumanQueueStatus('La sesión administradora ya no está autorizada.','err');return;}
  whatsappHumanQueueBusy=true;setWhatsAppHumanQueueStatus(action==='assign'?'Asignando solicitud…':'Borrando contenido y cerrando solicitud…');
  const button=document.getElementById('whatsappHumanQueueRefresh');if(button)button.disabled=true;
  try{await invokeWhatsAppHumanQueue(context,{action,id});whatsappHumanQueueBusy=false;await loadWhatsAppHumanQueue();}
  catch(_){setWhatsAppHumanQueueStatus('No se pudo actualizar la solicitud.','err');}
  finally{whatsappHumanQueueBusy=false;if(button)button.disabled=false;}
}
window.loadWhatsAppHumanQueue=loadWhatsAppHumanQueue;
