export function classifyWebPushResult({statusCode,errorCode}={}){
 const status=Number(statusCode)||0;
 if(status>=200&&status<300)return {kind:'accepted',retryable:false,revokeSubscription:false,errorCode:null};
 if(status===404||status===410)return {kind:'expired_subscription',retryable:false,revokeSubscription:true,errorCode:'push_endpoint_expired'};
 if(status===429||status===408||status>=500||status===0)return {kind:'retryable_error',retryable:true,revokeSubscription:false,errorCode:'push_temporary_failure'};
 return {kind:'permanent_error',retryable:false,revokeSubscription:false,errorCode:String(errorCode||`push_http_${status}`).replace(/[^A-Za-z0-9_.-]/g,'').slice(0,80)||'push_permanent_failure'};
}
export function pushRetryDelaySeconds(attempts,retryAfterHeader='',now=Date.now()){
 const header=String(retryAfterHeader||'').trim();
 if(header){
  if(/^\d+$/.test(header))return Math.min(Math.max(Number(header),5),3600);
  const isImfFixdate=/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(header);
  const isRfc850Date=/^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), \d{2}-(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2} \d{2}:\d{2}:\d{2} GMT$/.test(header);
  const isAsctimeDate=/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [ \d]\d \d{2}:\d{2}:\d{2} \d{4}$/.test(header);
  const isHttpDate=isImfFixdate||isRfc850Date||isAsctimeDate;
  const retryAt=isHttpDate?Date.parse(header):NaN,currentTime=Number(now);
  if(Number.isFinite(retryAt)&&Number.isFinite(currentTime)){
   const seconds=Math.ceil((retryAt-currentTime)/1000);
   return Math.min(Math.max(seconds,5),3600);
  }
 }
 return Math.min(3600,5*2**Math.min(Math.max(Number(attempts)||1,1),9));
}
export function pushDispatcherIsEnabled(env={}){
 return env.ADMIN_PUSH_ENABLED==='true'&&!!env.ADMIN_PUSH_WORKER_TOKEN&&!!env.ADMIN_PUSH_VAPID_PUBLIC_KEY&&!!env.ADMIN_PUSH_VAPID_PRIVATE_KEY&&/^mailto:[^\s@]+@[^\s@]+$/.test(String(env.ADMIN_PUSH_VAPID_SUBJECT||''))&&!!env.ADMIN_PUSH_DATA_ENCRYPTION_KEY&&!!env.SUPABASE_URL&&!!env.SUPABASE_SERVICE_ROLE_KEY;
}
