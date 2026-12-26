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

const blockedRunner = readFileSync(join(root, "tests", "run_telegram_outbox_local.sh"), "utf8");
assert.match(blockedRunner, /BLOQUEADO:/, "legacy outbox runner must remain blocked");
assert.match(blockedRunner, /^\s*exit 2\s*$/m, "legacy outbox runner must stop with a failure status");
const scratchRunnerPath = join(root, "tests", "run_telegram_sandbox_migration_postgres17_scratch.sh");
assert.ok(existsSync(scratchRunnerPath), "PostgreSQL 17 scratch runner must exist for the isolated migration regression");
const scratchRunner = readFileSync(scratchRunnerPath, "utf8");
assert.match(scratchRunner, /scratch_pg_reject_inherited_database_environment/);
assert.match(scratchRunner, /scratch_pg_initialize 17/);
assert.match(scratchRunner, /scratch_pg_create_database/);
assert.match(scratchRunner, /scratch_pg_cleanup/);
assert.doesNotMatch(scratchRunner, /supabase\s+--workdir|db\s+push/, "scratch runner must not deploy migrations remotely");
const deployment = readFileSync(join(root, "scripts", "supabase-sandbox-migrations.sh"), "utf8");
assert.match(deployment, /EXPECTED_PROJECT_REF='xfrxvpzmderenmudegqt'/);
assert.match(deployment, /SUPABASE_PROJECT_REF/);
assert.match(deployment, /SIREVYA_SANDBOX_MIGRATIONS_CONFIRM/);
assert.match(deployment, /supabase --workdir "\$WORKDIR" db push --remote="\$EXPECTED_PROJECT_REF"/);

const workflow = readFileSync(join(root, ".github", "workflows", "sandbox-regressions.yml"), "utf8");
assert.match(workflow, /supabase-sandbox\/\*\*/m);
assert.match(workflow, /node tests\/telegram_sandbox_migration_isolation_regression\.mjs/);
const workflowRunCommands = [];
let activeRunCommand = -1;
let activeRunIndent = -1;
for (const line of workflow.split(/\r?\n/)) {
  const runMatch = line.match(/^(\s*)run:\s*(.*)$/);
  if (runMatch) {
    activeRunCommand = workflowRunCommands.push(runMatch[2]) - 1;
    activeRunIndent = runMatch[1].length;
  } else if (activeRunCommand >= 0) {
    const contentMatch = line.match(/^(\s*)\S/);
    if (contentMatch && contentMatch[1].length <= activeRunIndent) {
      activeRunCommand = -1;
      activeRunIndent = -1;
    } else {
      workflowRunCommands[activeRunCommand] += `\n${line}`;
    }
  }
}
assert.ok(
  !workflowRunCommands.some((command) => command.includes("run_telegram_outbox_local.sh")),
  "workflow must not execute the blocked legacy outbox runner",
);
assert.match(workflow, /pull_request:\n    branches: \[main, assist\/sirevya-sandbox-experience-finish-20261209, assist\/sirevya-sandbox-category-drawer-filter-20261209\]/, 'the connected storefront and its stacked category drawer branches are allowed as PR validation targets');
assert.match(workflow, /push:\n    branches: \[main\]/);
const pushPaths = workflow.match(/\r?\n  push:\r?\n([\s\S]*?)(?=\r?\npermissions:|$)/)?.[1] ?? "";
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
