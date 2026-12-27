import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const prod=readFileSync(new URL('../supabase/migrations/20261227035000_public_multifoto_stable_order_harden_path.sql',import.meta.url),'utf8');
const sandbox=readFileSync(new URL('../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261227035001_public_multifoto_stable_order_harden_path.sql',import.meta.url),'utf8');
const pending=readFileSync(new URL('./fixtures/sandbox_pending_migrations.manifest',import.meta.url),'utf8');
for(const [name,sql] of [['Production',prod],['Sandbox',sandbox]]){
 assert.match(sql,/ORDER BY pi\.sort_order,pi\.created_at,pi\.id/i,name+': falta desempate estable de galería');
 assert.match(sql,/SET search_path TO 'pg_catalog','public','pg_temp'/i,name+': falta hardening de SECURITY DEFINER');
 assert.match(sql,/pg_get_function_result\('public\.get_public_catalog_multifotos\(\)'::regprocedure\)/,name+': la firma existente debe detectarse explícitamente');
 assert.match(sql,/Firma de get_public_catalog_multifotos no reconocida/,name+': firmas desconocidas deben fallar cerradas');
}
assert.ok(prod.includes('RETURNS TABLE(id uuid, code text, name text, category text, quantity integer, sale_price numeric, image_url text, image_paths text[])'));
assert.ok(sandbox.includes('RETURNS TABLE(id uuid,image_paths text[])'));
assert.ok(pending.includes('20261227035001_public_multifoto_stable_order_harden_path.sql'));
console.log('PASS public_multifoto_stable_order_contract_regression');
