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
function branchesFor(event) {
  const lines = workflow.split(/\r?\n/);
  const start = lines.findIndex(line => line === `  ${event}:`);
  assert.ok(start >= 0, `workflow must define the ${event} event`);
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^  [A-Za-z0-9_-]+:\s*$/.test(lines[index]) || /^permissions:\s*$/.test(lines[index])) {
      end = index;
      break;
    }
  }
  const block = lines.slice(start + 1, end);
  const branchLine = block.findIndex(line => /^    branches:\s*/.test(line));
  assert.ok(branchLine >= 0, `${event} must declare destination branches`);
  const value = block[branchLine].replace(/^    branches:\s*/, '').trim();
  const clean = item => item.trim().replace(/^['"]|['"]$/g, '').replace(/,$/, '').trim();
  if (value.startsWith('[')) {
    let contents = value.slice(1);
    let cursor = branchLine + 1;
    while (!contents.includes(']') && cursor < block.length) contents += ` ${block[cursor++].trim()}`;
    contents = contents.slice(0, contents.indexOf(']'));
    return contents.split(',').map(clean).filter(Boolean);
  }
  const result = [];
  for (let index = branchLine + 1; index < block.length; index += 1) {
    const line = block[index];
    if (!line.trim()) continue;
    const indent = line.match(/^\s*/)[0].length;
    if (indent <= 4) break;
    if (/^\s+-\s+/.test(line)) result.push(clean(line.replace(/^\s+-\s+/, '')));
  }
  return result;
}
assert.deepEqual(branchesFor('pull_request'), [
  'main',
  'assist/sirevya-final-image-quality-20261208',
  'assist/sirevya-final-consolidated-20261208',
  'sandbox/sirevya-preview-20261208',
  'sandbox/sirevya-phase-close-20261208',
  'sandbox/chatgpt-admin-save-confirmation-20261209'
], 'Sandbox regressions must target the intended main and stacked Sirevya branches');
assert.deepEqual(branchesFor('push'), ['main'], 'push-triggered regressions remain limited to main');
assert.match(workflow, /^  workflow_dispatch:\s*$/m, 'the regression workflow supports manual runs');
assert.match(workflow, /^permissions:\n  contents: read\s*$/m, 'workflow permissions stay read-only and minimal');
assert.doesNotMatch(workflow, /^\s*pull_request_target:/m, 'the workflow must not use pull_request_target');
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
