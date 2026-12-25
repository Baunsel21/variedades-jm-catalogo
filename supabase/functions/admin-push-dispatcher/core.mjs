export function classifyWebPushResult({statusCode,errorCode}={}){
 const status=Number(statusCode)||0;
 if(status>=200&&status<300)return {kind:'accepted',retryable:false,revokeSubscription:false,errorCode:null};
 if(status===404||status===410)return {kind:'expired_subscription',retryable:false,revokeSubscription:true,errorCode:'push_endpoint_expired'};
 if(status===429||status===408||status>=500||status===0)return {kind:'retryable_error',retryable:true,revokeSubscription:false,errorCode:'push_temporary_failure'};
 return {kind:'permanent_error',retryable:false,revokeSubscription:false,errorCode:String(errorCode||`push_http_${status}`).replace(/[^A-Za-z0-9_.-]/g,'').slice(0,80)||'push_permanent_failure'};
}
export function pushRetryDelaySeconds(attempts,retryAfterHeader=''){
 const header=String(retryAfterHeader||'').trim();
 if(header){
  const parsed=Number(header);
  if(Number.isFinite(parsed)&&parsed>=0)return Math.min(Math.max(Math.ceil(parsed),5),3600);
 }
 return Math.min(3600,5*2**Math.min(Math.max(Number(attempts)||1,1),9));
}
export function pushDispatcherIsEnabled(env={}){
 return env.ADMIN_PUSH_ENABLED==='true'&&!!env.ADMIN_PUSH_WORKER_TOKEN&&!!env.ADMIN_PUSH_VAPID_PUBLIC_KEY&&!!env.ADMIN_PUSH_VAPID_PRIVATE_KEY&&/^mailto:[^\s@]+@[^\s@]+$/.test(String(env.ADMIN_PUSH_VAPID_SUBJECT||''))&&!!env.ADMIN_PUSH_DATA_ENCRYPTION_KEY&&!!env.SUPABASE_URL&&!!env.SUPABASE_SERVICE_ROLE_KEY;
}
