import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const projectRef = "xfrxvpzmderenmudegqt";
const workdir = join(root, "supabase-sandbox", projectRef);
const migration = "20261129222307_sandbox_telegram_enqueue_source_table_fix_20261129.sql";
const config = readFileSync(join(workdir, "supabase", "config.toml"), "utf8");
assert.match(config, new RegExp(`^project_id\\s*=\\s*"${projectRef}"\\s*$`, "m"));
assert.ok(!config.includes("hnlbbtnfmbnbkcgegufa"), "Sandbox config must not name Production");
assert.ok(existsSync(join(workdir, "supabase", "migrations", migration)), "corrective migration must be in Sandbox workdir");
assert.ok(!existsSync(join(root, "supabase", "migrations", migration)), "Sandbox migration must not remain in standard path");

const runner = readFileSync(join(root, "tests", "run_telegram_outbox_local.sh"), "utf8");
assert.ok(runner.includes(`supabase-sandbox/${projectRef}/supabase/migrations/${migration}`), "local runner must apply the isolated migration");
const deployment = readFileSync(join(root, "scripts", "supabase-sandbox-migrations.sh"), "utf8");
assert.match(deployment, /EXPECTED_PROJECT_REF='xfrxvpzmderenmudegqt'/);
assert.match(deployment, /SUPABASE_PROJECT_REF/);
assert.match(deployment, /SIREVYA_SANDBOX_MIGRATIONS_CONFIRM/);
assert.match(deployment, /supabase --workdir "\$WORKDIR" db push --remote="\$EXPECTED_PROJECT_REF"/);

const workflow = readFileSync(join(root, ".github", "workflows", "sandbox-regressions.yml"), "utf8");
assert.match(workflow, /supabase-sandbox\/\*\*/m);
assert.match(workflow, /node tests\/telegram_sandbox_migration_isolation_regression\.mjs/);
assert.match(workflow, /tests\/run_telegram_sandbox_migration_postgres17_scratch\.sh/);
const pullRequestBranches = workflow.match(/pull_request:\n    branches: \[(.*?)\]/)?.[1] ?? '';
assert.deepEqual(pullRequestBranches.split(/,\s*/), ['main', 'assist/sirevya-final-image-quality-20261208'],
  'Sandbox regressions may also target the exact visual integration stack base; deployment branch guards remain unchanged.');
assert.match(workflow, /push:\n    branches: \[main\]/);
const pushPaths = workflow.match(/\n  push:\n([\s\S]*?)\n\npermissions:/)?.[1] ?? "";
for (const path of [
  "supabase-sandbox/**",
  "scripts/supabase-sandbox-migrations.sh",
  "tests/telegram_sandbox_migration_isolation_regression.mjs",
  "tests/telegram_sandbox_migration_isolation_regression.sql",
  "tests/run_telegram_sandbox_migration_postgres17_scratch.sh",
  "tests/run_telegram_outbox_local.sh",
  "tests/fixtures/telegram_outbox_schema.sql",
]) {
  assert.ok(pushPaths.includes(path), `push path filter must include ${path}`);
}

console.log("PASS: Telegram corrective migration is isolated to Sandbox, and its deploy path is guarded by the exact project ref.");
