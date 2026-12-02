import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const projectRef = "xfrxvpzmderenmudegqt";
const workdir = join(root, "supabase-sandbox", projectRef);
const configPath = join(workdir, "supabase", "config.toml");
const config = readFileSync(configPath, "utf8");
assert.match(config, new RegExp(`^project_id\\s*=\\s*"${projectRef}"\\s*$`, "m"));
assert.ok(!config.includes("hnlbbtnfmbnbkcgegufa"), "Sandbox config must not name Production");

const manifestPath = join(root, "tests", "fixtures", "sandbox_migration_history.manifest");
const migrations = readFileSync(manifestPath, "utf8").split(/\r?\n/).filter(Boolean);
assert.equal(migrations.length, 61, "Manifest must include every migration already applied to Sandbox.");
assert.equal(new Set(migrations).size, migrations.length, "Sandbox migration manifest must not contain duplicate versions.");
const migrationDirectory = join(workdir, "supabase", "migrations");
const actualMigrations = readdirSync(migrationDirectory).filter(name => name.endsWith(".sql")).sort();
assert.deepEqual(actualMigrations, [...migrations].sort(), "Sandbox workdir must match the exact remote applied migration history.");

const expectedWompiMigrations = [
  "20261129015108_20261129100000_sandbox_wompi_return_state_read_rpc.sql",
  "20261129015111_20261129100100_sandbox_wompi_checkout_approved_guard.sql",
  "20261129015113_20261129100200_sandbox_wompi_terminal_retry_original_reservation.sql",
  "20261129210613_sandbox_wompi_exceptional_approved_recovery_20261129.sql",
  "20261201011707_20261201010100_sandbox_wompi_resume_same_10m_reservation.sql",
  "20261201024901_sandbox_wompi_approved_guard_projection.sql",
  "20261201055911_20261201055000_sandbox_wompi_enforce_original_600s_reservation.sql",
  "20261202061458_20261202120000_sandbox_wompi_admin_recovery_attestation.sql",
  "20261202061549_20261202120100_sandbox_wompi_ambiguous_expiry_lock_guard.sql",
  "20261202061633_20261202120200_sandbox_wompi_manual_retry_return_state.sql",
  "20261202110931_sandbox_wompi_manual_retry_preserve_original_600s_reservation.sql",
];
for (const name of expectedWompiMigrations) {
  assert.ok(migrations.includes(name), `${name} must be listed in the applied Sandbox migration manifest`);
  assert.ok(existsSync(join(migrationDirectory, name)), `${name} must be in the isolated Sandbox workdir`);
  assert.ok(!existsSync(join(root, "supabase", "migrations", name)), `${name} must not be selectable from the Production migration directory`);
}

for (const name of migrations) {
  assert.ok(/^\d{14}_[A-Za-z0-9_-]+\.sql$/.test(name), `Invalid Sandbox migration filename: ${name}`);
  assert.ok(existsSync(join(migrationDirectory, name)), `${name} must be in Sandbox workdir`);
}

const sandboxOnlyStandardMigrations = [
  "20261117114000_sandbox_wompi_expired_session_retry.sql",
  "20261117162000_sandbox_wompi_atomic_transaction_link.sql",
  "20261118163000_sandbox_wompi_reconciliation_ledger_upsert.sql",
  "20261119212600_sandbox_restore_wompi_reservation_10m.sql",
  "20261128190000_sandbox_wompi_expiry_reconciler_lock_read_grant.sql",
  "20261128193000_sandbox_filter_pending_wompi_orders_by_phone.sql",
  "20261128201500_sandbox_remove_one_time_wompi_recovery_helper.sql",
  "20261128230000_ignore_expired_locks_in_wompi_manual_recovery.sql",
  "20261201025000_sandbox_wompi_approved_guard_projection.sql",
];
for (const name of sandboxOnlyStandardMigrations) {
  assert.ok(!existsSync(join(root, "supabase", "migrations", name)), `${name} must not be in the standard Production migration path`);
}

for (const productionMigration of [
  "20261128192353_ignore_expired_locks_in_wompi_manual_recovery.sql",
  "20261128192534_fix_cod_coupon_original_subtotal_column.sql",
]) {
  assert.ok(existsSync(join(root, "supabase", "migrations", productionMigration)),
    `${productionMigration} must remain in the Production migration path with its applied version`);
}

const deployScript = readFileSync(join(root, "scripts", "supabase-sandbox-migrations.sh"), "utf8");
assert.match(deployScript, /EXPECTED_PROJECT_REF='xfrxvpzmderenmudegqt'/);
assert.match(deployScript, /SUPABASE_PROJECT_REF/);
assert.match(deployScript, /SIREVYA_SANDBOX_MIGRATIONS_CONFIRM/);
assert.match(deployScript, /supabase --workdir "\$WORKDIR" db push --remote="\$EXPECTED_PROJECT_REF"/);
assert.doesNotMatch(deployScript, /--include-all/);

for (const workflowPath of [
  ".github/workflows/sandbox-regressions.yml",
  ".github/workflows/wompi-sandbox-exceptional-recovery-scratch.yml",
]) {
  const workflow = readFileSync(join(root, workflowPath), "utf8");
  assert.match(workflow, /supabase-sandbox\/\*\*/m, `${workflowPath} must trigger on isolated migrations`);
}

console.log("PASS: Sandbox manifest matches all 61 applied migrations; all 11 Wompi Sandbox migrations are isolated from Production and the migration push script is pinned to Sandbox.");
