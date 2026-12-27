import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { decryptWhatsappValue, encryptWhatsappValue } from "../_shared/whatsapp-crypto.ts";
import { decodeHumanQueueCursor, encodeHumanQueueCursor, humanQueueCursorFilter, normalizeHumanQueueId, splitHumanQueuePage, WHATSAPP_HUMAN_QUEUE_PAGE_SIZE } from "../whatsapp-ai/human-queue-core.mjs";

const corsHeaders={'access-control-allow-origin':'https://sirevya.com.co','access-control-allow-headers':'authorization, apikey, content-type, x-client-info','access-control-allow-methods':'POST, OPTIONS','vary':'origin'};
function json(body:unknown,status=200){return new Response(JSON.stringify(body),{status,headers:{...corsHeaders,'content-type':'application/json; charset=utf-8','cache-control':'no-store'}})}
function asSingle<T>(value:any):T|null{return Array.isArray(value)?(value[0] as T)||null:value&&typeof value==='object'?value as T:null}

Deno.serve(async request=>{
  if(request.method==='OPTIONS')return new Response('ok',{headers:corsHeaders});
  if(request.method!=='POST')return json({error:'method_not_allowed'},405);
  const authorization=request.headers.get('authorization')||'';
  if(!/^Bearer\s+\S+$/i.test(authorization))return json({error:'admin_auth_required'},401);
  const url=Deno.env.get('SUPABASE_URL')||'',anonKey=Deno.env.get('SUPABASE_ANON_KEY')||'',serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',encryptionKey=Deno.env.get('WHATSAPP_DATA_ENCRYPTION_KEY')||'';
  if(!url||!anonKey||!serviceKey||!encryptionKey)return json({error:'service_unavailable'},503);
  const userClient=createClient(url,anonKey,{global:{headers:{Authorization:authorization}},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const {data:userData,error:userError}=await userClient.auth.getUser();
  if(userError||!userData?.user?.id)return json({error:'admin_auth_required'},401);
  const {data:isAdmin,error:adminError}=await userClient.rpc('is_store_admin');
  if(adminError||isAdmin!==true)return json({error:'admin_required'},403);
  let body:any;try{const raw=await request.text();if(raw.length>4000)return json({error:'payload_too_large'},413);body=JSON.parse(raw||'{}')}catch{return json({error:'invalid_request'},400)}
  const db=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
  const action=String(body?.action||'');
  if(action==='list'){
    const cursor=body?.cursor==null?null:decodeHumanQueueCursor(body.cursor);
    if(body?.cursor!=null&&!cursor)return json({error:'invalid_cursor'},400);
    let query=db.from('whatsapp_ai_human_handoff_queue').select('id::text,sender_hash,recipient_ciphertext,message_ciphertext,intent,reason,status,created_at,assigned_at,assigned_to').in('status',['open','assigned']).gt('expires_at',new Date().toISOString()).order('created_at',{ascending:true}).order('id',{ascending:true});
    if(cursor)query=query.or(humanQueueCursorFilter(cursor));
    const {data,error}=await query.limit(WHATSAPP_HUMAN_QUEUE_PAGE_SIZE+1);
    if(error||!Array.isArray(data))return json({error:'queue_unavailable'},503);
    const {rows,hasMore}=splitHumanQueuePage(data);
    const nextCursor=hasMore?encodeHumanQueueCursor(rows[rows.length-1]):null;
    if(hasMore&&!nextCursor)return json({error:'queue_cursor_unavailable'},503);
    const items=[];
    for(const row of rows){
      let recipient='',message='';
      try{recipient=await decryptWhatsappValue<string>(row.recipient_ciphertext,encryptionKey)}catch{}
      try{message=await decryptWhatsappValue<string>(row.message_ciphertext,encryptionKey)}catch{}
      items.push({id:row.id,intent:row.intent,reason:row.reason,status:row.status,created_at:row.created_at,assigned_at:row.assigned_at,assigned_to_me:row.assigned_to===userData.user.id,recipient,message});
    }
    return json({items,next_cursor:nextCursor,page_size:WHATSAPP_HUMAN_QUEUE_PAGE_SIZE});
  }
  const id=normalizeHumanQueueId(body?.id);
  if(!id)return json({error:'invalid_item_id'},400);
  if(action==='assign'){
    const {data,error}=await db.from('whatsapp_ai_human_handoff_queue').update({status:'assigned',assigned_to:userData.user.id,assigned_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq('id',id).eq('status','open').gt('expires_at',new Date().toISOString()).select('id,status').maybeSingle();
    if(error)return json({error:'queue_update_failed'},503);
    if(!data)return json({error:'item_unavailable'},409);
    return json({ok:true,status:data.status});
  }
  if(action==='reply'){
    const message=String(body?.message??'').split(String.fromCharCode(0)).join('').trim();
    if(!message||message.length>1000)return json({error:'invalid_message'},400);
    const requestId=String(body?.request_id??'').trim().toLowerCase();
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId))return json({error:'invalid_request_id'},400);
    const encrypted=await encryptWhatsappValue(message,encryptionKey);
    const dedupeKey=`wa-human:${id}:${userData.user.id}:${requestId}`;
    const {data,error}=await db.rpc('whatsapp_ai_admin_enqueue_human_reply',{
      p_queue_id:id,
      p_admin_user_id:userData.user.id,
      p_payload:encrypted,
      p_dedupe_key:dedupeKey,
    });
    if(error)return json({error:'reply_queue_failed'},503);
    if(data!==true)return json({error:'reply_window_closed_or_assignment_lost'},409);
    return json({ok:true,status:'queued',message:'Respuesta cifrada en cola; el envío depende de que el canal esté autorizado y habilitado.'});
  }
  if(action==='resolve'){
    const {data,error}=await db.from('whatsapp_ai_human_handoff_queue').update({status:'resolved',resolved_at:new Date().toISOString(),updated_at:new Date().toISOString(),recipient_ciphertext:null,message_ciphertext:null}).eq('id',id).in('status',['open','assigned']).select('id,status').maybeSingle();
    if(error)return json({error:'queue_update_failed'},503);
    if(!data)return json({error:'item_unavailable'},409);
    return json({ok:true,status:data.status});
  }
  if(action==='resume'){
    const {data,error}=await db.rpc('whatsapp_ai_admin_resume_handoff',{p_queue_id:id,p_admin_user_id:userData.user.id});
    if(error)return json({error:'queue_resume_failed'},503);
    if(data!==true)return json({error:'item_unavailable'},409);
    return json({ok:true,status:'resolved',bot_resumed:true});
  }
  return json({error:'unsupported_action'},400);
});
