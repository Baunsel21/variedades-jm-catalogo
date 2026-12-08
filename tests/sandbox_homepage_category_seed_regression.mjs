import assert from 'node:assert/strict';
import fs from 'node:fs';

const seed = fs.readFileSync(new URL('../supabase-sandbox/xfrxvpzmderenmudegqt/seeds/20261208_homepage_demo_categories.sql', import.meta.url), 'utf8');
const manifest = fs.readFileSync(new URL('../tests/fixtures/sandbox_migration_history.manifest', import.meta.url), 'utf8');
const executableSql = seed.replace(/^\\s*--.*$/gm, '');
const productionMigrations = fs.readdirSync(new URL('../supabase/migrations/', import.meta.url));

for (const category of ['CORSET', 'CAMISONES', 'CADENA DE CUERPO', 'CINTURILLA']) {
  assert.ok(seed.includes(`('${category}'`), `Sandbox seed must include ${category}`);
}
assert.match(seed, /insert\s+into\s+public\.categories\s*\(name,\s*sort_order\)/i);
assert.match(seed, /where\s+not\s+exists\s*\([\s\S]*lower\(btrim\(existing\.name\)\)/i,
  'the category seed must be case-insensitive and safe to run more than once');
assert.match(seed, /begin;[\s\S]*commit;/i, 'metadata insertion must be transactional');
assert.match(seed, /do \$verify\$[\s\S]*raise exception/i, 'the seed must fail when a required category was not added');
assert.doesNotMatch(seed, /\b(?:products|product_images|orders|web_orders|sales|inventory_reservations|customers)\b/i,
  'the seed must not copy product, image, order, sales or inventory records');
assert.doesNotMatch(seed, /\b(?:delete|truncate|update)\s+(?:from\s+)?public\./i,
  'the seed must not rewrite or remove existing category data');
assert.doesNotMatch(seed, /hnlbbtnfmbnbkcgegufa|supabase\/migrations/i,
  'the seed must not identify or target Production');
assert.doesNotMatch(manifest, /20261208_homepage_demo_categories/i,
  'a data-only seed is not a schema migration and must not enter migration history');
assert.ok(productionMigrations.every(name => !name.includes('20261208_homepage_demo_categories')),
  'the Sandbox data seed must never be placed in the Production migration folder');

console.log('PASS sandbox_homepage_category_seed_regression: four existing category labels only, idempotent Sandbox metadata seed, no commercial records or Production migration path.');
