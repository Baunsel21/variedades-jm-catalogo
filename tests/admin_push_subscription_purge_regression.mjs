import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeAdminPushExpiration } from '../supabase/functions/_shared/admin-push-expiry.mjs';

const now=Date.parse('2026-12-25T20:00:00.000Z');
assert.deepEqual(normalizeAdminPushExpiration(null,now),{ok:true,expiresAt:null});
assert.deepEqual(normalizeAdminPushExpiration(undefined,now),{ok:true,expiresAt:null});
assert.deepEqual(normalizeAdminPushExpiration(now+60_000,now),{ok:true,expiresAt:'2026-12-25T20:01:00.000Z'});
for(const invalid of [now-1,'2026-12-25T20:01:00.000Z',NaN,Infinity,now+0.5,8.65e15]){
  assert.equal(normalizeAdminPushExpiration(invalid,now).ok,false,`expiración inválida: ${String(invalid)}`);
}

const subscriptionEndpoint=readFileSync(new URL('../supabase/functions/admin-push-subscriptions/index.ts',import.meta.url),'utf8');
const dispatchMigration=readFileSync(new URL('../supabase/migrations/20261225013000_admin_push_dispatch.sql.local-only',import.meta.url),'utf8');
const purgeMigration=readFileSync(new URL('../supabase/migrations/20261225014000_admin_push_expired_subscription_purge.sql.local-only',import.meta.url),'utf8');
assert.ok(subscriptionEndpoint.includes("await userClient.auth.getUser()"));
assert.ok(subscriptionEndpoint.includes("userClient.rpc('is_store_admin')"));
assert.ok(subscriptionEndpoint.includes('normalizeAdminPushExpiration(subscription.expirationTime)'));
assert.ok(subscriptionEndpoint.includes('p_expires_at:expiry.expiresAt'));
const adminCheck=subscriptionEndpoint.indexOf("userClient.rpc('is_store_admin')");
const write=subscriptionEndpoint.indexOf("supabase.rpc('admin_push_upsert_subscription'");
assert.ok(adminCheck>=0&&write>adminCheck,'La persistencia debe seguir detrás de la autorización admin');
const status=subscriptionEndpoint.indexOf("if(action==='status')");
assert.ok(status>adminCheck&&status<write,'El estado backend también queda detrás de autorización admin.');
assert.match(subscriptionEndpoint,/if\(!dispatcherReady\)return json\(\{ok:true,active:false\}\)/,'El backend no confirma activo si su configuración de entrega no está lista.');
assert.ok(subscriptionEndpoint.includes("supabase.rpc('admin_push_is_subscription_active'"),'La confirmación verifica la fila persistida para el endpoint actual.');
assert.match(dispatchMigration,/CREATE OR REPLACE FUNCTION public\.admin_push_is_subscription_active/,'El RPC de estado solo existe como función SQL explícita.');

const dispatcher=readFileSync(new URL('../supabase/functions/admin-push-dispatcher/index.ts',import.meta.url),'utf8');
const purge=dispatcher.indexOf("supabase.rpc('admin_push_purge_expired_subscriptions'");
const disabledGate=dispatcher.indexOf('if(!pushDispatcherIsEnabled(env))');
const claim=dispatcher.indexOf("supabase.rpc('admin_push_claim_outbox'");
const send=dispatcher.indexOf('webPush.sendNotification');
assert.ok(purge>=0&&disabledGate>purge&&claim>disabledGate&&send>disabledGate,'La purga autenticada precede al gate; el despacho continúa detrás del gate de activación');
assert.ok(dispatcher.includes('p_limit:500'));
assert.match(dispatcher,/backlog:'retained_until_expiry'/,'Flag apagado conserva explícitamente la cola no vencida.');
assert.match(purgeMigration,/ADMIN_PUSH_ENABLED=false retiene eventos no vencidos[\s\S]*?se descartan aquí/,'La política de descarte por TTL está definida por la purga.');
console.log('PASS admin_push_subscription_purge_regression: expiración validada, confirmación backend/autorización admin, retención TTL y envío bloqueado mientras Push siga desactivado.');
