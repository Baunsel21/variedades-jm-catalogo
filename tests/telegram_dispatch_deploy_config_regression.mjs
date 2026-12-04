import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const runbook = readFileSync(new URL('../docs/deployment/telegram-automatic-outbox-runbook.md', import.meta.url), 'utf8');
const functionConfig = new URL('../supabase/config.toml', import.meta.url);
const deployWorkflow = readFileSync(new URL('../.github/workflows/deploy-telegram-dispatch-sandbox.yml', import.meta.url), 'utf8');
const shellBlocks = [...runbook.matchAll(/^[ \t]*```sh[ \t]*\n([\s\S]*?)\n[ \t]*```/gm)].map((match) => match[1]);
const deployCommands = shellBlocks.flatMap((block) => block.split(/\r?\n/).map((line) => line.trim())).filter((line) => line.startsWith('supabase functions deploy '));

assert.equal(existsSync(functionConfig), false, 'If supabase/config.toml is added, update this regression and document the source of verify_jwt=false.');
assert.equal(deployCommands.length, 1, 'The runbook must contain one narrowly-scoped dispatcher deploy command.');
assert.match(
  deployCommands[0],
  /^supabase functions deploy telegram-dispatch --no-verify-jwt --remote="\$SUPABASE_PROJECT_REF" --yes$/,
  'CLI v3 deployment must explicitly disable JWT only for telegram-dispatch and explicitly target the project.'
);
assert.equal(deployCommands[0].includes('TELEGRAM_BOT_TOKEN'), false, 'The deploy command must never embed Telegram secrets.');
assert.ok(runbook.includes('rechazar secreto ausente/incorrecto antes de cualquier RPC'), 'The runbook must require internal-secret validation before any RPC.');

const workflowLines = deployWorkflow.split(/\r?\n/);
const onLine = workflowLines.findIndex((line) => /^on:\s*$/.test(line));
assert.notEqual(onLine, -1, 'The deployment workflow must declare its GitHub Actions triggers.');
const triggerLines = [];
for (let index = onLine + 1; index < workflowLines.length; index += 1) {
  if (/^[A-Za-z0-9_-]+:\s*(?:#.*)?$/.test(workflowLines[index])) break;
  triggerLines.push(workflowLines[index]);
}
const triggerNames = triggerLines
  .map((line) => line.match(/^  ([A-Za-z0-9_-]+):\s*(?:#.*)?$/)?.[1])
  .filter(Boolean);
assert.deepEqual(triggerNames, ['workflow_dispatch'], 'The workflow must allow manual dispatch only; push and other triggers are forbidden.');
assert.doesNotMatch(triggerLines.join('\n'), /^\s*push\s*:/m, 'A push event must never deploy the Telegram dispatcher.');
assert.match(deployWorkflow, /^  deploy:\n    if: github\.ref == 'refs\/heads\/main'$/m, 'The deploy job must run only when manually dispatched from main.');
assert.match(deployWorkflow, /test "\$GITHUB_REF" = "refs\/heads\/main"/, 'The deployment script must independently enforce main.');
assert.doesNotMatch(deployWorkflow, /refs\/heads\/fix\/sandbox-wompi-reference-read-20261202/, 'The former feature-branch deploy path must be removed.');

const projectRefs = workflowLines
  .map((line) => line.trim().match(/^SUPABASE_PROJECT_REF:\s*(\S+)$/)?.[1])
  .filter(Boolean);
assert.deepEqual(projectRefs, ['xfrxvpzmderenmudegqt'], 'The workflow must target only the fixed Sandbox project, never a caller-selected or Production project.');
assert.match(deployWorkflow, /test "\$SUPABASE_PROJECT_REF" = "xfrxvpzmderenmudegqt"/, 'The job must verify the fixed Sandbox project before deployment.');
assert.match(deployWorkflow, /^      FUNCTION_SLUG: telegram-dispatch$/m, 'The deployment target must remain telegram-dispatch.');
assert.match(deployWorkflow, /supabase functions deploy "\$FUNCTION_SLUG"[\s\S]*?--remote="\$SUPABASE_PROJECT_REF"/, 'The CLI deployment must use only the fixed Sandbox project reference.');

assert.match(deployWorkflow, /grep -q 'get_sirevya_telegram_dispatch_secret'/, 'Internal dispatcher authentication validation must remain enabled.');
assert.match(deployWorkflow, /grep -q 'p_dispatch_lock_token'/, 'The internal dispatch lock-token validation must remain enabled.');
assert.match(deployWorkflow, /node tests\/telegram_dispatch_worker_regression\.mjs/, 'The worker security regression must remain part of the deploy gate.');
assert.match(deployWorkflow, /node tests\/telegram_dispatch_synthetic_e2e_regression\.mjs/, 'The synthetic end-to-end security regression must remain part of the deploy gate.');
assert.match(deployWorkflow, /supabase functions download "\$FUNCTION_SLUG"[\s\S]*?--remote="\$SUPABASE_PROJECT_REF"/, 'The workflow must still download the deployed function from the fixed Sandbox project.');
assert.match(deployWorkflow, /diff -u expected-bundle\.txt actual-bundle\.txt/, 'The workflow must compare deployed and selected file manifests.');
assert.match(deployWorkflow, /cmp --silent "\$expected\/\$f" "\$actual\/\$f"/, 'The workflow must compare deployed source files byte-for-byte.');

console.log('telegram_dispatch_deploy_config_regression: PASS');
