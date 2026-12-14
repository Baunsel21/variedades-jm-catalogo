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

assert.match(productionCompatibilityMigration, /CREATE OR REPLACE FUNCTION public\\.get_public_catalog\\(\\)/i);
assert.match(productionCompatibilityMigration, /FROM public\\.get_public_catalog_readonly\\(\\)/i);
assert.doesNotMatch(productionCompatibilityMigration, /cleanup_inventory_reservations\\s*\\(/i);
assert.match(productionCompatibilityMigration, /CREATE OR REPLACE FUNCTION public\\.get_public_product_descriptions\\(\\)[\\s\\S]*?FROM public\\.get_public_catalog_readonly\\(\\)/i);
assert.doesNotMatch(productionCompatibilityMigration, /get_public_catalog\\(\\)[\\s\\S]*cleanup_inventory_reservations/i);
