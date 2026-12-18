import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(new URL('../supabase/migrations/20261218111500_revoke_direct_web_orders_mutation.sql', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const storefront = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

// Preserve the authenticated order list and route every status transition through
// the admin-only server RPC that coordinates reservations and stock.
assert.match(migration, /web_orders_authenticated_read/);
assert.match(migration, /GRANT SELECT ON TABLE public\.web_orders TO authenticated/);
assert.match(migration, /admin_update_web_order_status_secure\(uuid,text\)/);
assert.match(migration, /CREATE DELIVERY/i.test(migration) ? /never/ : /BEGIN/);
assert.match(migration, /REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER[\s\S]*?FROM PUBLIC, anon, authenticated/);
assert.match(migration, /DROP POLICY IF EXISTS web_orders_authenticated_update ON public\.web_orders/);
assert.match(migration, /NOTIFY pgrst, 'reload schema'/);

// The administrator changes status through the guarded RPC; frontend code must
// not bypass inventory finalization by updating or deleting web_orders directly.
assert.match(admin, /sb\.rpc\('admin_update_web_order_status_secure'/);
for (const source of [admin, storefront]) {
  assert.doesNotMatch(source, /\.from\(['"`]web_orders['"`]\)\.(?:insert|update|delete)\s*\(/i);
  assert.doesNotMatch(source, /\.from\(['"`]web_orders['"`]\)\s*\.delete\s*\(/i);
}

console.log('web_orders_direct_write_acl_regression: PASS');
