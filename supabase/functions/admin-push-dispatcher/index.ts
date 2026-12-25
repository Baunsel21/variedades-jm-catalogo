import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
// @ts-ignore Supabase Edge runtime resuelve el paquete npm con compatibilidad Node.
import webpush from "npm:web-push@3.6.7";
import { decryptAdminPushValue } from "../_shared/admin-push-crypto.ts";
import { constantTimeEqual } from "../_shared/whatsapp-crypto.ts";
import { classifyWebPushResult, pushDispatcherIsEnabled, pushRetryDelaySeconds } from "./core.mjs";

const encoder=new TextEncoder();
function bearerIsValid(header:string|null,expected:string){return !!header&&!!expected&&header.startsWith('Bearer ')&&constantTimeEqual(encoder.encode(header.slice(7)),encoder.encode(expected))}
function b64url(bytes:Uint8Array){let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'')}
function asSingle(value:any){return Array.isArray(value)?value[0]||null:value&&typeof value==='object'?value:null}
function json(body:unknown,status=200){return new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}})}

Deno.serve(async request=>{
  if(request.method!=='POST')return json({error:'method_not_allowed'},405);
  const env={
    ADMIN_PUSH_ENABLED:Deno.env.get('ADMIN_PUSH_ENABLED')||'',
    ADMIN_PUSH_WORKER_TOKEN:Deno.env.get('ADMIN_PUSH_WORKER_TOKEN')||'',
    ADMIN_PUSH_VAPID_PUBLIC_KEY:Deno.env.get('ADMIN_PUSH_VAPID_PUBLIC_KEY')||'',
    ADMIN_PUSH_VAPID_PRIVATE_KEY:Deno.env.get('ADMIN_PUSH_VAPID_PRIVATE_KEY')||'',
    ADMIN_PUSH_VAPID_SUBJECT:Deno.env.get('ADMIN_PUSH_VAPID_SUBJECT')||'',
    ADMIN_PUSH_DATA_ENCRYPTION_KEY:Deno.env.get('ADMIN_PUSH_DATA_ENCRYPTION_KEY')||'',
    SUPABASE_URL:Deno.env.get('SUPABASE_URL')||'',
    SUPABASE_SERVICE_ROLE_KEY:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',
  };
  if(!bearerIsValid(request.headers.get('authorization'),env.ADMIN_PUSH_WORKER_TOKEN))return json({error:'unauthorized'},401);
  if(!pushDispatcherIsEnabled(env))return json({disabled:true,claimed:0,accepted:0,retryable:0,quarantined:0},200);
  let body:any={};try{const raw=await request.text();if(raw.length>2000)return json({error:'payload_too_large'},413);body=raw?JSON.parse(raw):{}}catch{return json({error:'invalid_request'},400)}
  const limit=Math.min(Math.max(Math.floor(Number(body?.limit)||20),1),50);
  const supabase=createClient(env.SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  const webPush:any=(webpush as any)?.default||(webpush as any);
  try{webPush.setVapidDetails(env.ADMIN_PUSH_VAPID_SUBJECT,env.ADMIN_PUSH_VAPID_PUBLIC_KEY,env.ADMIN_PUSH_VAPID_PRIVATE_KEY)}catch{return json({error:'vapid_configuration_invalid'},503)}
  const {data:claimed,error:claimError}=await supabase.rpc('admin_push_claim_outbox',{p_limit:limit,p_lease_seconds:60});
  if(claimError)return json({error:'push_queue_unavailable'},503);
  const rows=Array.isArray(claimed)?claimed:[];let accepted=0,retryable=0,quarantined=0;
  for(const row of rows){
    const id=Number(row?.id),subscriptionId=Number(row?.subscription_id);
    if(!Number.isSafeInteger(id)||id<=0||!Number.isSafeInteger(subscriptionId)||subscriptionId<=0){quarantined++;continue}
    try{
      const {data:envelopeResult,error:subscriptionError}=await supabase.rpc('admin_push_get_delivery_subscription',{p_outbox_id:id});
      const envelopeRow=asSingle(envelopeResult);
      if(subscriptionError||!envelopeRow?.subscription_envelope){
        await supabase.rpc('admin_push_retry_outbox',{p_id:id,p_delay_seconds:60,p_quarantine:true,p_error_code:'subscription_unavailable'});
        quarantined++;continue;
      }
      const subscription=await decryptAdminPushValue<any>(envelopeRow.subscription_envelope,env.ADMIN_PUSH_DATA_ENCRYPTION_KEY);
      const endpoint=new URL(String(subscription?.endpoint||''));
      if(endpoint.protocol!=='https:'||!subscription?.keys?.p256dh||!subscription?.keys?.auth||row?.payload?.type!=='sirevya-admin-order'){
        await supabase.rpc('admin_push_retry_outbox',{p_id:id,p_delay_seconds:60,p_quarantine:true,p_error_code:'invalid_encrypted_subscription'});
        quarantined++;continue;
      }
      const topic=b64url(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(String(row.event_key||id))))).slice(0,32);
      try{
        await webPush.sendNotification(subscription,JSON.stringify({type:'sirevya-admin-order'}),{TTL:86400,urgency:'normal',topic});
        const {data:finished,error:finishError}=await supabase.rpc('admin_push_finish_outbox',{p_id:id});
        if(finishError||finished!==true){
          await supabase.rpc('admin_push_retry_outbox',{p_id:id,p_delay_seconds:60,p_quarantine:true,p_error_code:'provider_accepted_local_state_unknown'});
          quarantined++;
        }else accepted++;
      }catch(pushError){
        const error=pushError as any;
        const classified=classifyWebPushResult({statusCode:Number(error?.statusCode||error?.status)||0,errorCode:String(error?.code||'')});
        if(classified.revokeSubscription)await supabase.rpc('admin_push_revoke_subscription_by_id',{p_subscription_id:subscriptionId});
        const retryAfter=error?.response?.headers?.get?.('retry-after')||'';
        const delay=pushRetryDelaySeconds(Number(row.attempts)||1,retryAfter);
        await supabase.rpc('admin_push_retry_outbox',{p_id:id,p_delay_seconds:delay,p_quarantine:!classified.retryable,p_error_code:classified.errorCode});
        if(classified.retryable)retryable++;else quarantined++;
      }
    }catch(_){
      // Datos de suscripción, endpoints, clientes y excepciones nunca se registran.
      await supabase.rpc('admin_push_retry_outbox',{p_id:id,p_delay_seconds:60,p_quarantine:true,p_error_code:'dispatch_internal_error'});
      quarantined++;
    }
  }
  return json({claimed:rows.length,accepted,retryable,quarantined,delivery:'push_service_accepted_not_device_confirmed'});
});
