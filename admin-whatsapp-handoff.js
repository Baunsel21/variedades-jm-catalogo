'use strict';

let whatsappHumanQueueBusy=false;
let whatsappHumanQueueCursorStack=[null];
let whatsappHumanQueueNextCursor=null;
const WHATSAPP_HUMAN_QUEUE_PAGE_SIZE=50;

function setWhatsAppHumanQueueStatus(message,kind='info'){
  const node=document.getElementById('whatsappHumanQueueStatus');
  if(node){node.textContent=message;node.dataset.kind=kind;}
}
function currentSirevyaAdmin(){try{return window.getSirevyaAdminRuntime?.()||null}catch{return null}}
function updateWhatsAppHumanQueuePagination(busy=false){
  const previous=document.getElementById('whatsappHumanQueuePrevious');
  const next=document.getElementById('whatsappHumanQueueNext');
  const page=document.getElementById('whatsappHumanQueuePage');
  if(previous)previous.disabled=busy||whatsappHumanQueueCursorStack.length<=1;
  if(next)next.disabled=busy||!whatsappHumanQueueNextCursor;
  if(page)page.textContent=`Página ${whatsappHumanQueueCursorStack.length}${whatsappHumanQueueNextCursor?' · hay más solicitudes':' · no hay más páginas'}`;
}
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
  if(!items.length){const empty=document.createElement('p');empty.className='muted';empty.textContent=whatsappHumanQueueCursorStack.length>1?'No hay solicitudes activas en esta página. Usa Anterior para volver.':'No hay solicitudes humanas activas.';root.appendChild(empty);return;}
  for(const item of items){
    const card=document.createElement('article');card.style.cssText='display:grid;grid-template-columns:minmax(0,1fr);gap:8px;padding:14px;margin:10px 0;border:1px solid #eadfd8;border-radius:12px;background:#fff';
    const heading=document.createElement('strong');heading.textContent=`Atención ${item.status==='assigned'?'asignada':'pendiente'} · ${humanQueueDate(item.created_at)}`;
    const contact=document.createElement('p');contact.style.margin='0';contact.textContent=item.recipient?`WhatsApp: ${item.recipient}`:'Número no disponible';
    const reason=document.createElement('p');reason.style.margin='0';reason.textContent=`Motivo: ${String(item.reason||'consulta').replace(/[_-]+/g,' ')}`;
    const message=document.createElement('p');message.style.cssText='margin:0;white-space:pre-wrap;overflow-wrap:anywhere';message.textContent=item.message||'El contenido cifrado no pudo leerse.';
    const actions=document.createElement('div');actions.style.cssText='display:flex;flex-wrap:wrap;gap:8px';
    if(item.status==='open')actions.appendChild(createQueueButton('Tomar solicitud','assign',item.id));
    if(item.status==='assigned'&&item.assigned_to_me===true)actions.appendChild(createQueueReply(item));
    actions.appendChild(createQueueButton('Resolver y borrar datos','resolve',item.id));
    actions.appendChild(createQueueButton('Cerrar y reactivar bot','resume',item.id));
    card.append(heading,contact,reason,message,actions);root.appendChild(card);
  }
}
function createWhatsAppReplyRequestId(){
  const cryptoApi=window.crypto;
  if(typeof cryptoApi?.randomUUID==='function')return cryptoApi.randomUUID();
  if(!cryptoApi?.getRandomValues)throw new Error('secure_random_unavailable');
  const bytes=new Uint8Array(16);cryptoApi.getRandomValues(bytes);
  bytes[6]=(bytes[6]&0x0f)|0x40;bytes[8]=(bytes[8]&0x3f)|0x80;
  const hex=Array.from(bytes,value=>value.toString(16).padStart(2,'0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
function createQueueReply(item){
  let requestId='';
  const wrapper=document.createElement('div');
  wrapper.style.cssText='display:grid;grid-template-columns:minmax(0,1fr);gap:7px;width:100%';
  const input=document.createElement('textarea');
  input.maxLength=1000;
  input.rows=3;
  input.placeholder='Escribe una respuesta manual (máximo 1000 caracteres)…';
  input.setAttribute('aria-label','Respuesta manual para esta solicitud de WhatsApp');
  const button=document.createElement('button');
  button.type='button';
  button.className='softbtn';
  button.textContent='Encolar respuesta';
  input.addEventListener('input',()=>{try{requestId=createWhatsAppReplyRequestId()}catch{requestId=''}});
  button.addEventListener('click',()=>void sendWhatsAppHumanReply(item.id,input,button,()=>{
    if(!requestId)requestId=createWhatsAppReplyRequestId();
    return requestId;
  }));
  const note=document.createElement('small');
  note.className='muted';
  note.textContent='Solo se encola dentro de la ventana de atención de 24 horas. El envío requiere que WhatsApp esté habilitado.';
  wrapper.append(input,button,note);
  return wrapper;
}
async function sendWhatsAppHumanReply(id,input,button,getRequestId){
  if(whatsappHumanQueueBusy)return;
  const message=String(input?.value||'').trim();
  if(!message||message.length>1000){setWhatsAppHumanQueueStatus('Escribe una respuesta de 1 a 1000 caracteres.','err');return;}
  const context=currentSirevyaAdmin();
  if(!context?.authorized){setWhatsAppHumanQueueStatus('La sesión administradora ya no está autorizada.','err');return;}
  let requestId='';
  try{requestId=String(getRequestId?.()||'')}catch(_){setWhatsAppHumanQueueStatus('No se pudo generar una clave segura para la respuesta.','err');return;}
  if(!requestId){setWhatsAppHumanQueueStatus('No se pudo generar una clave segura para la respuesta.','err');return;}
  whatsappHumanQueueBusy=true;
  if(button)button.disabled=true;
  if(input)input.disabled=true;
  setWhatsAppHumanQueueStatus('Cifrando y encolando la respuesta…');
  try{
    await invokeWhatsAppHumanQueue(context,{action:'reply',id,message,request_id:requestId});
    input.value='';
    input.dispatchEvent(new Event('input',{bubbles:true}));
    setWhatsAppHumanQueueStatus('Respuesta cifrada en cola. No se afirma que Meta la haya enviado o entregado.','ok');
  }catch(_){
    setWhatsAppHumanQueueStatus('No se pudo encolar: puedes reintentar la misma respuesta sin crear otra salida duplicada. Verifica también que siga abierta la ventana de 24 horas.','err');
  }finally{
    whatsappHumanQueueBusy=false;
    if(input)input.disabled=false;
    if(button)button.disabled=false;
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
async function loadWhatsAppHumanQueue({reset=true}={}){
  if(whatsappHumanQueueBusy)return false;
  const context=currentSirevyaAdmin();
  if(!context?.authorized){setWhatsAppHumanQueueStatus('Inicia sesión con una cuenta administradora autorizada.','err');return false;}
  const cursor=reset?null:whatsappHumanQueueCursorStack[whatsappHumanQueueCursorStack.length-1];
  whatsappHumanQueueBusy=true;
  const button=document.getElementById('whatsappHumanQueueRefresh');if(button)button.disabled=true;
  updateWhatsAppHumanQueuePagination(true);
  setWhatsAppHumanQueueStatus('Consultando solicitudes cifradas…');
  try{
    const body=cursor?{action:'list',cursor}:{action:'list'};
    const result=await invokeWhatsAppHumanQueue(context,body);
    if(!Array.isArray(result.items)||result.items.length>WHATSAPP_HUMAN_QUEUE_PAGE_SIZE||result.page_size!==WHATSAPP_HUMAN_QUEUE_PAGE_SIZE||!Object.prototype.hasOwnProperty.call(result,'next_cursor'))throw new Error('invalid_queue_response');
    const nextCursor=result.next_cursor;
    if(nextCursor!==null&&(typeof nextCursor!=='string'||nextCursor.length>512||nextCursor===cursor||result.items.length!==WHATSAPP_HUMAN_QUEUE_PAGE_SIZE))throw new Error('invalid_queue_cursor');
    if(reset)whatsappHumanQueueCursorStack=[null];
    whatsappHumanQueueNextCursor=nextCursor;
    renderWhatsAppHumanQueue(result.items);
    setWhatsAppHumanQueueStatus(`${result.items.length} solicitud${result.items.length===1?'':'es'} en página ${whatsappHumanQueueCursorStack.length}${nextCursor?' · hay más solicitudes':' · no hay más páginas'} · solo lectura hasta tomar o resolver.`,'ok');
    return true;
  }
  catch(_){setWhatsAppHumanQueueStatus('No se pudo consultar la cola humana. No se asumió que estuviera vacía.','err');return false;}
  finally{whatsappHumanQueueBusy=false;if(button)button.disabled=false;updateWhatsAppHumanQueuePagination(false);}
}
async function changeWhatsAppHumanQueuePage(direction){
  if(whatsappHumanQueueBusy)return;
  const previousStack=[...whatsappHumanQueueCursorStack];
  if(direction===1&&whatsappHumanQueueNextCursor)whatsappHumanQueueCursorStack.push(whatsappHumanQueueNextCursor);
  else if(direction===-1&&whatsappHumanQueueCursorStack.length>1)whatsappHumanQueueCursorStack.pop();
  else return;
  const loaded=await loadWhatsAppHumanQueue({reset:false});
  if(!loaded){whatsappHumanQueueCursorStack=previousStack;updateWhatsAppHumanQueuePagination(false);}
}
async function updateWhatsAppHandoffItem(action,id){
  if(!['assign','resolve','resume'].includes(action)||whatsappHumanQueueBusy)return;
  if(action==='resolve'&&!window.confirm('¿Resolver esta solicitud y borrar permanentemente el mensaje y número cifrados?'))return;
  if(action==='resume'&&!window.confirm('¿Cerrar todas las solicitudes activas de este número, borrar los datos cifrados y reactivar las respuestas automáticas? Confirma solo si la atención humana terminó.'))return;
  const context=currentSirevyaAdmin();
  if(!context?.authorized){setWhatsAppHumanQueueStatus('La sesión administradora ya no está autorizada.','err');return;}
  whatsappHumanQueueBusy=true;setWhatsAppHumanQueueStatus(action==='assign'?'Asignando solicitud…':action==='resume'?'Cerrando atención humana y reactivando el bot…':'Borrando contenido y cerrando solicitud…');
  const button=document.getElementById('whatsappHumanQueueRefresh');if(button)button.disabled=true;
  updateWhatsAppHumanQueuePagination(true);
  try{await invokeWhatsAppHumanQueue(context,{action,id});whatsappHumanQueueBusy=false;await loadWhatsAppHumanQueue({reset:false});}
  catch(_){setWhatsAppHumanQueueStatus('No se pudo actualizar la solicitud.','err');}
  finally{whatsappHumanQueueBusy=false;if(button)button.disabled=false;updateWhatsAppHumanQueuePagination(false);}
}
window.loadWhatsAppHumanQueue=()=>void loadWhatsAppHumanQueue({reset:true});
window.changeWhatsAppHumanQueuePage=changeWhatsAppHumanQueuePage;
