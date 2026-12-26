import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { encryptAdminPushValue } from "../_shared/admin-push-crypto.ts";
import { sha256Hex } from "../_shared/whatsapp-crypto.ts";
import { normalizeAdminPushExpiration } from "../_shared/admin-push-expiry.mjs";

const corsHeaders={
  'access-control-allow-origin':'https://sirevya.com.co',
  'access-control-allow-headers':'authorization, apikey, content-type, x-client-info',
  'access-control-allow-methods':'POST, OPTIONS',
  'vary':'origin',
};
function json(body:unknown,status=200){return new Response(JSON.stringify(body),{status,headers:{...corsHeaders,'content-type':'application/json; charset=utf-8','cache-control':'no-store'}})}
function validSubscription(value:any){
  if(!value||typeof value!=='object')return false;
  try{const url=new URL(String(value.endpoint||''));return url.protocol==='https:'&&url.hostname.length>2&&url.href.length<=3000&&typeof value.keys?.p256dh==='string'&&/^[A-Za-z0-9_-]{20,256}$/.test(value.keys.p256dh)&&typeof value.keys?.auth==='string'&&/^[A-Za-z0-9_-]{12,128}$/.test(value.keys.auth)}catch{return false}
}

Deno.serve(async request=>{
  if(request.method==='OPTIONS')return new Response('ok',{headers:corsHeaders});
  if(request.method!=='POST')return json({error:'method_not_allowed'},405);
  const authHeader=request.headers.get('authorization')||'';
  if(!/^Bearer\s+\S+$/i.test(authHeader))return json({error:'admin_auth_required'},401);
  const supabaseUrl=Deno.env.get('SUPABASE_URL')||'',anonKey=Deno.env.get('SUPABASE_ANON_KEY')||'',serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
  if(!supabaseUrl||!anonKey||!serviceKey)return json({error:'service_unavailable'},503);
  const userClient=createClient(supabaseUrl,anonKey,{global:{headers:{Authorization:authHeader}},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const {data:userData,error:userError}=await userClient.auth.getUser();
  if(userError||!userData?.user?.id)return json({error:'admin_auth_required'},401);
  const {data:isAdmin,error:adminError}=await userClient.rpc('is_store_admin');
  if(adminError||isAdmin!==true)return json({error:'admin_required'},403);
  const supabase=createClient(supabaseUrl,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
  let body:any;try{const text=await request.text();if(text.length>12_000)return json({error:'payload_too_large'},413);body=JSON.parse(text)}catch{return json({error:'invalid_request'},400)}
  const action=String(body?.action||'');

  if(action==='status'){
    const endpoint=String(body?.endpoint||'');
    try{const url=new URL(endpoint);if(url.protocol!=='https:'||url.href.length>3000)return json({error:'invalid_subscription'},400)}catch{return json({error:'invalid_subscription'},400)}
    const subject=Deno.env.get('ADMIN_PUSH_VAPID_SUBJECT')||'';
    const dispatcherReady=Deno.env.get('ADMIN_PUSH_ENABLED')==='true'
      &&!!Deno.env.get('ADMIN_PUSH_WORKER_TOKEN')
      &&!!Deno.env.get('ADMIN_PUSH_VAPID_PUBLIC_KEY')
      &&!!Deno.env.get('ADMIN_PUSH_VAPID_PRIVATE_KEY')
      &&/^mailto:[^\s@]+@[^\s@]+$/.test(subject)
      &&!!Deno.env.get('ADMIN_PUSH_DATA_ENCRYPTION_KEY');
    if(!dispatcherReady)return json({ok:true,active:false});
    try{
      const hash=await sha256Hex(endpoint);
      const {data,error}=await supabase.rpc('admin_push_is_subscription_active',{p_admin_user_id:userData.user.id,p_subscription_hash:hash});
      if(error||typeof data!=='boolean')return json({error:'push_status_unavailable'},503);
      return json({ok:true,active:data});
    }catch{return json({error:'push_status_unavailable'},503)}
  }
  if(action==='config'){
    const publicKey=Deno.env.get('ADMIN_PUSH_VAPID_PUBLIC_KEY')||'';
    if(Deno.env.get('ADMIN_PUSH_ENABLED')!=='true'||!publicKey)return json({error:'push_not_enabled'},503);
    return json({ok:true,publicKey});
  }
  if(action==='subscribe'){
    const publicKey=Deno.env.get('ADMIN_PUSH_VAPID_PUBLIC_KEY')||'',encryptionKey=Deno.env.get('ADMIN_PUSH_DATA_ENCRYPTION_KEY')||'';
    if(Deno.env.get('ADMIN_PUSH_ENABLED')!=='true'||!publicKey||!encryptionKey)return json({error:'push_not_enabled'},503);
    const subscription=body?.subscription;
    if(!validSubscription(subscription))return json({error:'invalid_subscription'},400);
    const expiry=normalizeAdminPushExpiration(subscription.expirationTime);
    if(!expiry.ok)return json({error:'invalid_subscription'},400);
    try{
      const hash=await sha256Hex(subscription.endpoint);
      const envelope=await encryptAdminPushValue({endpoint:subscription.endpoint,keys:{p256dh:subscription.keys.p256dh,auth:subscription.keys.auth},expirationTime:expiry.expiresAt?Date.parse(expiry.expiresAt):null},encryptionKey);
      const {data,error}=await supabase.rpc('admin_push_upsert_subscription',{p_admin_user_id:userData.user.id,p_subscription_hash:hash,p_subscription_envelope:envelope,p_encryption_key_version:1,p_expires_at:expiry.expiresAt});
      if(error||!data)return json({error:'subscription_save_failed'},503);
      return json({ok:true});
    }catch{return json({error:'subscription_save_failed'},503)}
  }
  if(action==='unsubscribe'){
    const endpoint=String(body?.endpoint||'');
    try{const url=new URL(endpoint);if(url.protocol!=='https:'||url.href.length>3000)return json({error:'invalid_subscription'},400)}catch{return json({error:'invalid_subscription'},400)}
    try{
      const hash=await sha256Hex(endpoint);
      const {error}=await supabase.rpc('admin_push_revoke_subscription',{p_admin_user_id:userData.user.id,p_subscription_hash:hash});
      if(error)return json({error:'subscription_revoke_failed'},503);
      return json({ok:true});
    }catch{return json({error:'subscription_revoke_failed'},503)}
  }
  return json({error:'unsupported_action'},400);
});
