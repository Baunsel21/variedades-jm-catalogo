import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const projectRef = "xfrxvpzmderenmudegqt";
const workdir = join(root, "supabase-sandbox", projectRef);
const configPath = join(workdir, "supabase", "config.toml");
const config = readFileSync(configPath, "utf8");
assert.match(config, new RegExp(`^project_id\\s*=\\s*"${projectRef}"\\s*$`, "m"));
assert.ok(!config.includes("hnlbbtnfmbnbkcgegufa"), "Sandbox config must not name Production");

const migrations = [
  "20261129210613_sandbox_wompi_exceptional_approved_recovery_20261129.sql",
  "20261129015108_20261129100000_sandbox_wompi_return_state_read_rpc.sql",
  "20261129015111_20261129100100_sandbox_wompi_checkout_approved_guard.sql",
  "20261129015113_20261129100200_sandbox_wompi_terminal_retry_original_reservation.sql",
  "20261201011707_20261201010100_sandbox_wompi_resume_same_10m_reservation.sql",
  "20261201055911_20261201055000_sandbox_wompi_enforce_original_600s_reservation.sql",
  "20261202061458_20261202120000_sandbox_wompi_admin_recovery_attestation.sql",
  "20261202061549_20261202120100_sandbox_wompi_ambiguous_expiry_lock_guard.sql",
  "20261202061633_20261202120200_sandbox_wompi_manual_retry_return_state.sql",
  "20261201024901_sandbox_wompi_approved_guard_projection.sql",
  "20261201055911_20261201055000_sandbox_wompi_enforce_original_600s_reservation.sql",
  "20261202072000_sandbox_wompi_manual_retry_preserve_original_600s_reservation.sql",
];
for (const name of migrations) {
  assert.ok(existsSync(join(workdir, "supabase", "migrations", name)), `${name} must be in Sandbox workdir`);
  assert.ok(!existsSync(join(root, "supabase", "migrations", name)), `${name} must not remain in standard migrations`);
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

console.log("PASS: Wompi Sandbox migrations are isolated under the explicit Sandbox project workdir; standard migrations and Production ref are not selected.");
