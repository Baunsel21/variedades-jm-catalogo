import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync(new URL('../supabase/migrations/20261211120500_admin_catalog_backup_restore_v1.sql', import.meta.url), 'utf8');
const restore = fs.readFileSync(new URL('../scripts/admin_catalog_backup_restore.mjs', import.meta.url), 'utf8');
const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

// The export must be scoped to the authenticated administrator's own product rows.
assert.match(migration, /FROM public\.categories c\s+WHERE EXISTS \([\s\S]*?p\.user_id = v_user_id[\s\S]*?p\.category[\s\S]*?c\.name/i);
assert.match(migration, /FROM public\.storefront_product_combos c\s+WHERE c\.rule_type = 'product_pair'[\s\S]*?p\.id = c\.product_a_id AND p\.user_id = v_user_id[\s\S]*?p\.id = c\.product_b_id AND p\.user_id = v_user_id/i);

// Clearing products may cascade only their product-pair rules. It must never truncate
// the shared combo table or delete category-pair rules.
assert.doesNotMatch(migration, /DELETE\s+FROM\s+public\.storefront_product_combos\s*;/i);
assert.match(migration, /Shared category-pair rules remain untouched/i);
assert.match(migration, /ON DELETE CASCADE/i);

// Restoring a catalog must work while shared category-pair rules still exist;
// only an ID collision in the archived product-specific rules is a blocker.
assert.match(migration, /ADMIN_CATALOG_RESTORE_COMBO_ID_CONFLICT/);
assert.doesNotMatch(migration, /OR EXISTS \(SELECT 1 FROM public\.storefront_product_combos\)/i);
assert.doesNotMatch(restore, /from\('storefront_product_combos'\)\.select\('id', \{ count: 'exact', head: true \}\)/);

// Products with no photos are legitimate. All photos that are referenced must
// still be collected, embedded, and validated before restore.
assert.match(restore, /Every referenced photo is independently checked/i);
assert.match(restore, /const missing = expectedKeys\.filter\(key => !archiveKeys\.has\(key\)\)/);
assert.match(restore, /createCatalogBackupZip/);
assert.match(restore, /readCatalogBackupZip/);

// Preserve the existing admin controls/module wiring; do not add a duplicate panel.
assert.equal((admin.match(/id="catalogBackupRestorePanel"/g) || []).length, 1);
assert.match(admin, /scripts\/admin_catalog_backup_restore\.mjs/);
assert.match(admin, /catalogArchiveDownloadBtn/);
assert.match(admin, /catalogArchiveRestoreBtn/);
assert.match(admin, /catalogArchiveClearBtn/);
assert.match(restore, /VACIAR CATALOGO/);
assert.match(restore, /lastVerifiedBackup/);

console.log('admin_catalog_backup_scope_regression: PASS');
