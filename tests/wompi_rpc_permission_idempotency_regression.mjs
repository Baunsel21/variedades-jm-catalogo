import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const migration = readFileSync(new URL('../supabase/migrations/20261117185200_wompi_rpc_service_role_permissions.sql', import.meta.url), 'utf8');
const link = readFileSync(new URL('../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261117205849_sandbox_wompi_atomic_transaction_link.sql', import.meta.url), 'utf8');
const recovery = readFileSync(new URL('../supabase/migrations/20261117171300_wompi_one_time_approved_recovery.sql', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../supabase/functions/admin-wompi-approved-recovery/index.ts', import.meta.url), 'utf8');
for (const fn of ['link_storefront_wompi_transaction(text, text)', 'recover_storefront_wompi_approved_payment_once(text, text, text, uuid, bigint)']) {
  assert.match(migration, new RegExp(`revoke execute on function public\\.${fn.replace(/[() ,]/g, m => '\\'+m)} from public, anon, authenticated`, 'i'));
  assert.match(migration, new RegExp(`grant execute on function public\\.${fn.replace(/[() ,]/g, m => '\\'+m)} to service_role`, 'i'));
}
assert.match(migration, /WOMPI_TRANSACTION_LINK_SERVICE_ROLE_REQUIRED/);
assert.match(link, /pg_advisory_xact_lock/);
assert.match(link, /WOMPI_TRANSACTION_LINK_CONFLICT/);
assert.match(recovery, /WOMPI_RECOVERY_SERVICE_ROLE_REQUIRED/);
assert.match(recovery, /already_processed/);
assert.match(admin, /recover_storefront_wompi_orphan_approved_payment_once_v2/);
assert.match(admin, /data\?\.customer_data/);
assert.match(admin, /data\?\.shipping_address/);
assert.match(admin, /normalizeColombianPhone/);
assert.match(admin, /customer_phone_hash=in\.\(/);
assert.match(admin, /WOMPI_RECOVERY_CHECKOUT_PHONE_HASH_MISMATCH/);
assert.match(admin, /serviceHeaders\(key\)/);
assert.match(admin, /WOMPI_RECOVERY_CUSTOMER_SHIPPING_DATA_UNAVAILABLE/);
assert.match(admin, /order:\$\{orderId\}:created/);
assert.match(admin, /notification\?\.event_type === \"order.created\"/);
assert.match(admin, /const userToken = authorization\.match/);
assert.match(admin, /const key = serviceKey\(\)/);
assert.match(admin, /is_store_admin/);

const orphanRecovery = readFileSync(new URL('../supabase/migrations/20261213233000_wompi_second_orphan_approved_recovery.sql', import.meta.url), 'utf8');
assert.match(orphanRecovery, /recover_storefront_wompi_orphan_approved_payment_once_v2/);
assert.match(orphanRecovery, /auth\.role\(\)[\s\S]*?<>\s*'service_role'/);
assert.match(orphanRecovery, /p_admin_user_id/);
assert.match(orphanRecovery, /status='APPROVED'[\s\S]*?verified_at is not null/);
assert.match(orphanRecovery, /status='completed'[\s\S]*?transaction_id='1538717-1794948766-44060'/);
assert.match(orphanRecovery, /upper\(coalesce\(v_reservation\.status,\s*''\)\) <> 'CONVERTED'/);
assert.match(orphanRecovery, /v_attempt\.customer_phone_hash <> encode\(extensions\.digest\(v_phone, 'sha256'\), 'hex'\)/);
assert.match(orphanRecovery, /sale_price=2000/);
assert.match(orphanRecovery, /inventory_processed',false/);
assert.match(orphanRecovery, /reservation_converted',true/);
assert.doesNotMatch(orphanRecovery, /UPDATE public\.products/i);
assert.doesNotMatch(orphanRecovery, /UPDATE public\.inventory_reservations/i);
assert.match(orphanRecovery, /insert into public\.orders/i);
assert.match(orphanRecovery, /insert into public\.storefront_wompi_orphan_recovery_audit/i);

console.log('PASS: permission revocation, service_role grants, internal guard, conflict/idempotency guards, and server-only caller contract');
