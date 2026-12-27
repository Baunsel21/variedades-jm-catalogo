import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
// @ts-ignore Deno resolves the npm package through its Node compatibility layer.
import webpush from "npm:web-push@3.6.7";
import { decryptAdminPushValue } from "../_shared/admin-push-crypto.ts";
import { constantTimeEqual } from "../_shared/whatsapp-crypto.ts";
import { classifyWebPushResult, pushDispatcherIsEnabled, pushRetryDelaySeconds } from "../admin-push-dispatcher/core.mjs";

const encoder=new TextEncoder();
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxBigint=9223372036854775807n;
function json(body:unknown,status=200){return new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}})}
function bearerIsValid(header:string|null,expected:string){return !!header&&!!expected&&header.startsWith('Bearer ')&&constantTimeEqual(encoder.encode(header.slice(7)),encoder.encode(expected))}
function positiveBigint(value:unknown):string|null{
  if(typeof value==='number')return Number.isSafeInteger(value)&&value>0?String(value):null;
  if(typeof value!=='string'||!/^[1-9][0-9]{0,18}$/.test(value))return null;
  try{return BigInt(value)<=maxBigint?value:null}catch{return null}
}
function isUuid(value:unknown):value is string{return typeof value==='string'&&uuidPattern.test(value)}
function safeEnvelope(value:unknown):{iv:string,ciphertext:string}|null{
  let parsed=value;
  if(typeof value==='string'){try{parsed=JSON.parse(value)}catch{return null}}
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return null;
  const envelope=parsed as Record<string,unknown>;
  return typeof envelope.iv==='string'&&!!envelope.iv&&typeof envelope.ciphertext==='string'&&!!envelope.ciphertext
    ?{iv:envelope.iv,ciphertext:envelope.ciphertext}:null;
}
function b64url(bytes:Uint8Array){let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'')}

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

  let body:any={};
  try{const raw=await request.text();if(raw.length>2000)return json({error:'payload_too_large'},413);body=raw?JSON.parse(raw):{}}
  catch{return json({error:'invalid_request'},400)}
  const limit=Math.min(Math.max(Math.floor(Number(body?.limit)||1),1),1);
  const supabase=createClient(env.SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  await supabase.rpc('whatsapp_handoff_push_purge_expired',{p_limit:200}).catch(()=>({error:true}));
  const webPush:any=(webpush as any)?.default||(webpush as any);
  try{webPush.setVapidDetails(env.ADMIN_PUSH_VAPID_SUBJECT,env.ADMIN_PUSH_VAPID_PUBLIC_KEY,env.ADMIN_PUSH_VAPID_PRIVATE_KEY)}
  catch{return json({error:'vapid_configuration_invalid'},503)}

  const {data:claimed,error:claimError}=await supabase.rpc('whatsapp_handoff_push_claim_outbox',{p_limit:limit,p_lease_seconds:300});
  if(claimError||!Array.isArray(claimed))return json({error:'handoff_push_queue_unavailable'},503);
  let accepted=0,retryable=0,quarantined=0,leaseLost=0;
  for(const row of claimed){
    const id=positiveBigint(row?.id),subscriptionId=positiveBigint(row?.subscription_id);
    const leaseToken=row?.lease_token,generation=row?.subscription_generation;
    if(!id||!subscriptionId||!isUuid(leaseToken)||!isUuid(generation)){leaseLost++;continue}
    const persistRetry=async(delay:number,quarantine:boolean,errorCode:string)=>{
      try{
        const {data,error}=await supabase.rpc('whatsapp_handoff_push_retry_outbox',{
          p_id:id,p_lease_token:leaseToken,p_subscription_generation:generation,
          p_delay_seconds:delay,p_quarantine:quarantine,p_error_code:errorCode,
        });
        if(error||!(data==='retryable'||data==='quarantined')){leaseLost++;return}
        if(data==='retryable')retryable++;else quarantined++;
      }catch{leaseLost++}
    };
    try{
      const {data,error}=await supabase.rpc('whatsapp_handoff_push_get_delivery_subscription',{p_id:id,p_lease_token:leaseToken});
      if(error||!Array.isArray(data)||data.length!==1){
        await persistRetry(pushRetryDelaySeconds(row.attempts),false,'subscription_unavailable');continue;
      }
      const delivery=data[0];
      if(delivery?.delivery_state==='quarantined'&&positiveBigint(delivery.subscription_id)===subscriptionId){quarantined++;continue}
      if(positiveBigint(delivery?.subscription_id)!==subscriptionId||delivery?.subscription_generation!==generation||delivery?.delivery_state!=='ready'){
        await persistRetry(60,true,'invalid_subscription_response');continue;
      }
      const envelope=safeEnvelope(delivery.subscription_envelope);
      if(!envelope){await persistRetry(60,true,'invalid_subscription_envelope');continue}
      const subscription=await decryptAdminPushValue<any>(envelope,env.ADMIN_PUSH_DATA_ENCRYPTION_KEY);
      const endpoint=new URL(String(subscription?.endpoint||''));
      if(endpoint.protocol!=='https:'||!subscription?.keys?.p256dh||!subscription?.keys?.auth){
        await persistRetry(60,true,'invalid_encrypted_subscription');continue;
      }
      const topic=b64url(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(String(row.event_key||id))))).slice(0,32);
      await webPush.sendNotification(subscription,JSON.stringify({type:'sirevya-whatsapp-handoff'}),{TTL:86400,urgency:'normal',topic});
      const {data:finished,error:finishError}=await supabase.rpc('whatsapp_handoff_push_finish_outbox',{
        p_id:id,p_lease_token:leaseToken,p_subscription_generation:generation,
      });
      if(finishError||finished!==true)await persistRetry(60,true,'provider_accepted_local_state_unknown');
      else accepted++;
    }catch(pushError){
      const error=pushError as any;
      const statusCode=Number(error?.statusCode||error?.status)||0;
      const classified=classifyWebPushResult({statusCode,errorCode:String(error?.code||'')});
      const outcomeUnknown=statusCode===0;
      await persistRetry(
        pushRetryDelaySeconds(row.attempts,error?.response?.headers?.get?.('retry-after')||''),
        outcomeUnknown||!classified.retryable,
        outcomeUnknown?'push_outcome_unknown':classified.errorCode||'push_error',
      );
    }
  }
  return json({claimed:claimed.length,accepted,retryable,quarantined,lease_lost:leaseLost,delivery:'push_service_accepted_not_device_confirmed'});
});
