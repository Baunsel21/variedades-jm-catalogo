import assert from 'node:assert/strict';
import fs from 'node:fs';

const migrationPath = new URL('../supabase/migrations/20261210180000_public_catalog_readonly_seo_rpc.sql', import.meta.url);
const sql = fs.readFileSync(migrationPath, 'utf8');
const productionCompatibilityMigration = fs.readFileSync(new URL('../supabase/migrations/20261214010000_public_catalog_rpc_cleanup_separation.sql', import.meta.url), 'utf8');

assert.match(sql, /CREATE OR REPLACE FUNCTION public\.get_public_catalog_readonly\(\)/i);
assert.match(sql, /LANGUAGE plpgsql\s+STABLE\s+SECURITY DEFINER/i);
assert.match(sql, /SET search_path TO 'public', 'pg_temp'/i);
assert.match(sql, /RETURNS TABLE\s*\([\s\S]*?id uuid[\s\S]*?quantity integer[\s\S]*?variants jsonb/i);
assert.doesNotMatch(sql, /cleanup_inventory_reservations\s*\(/i);
assert.doesNotMatch(sql, /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP)\b/im);
assert.match(sql, /REVOKE ALL ON FUNCTION public\.get_public_catalog_readonly\(\) FROM PUBLIC/i);
assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.get_public_catalog_readonly\(\) TO anon, authenticated/i);

console.log('public_catalog_readonly_rpc_regression: PASS (catalog read-only; no reservation cleanup or writes)');

assert.ok(productionCompatibilityMigration.includes('CREATE OR REPLACE FUNCTION public.get_public_catalog()'));
assert.ok(productionCompatibilityMigration.includes('FROM public.get_public_catalog_readonly()'));
assert.ok(!productionCompatibilityMigration.includes('cleanup_inventory_reservations'));
assert.ok(productionCompatibilityMigration.includes('CREATE OR REPLACE FUNCTION public.get_public_product_descriptions()'));
assert.ok(productionCompatibilityMigration.includes('public.get_public_catalog_readonly()'));

const exhaustedStockMigration = fs.readFileSync(new URL('../supabase/migrations/20261218010000_public_catalog_respect_admin_zero_stock.sql', import.meta.url), 'utf8');
assert.match(exhaustedStockMigration, /WHEN GREATEST\(0, COALESCE\(p\.quantity, 0\)\) = 0 THEN 0/,
  'A product with zero aggregate quantity in the administrator must have zero public stock even if old variants contain positive stock.');
assert.match(exhaustedStockMigration, /jsonb_set\(v\.value, '\{stock\}', '0'::jsonb, true\)/,
  'When the administrator has exhausted a variant product, the public RPC must zero its variant stocks too.');
assert.doesNotMatch(exhaustedStockMigration, /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/im,
  'The fix is read-only and does not mutate product or reservation rows.');
