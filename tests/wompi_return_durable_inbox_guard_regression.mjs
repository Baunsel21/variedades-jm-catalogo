import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(new URL('../supabase/migrations/20261216040000_wompi_return_durable_inbox_guard.sql', import.meta.url), 'utf8');

assert.match(migration, /CREATE OR REPLACE FUNCTION public\.read_storefront_wompi_return_state/);
assert.match(migration, /r\.customer_phone_hash=lower\(p_customer_phone_hash\)/,
  'the return-state RPC must keep the existing phone-hash authorization');
assert.match(migration, /inbox\.environment='prod'/,
  'Production return recovery must read only Production inbox events');
assert.match(migration, /inbox\.wompi_reference=p_attempt_reference/);
assert.match(migration, /inbox\.attempt_reference=p_attempt_reference/);
assert.match(migration, /inbox\.order_reference=p_reference/);
assert.match(migration, /inbox\.amount_in_cents=v_request\.amount_in_cents/);
assert.match(migration, /inbox\.currency='COP'/);
assert.match(migration, /inbox\.processing_state<>'ignored'/,
  'only explicitly ignored provider events may stop blocking the same reservation');
assert.match(migration, /AND NOT EXISTS \([\s\S]*?storefront_wompi_webhook_inbox[\s\S]*?\);/);
assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.read_storefront_wompi_return_state\(uuid,text,text,text\)\s+TO service_role/);
assert.doesNotMatch(migration, /DROP FUNCTION|DELETE FROM|TRUNCATE|UPDATE public\.orders/i);

console.log('wompi_return_durable_inbox_guard_regression: PASS');
