import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { decryptWhatsappValue, constantTimeEqual } from "../_shared/whatsapp-crypto.ts";
import { dispatcherIsEnabled, sendWhatsAppText } from "../whatsapp-ai/dispatch-core.mjs";

const encoder=new TextEncoder();
function bearerIsValid(header:string|null,expected:string){return !!header&&!!expected&&header.startsWith('Bearer ')&&constantTimeEqual(encoder.encode(header.slice(7)),encoder.encode(expected))}
function safeEnvelope(value:any){if(value&&typeof value==='object'&&typeof value.iv==='string'&&typeof value.ciphertext==='string')return value;try{return JSON.parse(String(value||''))}catch{return null}}
function response(body:unknown,status=200){return new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}})}

Deno.serve(async request=>{
  if(request.method!=='POST')return response({error:'method_not_allowed'},405);
  const env={
    WHATSAPP_SENDER_ENABLED:Deno.env.get('WHATSAPP_SENDER_ENABLED')||'',
    WHATSAPP_ACCESS_TOKEN:Deno.env.get('WHATSAPP_ACCESS_TOKEN')||'',
    WHATSAPP_PHONE_NUMBER_ID:Deno.env.get('WHATSAPP_PHONE_NUMBER_ID')||'',
    WHATSAPP_GRAPH_API_VERSION:Deno.env.get('WHATSAPP_GRAPH_API_VERSION')||'',
    WHATSAPP_DISPATCHER_TOKEN:Deno.env.get('WHATSAPP_DISPATCHER_TOKEN')||'',
    WHATSAPP_DATA_ENCRYPTION_KEY:Deno.env.get('WHATSAPP_DATA_ENCRYPTION_KEY')||'',
    SUPABASE_URL:Deno.env.get('SUPABASE_URL')||'',
    SUPABASE_SERVICE_ROLE_KEY:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',
  };
  if(!bearerIsValid(request.headers.get('authorization'),env.WHATSAPP_DISPATCHER_TOKEN))return response({error:'unauthorized'},401);
  if(!dispatcherIsEnabled(env))return response({sender:'disabled',claimed:0,accepted:0,retryable:0,quarantined:0},200);
  let requestedLimit=10;try{const raw=await request.text();if(raw.length>2000)return response({error:'payload_too_large'},413);requestedLimit=Number(JSON.parse(raw||'{}')?.limit)||10}catch{return response({error:'invalid_request'},400)}
  const limit=Math.min(Math.max(Math.floor(requestedLimit),1),25);
  const supabase=createClient(env.SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:claimedRows,error:claimError}=await supabase.rpc('whatsapp_ai_claim_outbox',{p_limit:limit,p_lease_seconds:90});
  if(claimError)return response({error:'outbox_unavailable'},503);
  const rows=Array.isArray(claimedRows)?claimedRows:[];let accepted=0,retryable=0,quarantined=0;
  for(const row of rows){
    const id=Number(row?.id);
    if(!Number.isSafeInteger(id)||id<=0){quarantined++;continue}
    try{
      const recipientEnvelope=safeEnvelope(row?.recipient_ciphertext);
      if(!recipientEnvelope){await supabase.rpc('whatsapp_ai_retry_outbox',{p_id:id,p_delay_seconds:60,p_quarantine:true});quarantined++;continue}
      const recipient=await decryptWhatsappValue<string>(recipientEnvelope,env.WHATSAPP_DATA_ENCRYPTION_KEY);
      const message=await decryptWhatsappValue<string>(row?.payload,env.WHATSAPP_DATA_ENCRYPTION_KEY);
      if(Number.isFinite(Date.parse(String(row?.expires_at||'')))&&Date.parse(String(row.expires_at))<=Date.now()){
        await supabase.rpc('whatsapp_ai_retry_outbox',{p_id:id,p_delay_seconds:60,p_quarantine:true});quarantined++;continue;
      }
      const result=await sendWhatsAppText({
        apiVersion:env.WHATSAPP_GRAPH_API_VERSION,phoneNumberId:env.WHATSAPP_PHONE_NUMBER_ID,
        accessToken:env.WHATSAPP_ACCESS_TOKEN,recipient,text:message,
        dedupeKey:String(row?.dedupe_key||`wa:${id}`).slice(0,128),timeoutMs:8_000,
      });
      if(result.kind==='accepted'){
        const {data:finished,error:finishError}=await supabase.rpc('whatsapp_ai_accept_outbox',{p_id:id,p_provider_message_id:result.providerMessageId,p_http_status:result.httpStatus});
        if(finishError||finished!==true){
          await supabase.from('whatsapp_ai_outbox').update({provider_status:'unknown',last_http_status:result.httpStatus,last_error_code:'meta_accepted_local_state_unknown'}).eq('id',id).eq('status','processing');
          await supabase.rpc('whatsapp_ai_retry_outbox',{p_id:id,p_delay_seconds:60,p_quarantine:true});
          quarantined++;
        }else accepted++;
        continue;
      }
      const providerStatus=result.kind==='unknown_outcome'?'unknown':'failed';
      await supabase.from('whatsapp_ai_outbox').update({provider_status:providerStatus,last_http_status:result.httpStatus??null,last_error_code:String(result.errorCode||'send_error').slice(0,80)}).eq('id',id).eq('status','processing');
      if(result.kind==='retryable_error'&&result.retryable){
        await supabase.rpc('whatsapp_ai_retry_outbox',{p_id:id,p_delay_seconds:result.retryAfterSeconds||60,p_quarantine:false});retryable++;
      }else{
        // Meta no documenta idempotencia. 5xx, timeout o pérdida de conexión
        // pueden haber sido aceptados: se revisan manualmente, no se reenvían.
        await supabase.rpc('whatsapp_ai_retry_outbox',{p_id:id,p_delay_seconds:60,p_quarantine:true});quarantined++;
      }
    }catch(_){
      // Error de descifrado/DB con resultado de red potencialmente incierto: no reenviar.
      await supabase.from('whatsapp_ai_outbox').update({provider_status:'unknown',last_error_code:'dispatch_internal_or_outcome_unknown'}).eq('id',id).eq('status','processing');
      await supabase.rpc('whatsapp_ai_retry_outbox',{p_id:id,p_delay_seconds:60,p_quarantine:true});quarantined++;
    }
  }
  // La ejecución programada debe invocar purga de retención; se intenta tras cada lote.
  await supabase.rpc('whatsapp_ai_purge_expired',{p_batch:200});
  await supabase.rpc('whatsapp_ai_purge_handoff_queue',{p_batch:200});
  return response({sender:'configured',claimed:rows.length,accepted,retryable,quarantined,providerStatus:'accepted_is_not_delivery_confirmation'});
});
