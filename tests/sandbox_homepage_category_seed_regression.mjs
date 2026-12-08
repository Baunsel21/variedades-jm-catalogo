import assert from 'node:assert/strict';
import fs from 'node:fs';

const seed = fs.readFileSync(new URL('../supabase-sandbox/xfrxvpzmderenmudegqt/seeds/20261208_homepage_demo_categories.sql', import.meta.url), 'utf8');
const manifest = fs.readFileSync(new URL('../tests/fixtures/sandbox_migration_history.manifest', import.meta.url), 'utf8');
const executableSql = seed.split(/\r?\n/).filter(line => !line.trimStart().startsWith('--')).join('\n');
const productionMigrations = fs.readdirSync(new URL('../supabase/migrations/', import.meta.url));

const expectedOrder = [['CORSET', 100], ['CINTURILLA', 200], ['CADENA DE CUERPO', 300], ['CAMISONES', 400]];
for (const [category, order] of expectedOrder) {
  assert.ok(seed.includes("('" + category + "', " + order + ')'), 'Sandbox seed must preserve the established order for ' + category);
}
assert.match(executableSql, /insert\s+into\s+public\.categories\s*\(name,\s*sort_order\)/i);
assert.match(executableSql, /where\s+not\s+exists\s*\([\s\S]*lower\(btrim\(existing\.name\)\)/i,
  'the category seed must be case-insensitive and safe to run more than once');
assert.match(executableSql, /begin;[\s\S]*commit;/i, 'metadata insertion must be transactional');
assert.match(executableSql, /do \$verify\$[\s\S]*raise exception/i, 'the seed must fail when a required category was not added');
assert.doesNotMatch(executableSql, /\b(?:insert\s+into|update|delete\s+from|truncate)\s+public\.(?:products|product_images|orders|web_orders|sales|inventory_reservations|customers)\b/i,
  'the seed must not copy product, image, order, sales or inventory records');
assert.doesNotMatch(executableSql, /\b(?:delete|truncate|update)\s+(?:from\s+)?public\./i,
  'the seed must not rewrite or remove existing category data');
assert.doesNotMatch(executableSql, /hnlbbtnfmbnbkcgegufa|supabase\/migrations/i,
  'the seed must not identify or target Production');
assert.doesNotMatch(manifest, /20261208_homepage_demo_categories/i,
  'a data-only seed is not a schema migration and must not enter migration history');
assert.ok(productionMigrations.every(name => !name.includes('20261208_homepage_demo_categories')),
  'the Sandbox data seed must never be placed in the Production migration folder');

console.log('PASS sandbox_homepage_category_seed_regression: four existing category labels only, idempotent Sandbox metadata seed, no commercial records or Production migration path.');
