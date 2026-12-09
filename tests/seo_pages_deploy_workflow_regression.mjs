import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/seo-pages.yml', import.meta.url), 'utf8');
const lines = workflow.split(/\r?\n/);

function topLevelBlock(name) {
  const start = lines.findIndex(line => line === `${name}:`);
  assert.notEqual(start, -1, `workflow must contain top-level ${name}:`);
  const block = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (lines[index].trim() && !/^\s/.test(lines[index])) break;
    block.push(lines[index]);
  }
  return block.join('\n');
}

function jobBlock(name) {
  const start = lines.findIndex(line => line === `  ${name}:`);
  assert.notEqual(start, -1, `workflow must contain job ${name}:`);
  const block = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^  [A-Za-z0-9_-]+:\s*$/.test(lines[index]) || /^\S/.test(lines[index])) break;
    block.push(lines[index]);
  }
  return block.join('\n');
}

const onBlock = topLevelBlock('on');
const triggers = [...onBlock.matchAll(/^  ([A-Za-z0-9_-]+):/gm)].map(match => match[1]);
assert.deepEqual(triggers, ['pull_request', 'push', 'schedule', 'workflow_dispatch'],
  'Keep the existing SEO PR, push, schedule, and manual workflow triggers.');

const pushBlock = onBlock.match(/^  push:\n([\s\S]*?)(?=^  [A-Za-z0-9_-]+:|$(?![\s\S]))/m)?.[1] ?? '';
assert.match(pushBlock, /- 'sw\.js'/,
  'Pushing a Service Worker update to main must trigger the validation/build workflow.');
assert.match(pushBlock, /- 'tests\/pwa_shell_cache_regression\.mjs'/,
  'Changes to the PWA regression must trigger the workflow on main pushes.');

const build = jobBlock('build');
assert.match(build, /if: github\.event_name == 'pull_request' \|\| github\.event_name == 'workflow_dispatch' \|\| vars\.SIREVYA_PAGES_ACTIONS_ENABLED == 'true'/,
  'Keep the existing SEO build condition for current events.');
assert.match(build, /node tests\/seo_pages_deploy_workflow_regression\.mjs/,
  'Run this deployment guard in the SEO build, including pull-request checks.');
assert.match(build, /node scripts\/generate_product_seo\.mjs/,
  'Preserve generation of the SEO pages.');
assert.match(build, /node tests\/seo_prerender_regression\.mjs/,
  'Preserve the generated-page regression.');
assert.equal((workflow.match(/'tests\/seo_pages_deploy_workflow_regression\.mjs'/g) ?? []).length, 2,
  'Changes to this regression must trigger the existing SEO workflow on pull_request and push path filters.');

const deploy = jobBlock('deploy');
const deployCondition = deploy.match(/^\s*if:\s*(.+)$/m)?.[1];
assert.equal(deployCondition,
  "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && vars.SIREVYA_PAGES_ACTIONS_ENABLED == 'true'",
  'Pages deployment requires manual dispatch from main and the existing explicit enable variable; push and schedule cannot deploy.');
assert.match(deploy, /needs: build/, 'Deployment must remain dependent on the SEO build.');
assert.match(deploy, /uses: actions\/deploy-pages@v4/, 'Keep the existing Pages deployment action behind the stricter gate.');

console.log('seo_pages_deploy_workflow_regression: PASS (dispatch-only from main; SEO build preserved)');
