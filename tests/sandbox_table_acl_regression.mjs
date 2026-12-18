import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const migrationName = "20261218192836_sandbox_restrict_direct_table_acl.sql";
const migrationPath = resolve(root, "supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations", migrationName);
const migration = readFileSync(migrationPath, "utf8");

assert.match(migration, /BEGIN;/);
assert.match(migration, /REVOKE ALL PRIVILEGES ON TABLE public\.inventory_reservations\s+FROM PUBLIC, anon, authenticated;/i);
assert.match(migration, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.inventory_reservations\s+TO service_role;/i);
assert.match(migration, /REVOKE ALL PRIVILEGES ON TABLE public\.products FROM PUBLIC, anon;/i);
assert.match(migration, /GRANT SELECT ON TABLE public\.products TO anon;/i);
assert.match(migration, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.products TO authenticated;/i);
assert.match(migration, /REVOKE ALL PRIVILEGES ON TABLE public\.web_orders\s+FROM PUBLIC, anon, authenticated;/i);
assert.match(migration, /GRANT SELECT ON TABLE public\.web_orders TO authenticated;/i);
assert.match(migration, /COMMIT;\s*$/);
assert.match(migration, /pg_policies/);
assert.match(migration, /cron\.job/);
assert.doesNotMatch(migration, /ALTER DEFAULT PRIVILEGES|UPDATE\s+public\.|INSERT\s+INTO\s+public\.|DELETE\s+FROM\s+public\./i);
assert.doesNotMatch(migration, /hnlbbtnfmbnbkcgegufa|supabase\/migrations/i);

const productionPath = resolve(root, "supabase/migrations", migrationName);
assert.equal(existsSync(productionPath), false, "Sandbox-only ACL migration must never enter Production migrations");

const appliedPath = resolve(root, "tests/fixtures/sandbox_migration_history.manifest");
const applied = readFileSync(appliedPath, "utf8").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
assert.ok(applied.includes(migrationName), "Sandbox migration must be registered at its applied remote version");
const pendingPath = resolve(root, "tests/fixtures/sandbox_pending_migrations.manifest");
const pending = readFileSync(pendingPath, "utf8").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
assert.equal(pending.includes(migrationName), false, "Applied Sandbox migration must not remain pending");

const workflow = readFileSync(resolve(root, ".github/workflows/sandbox-table-acl-regression.yml"), "utf8");
assert.match(workflow, /supabase-sandbox\/xfrxvpzmderenmudegqt\/supabase\/migrations/);
assert.match(workflow, /run_sandbox_table_acl_scratch\.sh/);
assert.match(workflow, /sandbox_migration_isolation_regression\.mjs/);

console.log("PASS: Sandbox-only table ACL migration is scoped, preflighted, tested, and excluded from Production.");
