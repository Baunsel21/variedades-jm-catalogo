import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync(
  new URL('../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261203210705_sandbox_revoke_internal_table_grants_20261203.sql', import.meta.url),
  'utf8',
);

const protectedTables = [
  'public.orders',
  'public.store_settings',
  'public.storefront_cod_settings',
  'public.storefront_product_combos',
  'public.storefront_shipping_rule_destinations',
  'public.storefront_shipping_rules',
  'public.storefront_shipping_settings',
  'public.storefront_wompi_payment_attempts',
];

assert.match(migration, /REVOKE ALL PRIVILEGES ON TABLE/i);
assert.match(migration, /FROM PUBLIC, anon, authenticated/i);
for (const table of protectedTables) {
  assert.ok(migration.includes(table), `missing least-privilege revoke for ${table}`);
}
assert.doesNotMatch(migration, /\bGRANT\b/i);

console.log('admin_sandbox_internal_table_grants_regression: PASS (internal tables are not directly exposed to anon/authenticated).');
