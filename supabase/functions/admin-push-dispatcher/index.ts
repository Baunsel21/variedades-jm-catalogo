import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
// @ts-ignore Supabase Edge runtime resuelve el paquete npm con compatibilidad Node.
import webpush from "npm:web-push@3.6.7";
import { decryptAdminPushValue } from "../_shared/admin-push-crypto.ts";
import { constantTimeEqual } from "../_shared/whatsapp-crypto.ts";
import { classifyWebPushResult, pushDispatcherIsEnabled, pushRetryDelaySeconds } from "./core.mjs";

// Requiere migración 20261225015000 aplicada antes de desplegar este worker:
// sus RPC usan tokens de lease y generación UUID; mantener el envío apagado.
const encoder=new TextEncoder();
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxBigint=9223372036854775807n;
function bearerIsValid(header:string|null,expected:string){return !!header&&!!expected&&header.startsWith('Bearer ')&&constantTimeEqual(encoder.encode(header.slice(7)),encoder.encode(expected))}
function b64url(bytes:Uint8Array){let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'')}
function positiveBigint(value:any):string|null{
  if(typeof value==='number')return Number.isSafeInteger(value)&&value>0?String(value):null;
  if(typeof value!=='string'||!/^[1-9][0-9]{0,18}$/.test(value))return null;
  try{return BigInt(value)<=maxBigint?value:null}catch{return null}
}
function isUuid(value:any):value is string{return typeof value==='string'&&uuidPattern.test(value)}
function json(body:unknown,status=200){return new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}})}
function sleep(ms:number){return new Promise<void>(resolve=>setTimeout(resolve,ms))}
function startLeaseHeartbeat(supabase:any,id:string,leaseToken:string){
  let stopped=false,lost=false,pending:Promise<boolean>|null=null;
  let stopHeartbeat=()=>{};
  const stopSignal=new Promise<void>(resolve=>{stopHeartbeat=()=>resolve()});
  const renew=()=>{
    if(lost)return Promise.resolve(false);
    if(pending)return pending;
    pending=(async()=>{
      const controller=new AbortController();
      const timeout=setTimeout(()=>controller.abort(),10_000);
      try{
        const {data,error}=await supabase.rpc('admin_push_renew_outbox_lease',{p_id:id,p_lease_token:leaseToken,p_lease_seconds:60}).abortSignal(controller.signal);
        if(error||data!==true){lost=true;return false}
        return true;
      }catch{lost=true;return false}
      finally{clearTimeout(timeout);pending=null}
    })();
    return pending;
  };
  const loop=(async()=>{
    while(!stopped&&!lost){
      await Promise.race([sleep(15_000),stopSignal]);
      if(stopped||lost)break;
      await renew();
    }
  })();
  return {renewNow:renew,ownsLease:()=>!lost,stop:async()=>{stopped=true;stopHeartbeat();await loop}};
}
async function recordPushRetry(supabase:any,args:any):Promise<'retryable'|'quarantined'|null>{
  if(positiveBigint(args?.p_id)!==args?.p_id||!isUuid(args?.p_lease_token)||!isUuid(args?.p_subscription_generation))return null;
  try{
    const {data,error}=await supabase.rpc('admin_push_retry_outbox',args);
    if(error||!(data==='retryable'||data==='quarantined'))return null;
    return data;
  }catch{return null}
}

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
  let supabase:any=null;
  if(env.SUPABASE_URL&&env.SUPABASE_SERVICE_ROLE_KEY){
    try{supabase=createClient(env.SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}})}catch{ /* El cierre seguro ocurre antes del despacho. */ }
  }
  if(supabase){
    try{
      const {error:purgeError}=await supabase.rpc('admin_push_purge_expired_subscriptions',{p_limit:500});
      if(purgeError)console.warn('Sirevya admin Push retention cleanup failed.');
    }catch{console.warn('Sirevya admin Push retention cleanup failed.');}
  }
  // No se reclama ni envía con el flag apagado. El backlog no vencido se retiene
  // hasta su TTL de 24 h; la purga anterior elimina los vencidos.
  if(!pushDispatcherIsEnabled(env))return json({disabled:true,backlog:'retained_until_expiry',claimed:0,accepted:0,retryable:0,quarantined:0,lease_lost:0},200);
  if(!supabase)return json({error:'service_unavailable'},503);
  let body:any={};try{const raw=await request.text();if(raw.length>2000)return json({error:'payload_too_large'},413);body=raw?JSON.parse(raw):{}}catch{return json({error:'invalid_request'},400)}
  const limit=Math.min(Math.max(Math.floor(Number(body?.limit)||20),1),50);
  const webPush:any=(webpush as any)?.default||(webpush as any);
  try{webPush.setVapidDetails(env.ADMIN_PUSH_VAPID_SUBJECT,env.ADMIN_PUSH_VAPID_PUBLIC_KEY,env.ADMIN_PUSH_VAPID_PRIVATE_KEY)}catch{return json({error:'vapid_configuration_invalid'},503)}
  let claimedCount=0,accepted=0,retryable=0,quarantined=0,leaseLost=0,recoveryPending=0;
  const noteRecoveryPending=()=>{leaseLost++;recoveryPending++};
  while(claimedCount<limit){
    const {data:claimed,error:claimError}=await supabase.rpc('admin_push_claim_outbox',{p_limit:1,p_lease_seconds:60});
    if(claimError){
      if(claimedCount===0)return json({error:'push_queue_unavailable'},503);
      console.warn('Sirevya admin Push queue claim stopped after a partial batch.');
      break;
    }
    if(claimed===null||claimed===undefined){noteRecoveryPending();break}
    if(!Array.isArray(claimed)){noteRecoveryPending();break}
    if(claimed.length===0)break;
    if(claimed.length!==1){claimedCount+=claimed.length;leaseLost+=claimed.length;recoveryPending+=claimed.length;break}
    const row=claimed[0];
    claimedCount++;
    if(!row||typeof row!=='object'||Array.isArray(row)){noteRecoveryPending();continue}
    const id=positiveBigint(row.id),subscriptionId=positiveBigint(row.subscription_id),leaseToken=row.lease_token,claimedGeneration=row.subscription_generation;
    if(!id||!isUuid(leaseToken)||!isUuid(claimedGeneration)){
      // No untrusted claim fields are used for a mutation. SQL reclaims an expired lease
      // on a later authenticated invocation; the response reports that deferred recovery.
      noteRecoveryPending();continue;
    }
    const malformedClaim=!subscriptionId||!Number.isSafeInteger(row.attempts)||row.attempts<1||typeof row.event_key!=='string'||!row.event_key||row.event_key.length>100||!row.payload||typeof row.payload!=='object'||Array.isArray(row.payload)||row.payload.type!=='sirevya-admin-order';
    if(malformedClaim){
      const state=await recordPushRetry(supabase,{p_id:id,p_lease_token:leaseToken,p_subscription_generation:claimedGeneration,p_delay_seconds:60,p_quarantine:true,p_error_code:'malformed_claim_row'});
      if(state==='quarantined')quarantined++;else noteRecoveryPending();
      continue;
    }
    let leaseGeneration=claimedGeneration;
    const heartbeat=startLeaseHeartbeat(supabase,id,leaseToken);
    const persistRetry=async(delaySeconds:number,quarantine:boolean,errorCode:string)=>{
      const state=await recordPushRetry(supabase,{p_id:id,p_lease_token:leaseToken,p_subscription_generation:leaseGeneration,p_delay_seconds:delaySeconds,p_quarantine:quarantine,p_error_code:errorCode});
      if(state==='retryable')retryable++;else if(state==='quarantined')quarantined++;else noteRecoveryPending();
      return state;
    };
    try{
      let envelopeResult:any=null,subscriptionError:any=null;
      try{
        const result=await supabase.rpc('admin_push_get_delivery_subscription',{p_outbox_id:id,p_lease_token:leaseToken});
        envelopeResult=result?.data;subscriptionError=result?.error;
      }catch{
        await persistRetry(pushRetryDelaySeconds(row.attempts),false,'subscription_unavailable');continue;
      }
      if(subscriptionError){
        await persistRetry(pushRetryDelaySeconds(row.attempts),false,'subscription_unavailable');continue;
      }
      if(Array.isArray(envelopeResult)&&envelopeResult.length===0){
        await persistRetry(pushRetryDelaySeconds(row.attempts),false,'subscription_unavailable');continue;
      }
      if(!Array.isArray(envelopeResult)||envelopeResult.length!==1||!envelopeResult[0]||typeof envelopeResult[0]!=='object'||Array.isArray(envelopeResult[0])){
        await persistRetry(60,true,'malformed_subscription_response');continue;
      }
      const envelopeRow=envelopeResult[0];
      const responseSubscriptionId=positiveBigint(envelopeRow.subscription_id);
      const responseGeneration=isUuid(envelopeRow.subscription_generation)?envelopeRow.subscription_generation:null;
      if(envelopeRow.delivery_state==='quarantined'&&responseSubscriptionId===subscriptionId){quarantined++;continue}
      if(responseSubscriptionId===subscriptionId&&responseGeneration)leaseGeneration=responseGeneration;
      const envelope=envelopeRow.subscription_envelope;
      const validEnvelope=!!envelope&&typeof envelope==='object'&&!Array.isArray(envelope)&&typeof envelope.iv==='string'&&!!envelope.iv&&typeof envelope.ciphertext==='string'&&!!envelope.ciphertext;
      if(envelopeRow.delivery_state!=='ready'||responseSubscriptionId!==subscriptionId||!responseGeneration||!validEnvelope){
        await persistRetry(60,true,'malformed_subscription_response');continue;
      }
      const subscription=await decryptAdminPushValue<any>(envelopeRow.subscription_envelope,env.ADMIN_PUSH_DATA_ENCRYPTION_KEY);
      const endpoint=new URL(String(subscription?.endpoint||''));
      if(endpoint.protocol!=='https:'||!subscription?.keys?.p256dh||!subscription?.keys?.auth||!['sirevya-admin-order','sirevya-whatsapp-handoff'].includes(row?.payload?.type)){
        await persistRetry(60,true,'invalid_encrypted_subscription');continue;
      }
      const topic=b64url(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(String(row.event_key||id))))).slice(0,32);
      if(!heartbeat.ownsLease()||!await heartbeat.renewNow()){noteRecoveryPending();continue}
      try{
        await webPush.sendNotification(subscription,JSON.stringify({type:row.payload.type}),{TTL:86400,urgency:'normal',topic});
        const {data:finished,error:finishError}=await supabase.rpc('admin_push_finish_outbox',{p_id:id,p_lease_token:leaseToken,p_subscription_generation:leaseGeneration});
        if(finishError||finished!==true){
          await persistRetry(60,true,'provider_accepted_local_state_unknown');
        }else accepted++;
      }catch(pushError){
        const error=pushError as any;
        const classified=classifyWebPushResult({statusCode:Number(error?.statusCode||error?.status)||0,errorCode:String(error?.code||'')});
        const retryAfter=error?.response?.headers?.get?.('retry-after')||'';
        const delay=pushRetryDelaySeconds(row.attempts,retryAfter);
        if(classified.revokeSubscription){
          let revokeState:string|null=null;
          try{
            const {data,error:revokeError}=await supabase.rpc('admin_push_revoke_subscription_for_lease',{
              p_id:id,p_lease_token:leaseToken,p_subscription_generation:envelopeRow.subscription_generation,
            });
            if(!revokeError&&typeof data==='string')revokeState=data;
          }catch{ /* El resultado desconocido no autoriza revocar ni afirmar un retry. */ }
          if(revokeState==='revoked'||revokeState==='already_revoked')await persistRetry(delay,true,classified.errorCode);
          else if(revokeState==='generation_changed')await persistRetry(delay,false,'push_subscription_generation_changed');
          else noteRecoveryPending();
        }else await persistRetry(delay,!classified.retryable,classified.errorCode);
      }
    }catch(_){
      // Datos de suscripción, endpoints, clientes y excepciones nunca se registran.
      await persistRetry(60,true,'dispatch_internal_error');
    }finally{await heartbeat.stop()}
  }
  return json({claimed:claimedCount,accepted,retryable,quarantined,lease_lost:leaseLost,recovery_pending_after_lease_expiry:recoveryPending,delivery:'push_service_accepted_not_device_confirmed'});
});
