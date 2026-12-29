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


function nestedTriggerBlock(name) {
  const start = lines.findIndex(line => line === `  ${name}:`);
  assert.notEqual(start, -1, `workflow must contain on.${name}:`);
  const block = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^  [A-Za-z0-9_-]+:\s*$/.test(lines[index])) break;
    block.push(lines[index]);
  }
  return block.join('\n');
}

const pullRequest = nestedTriggerBlock('pull_request');
const push = nestedTriggerBlock('push');
for (const [name, block] of [['pull_request', pullRequest], ['push', push]]) {
  assert.ok(block.includes("- '404.html'"),
    `${name} path filter must trigger Pages when the published 404 fallback changes.`);
  assert.ok(block.includes("- 'tests/seo_404_route_fallback_regression.mjs'"),
    `${name} path filter must trigger Pages when the 404 fallback contract changes.`);
}
assert.ok(build.includes('node tests/seo_404_route_fallback_regression.mjs'),
  'Run the category/product 404 fallback regression in the SEO build before deployment.');

const deploy = jobBlock('deploy');
const deployCondition = deploy.match(/^\s*if:\s*(.+)$/m)?.[1];
assert.equal(deployCondition,
  "(github.event_name == 'workflow_dispatch' || github.event_name == 'push') && github.ref == 'refs/heads/main' && vars.SIREVYA_PAGES_ACTIONS_ENABLED == 'true'",
  'Pages may deploy on main pushes or manual dispatch only when the existing explicit enable variable is true.');
assert.match(deploy, /needs: build/, 'Deployment must remain dependent on the SEO build.');
assert.match(deploy, /id: pages_source[\s\S]*?gh api[\s\S]*?\.build_type/s,
  'The deployment must detect the configured GitHub Pages publishing source at runtime.');
assert.match(deploy, /\[ "\$source_type" = "workflow" \][\s\S]*?deploy=true/s,
  'When Pages uses Actions, a main push may publish the generated site.');
assert.match(deploy, /\[ "\$source_type" = "legacy" \][\s\S]*?GITHUB_EVENT_NAME.*push[\s\S]*?deploy=false/s,
  'When Pages still uses main/(root), a main push must leave that established publisher in control.');
assert.match(deploy, /if: steps\.pages_source\.outputs\.deploy == 'true'/,
  'The Pages deploy action must run only when the source check explicitly permits it.');
assert.match(deploy, /uses: actions\/deploy-pages@v4/, 'Keep the existing official Pages deployment action.');

console.log('seo_pages_deploy_workflow_regression: PASS (source-aware main push/manual deployment; SEO build preserved)');
