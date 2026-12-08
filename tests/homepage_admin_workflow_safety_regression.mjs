import assert from 'node:assert/strict';
import fs from 'node:fs';

const workflowPath = new URL('../.github/workflows/homepage-admin-layout-preview-check.yml', import.meta.url);
const workflow = fs.readFileSync(workflowPath, 'utf8');
const adminPath = new URL('../admin.html', import.meta.url);
const editorPath = new URL('../storefront-homepage-admin.js', import.meta.url);
const admin = fs.readFileSync(adminPath, 'utf8');
const editor = fs.readFileSync(editorPath, 'utf8');

// The editor must be reachable from the authenticated admin navigation.
// A standalone module file without its mount, nav entry, or script tag is not an implementation.
assert.match(admin, /data-view="homepage"[^>]*onclick="show\('homepage',this\)"/,
  'admin navigation must expose the Página de inicio view');
assert.match(admin, /<section id="homepage"[^>]*>[\s\S]*?id="storefrontHomepageAdmin"/,
  'admin HTML must provide the editor mount inside its own view');
assert.match(admin, /<script src="\.\/storefront-homepage-admin\.js"><\/script>/,
  'admin HTML must load the homepage editor module');
assert.ok(admin.indexOf('id="storefrontHomepageAdmin"') < admin.indexOf('src="./storefront-homepage-admin.js"'),
  'the editor mount must exist before its script initializes');
assert.match(editor, /function installShowHook\(\)/,
  'the editor must connect to the existing admin view navigation');
assert.match(editor, /if \(id === 'homepage'\)[\s\S]*?loadConfig\(false\)/,
  'opening the homepage view must load the authenticated configuration');
assert.match(editor, /sb\.rpc\('admin_get_homepage_config'\)/,
  'homepage configuration must be loaded from the authenticated read RPC');
assert.match(editor, /sb\.rpc\('admin_save_homepage_config'/,
  'homepage configuration must be saved through the admin RPC');


// This workflow is a read-only regression gate, never a deployment pipeline.
assert.match(workflow, /^permissions:\s*\n\s+contents:\s*read\s*$/m,
  'workflow token must have read-only repository permissions');
assert.doesNotMatch(workflow, /^\s+(?:contents|pull-requests|actions|deployments):\s*write\s*$/m,
  'workflow must not receive repository write permissions');
assert.match(workflow, /^concurrency:\s*$/m, 'workflow must define a concurrency group');
assert.match(workflow, /^  group: sirevya-homepage-layout-\$\{\{.*\}\}$/m,
  'concurrency must be scoped to the PR or branch');
assert.match(workflow, /^  cancel-in-progress: true$/m,
  'new commits should cancel obsolete runs for the same branch or PR');
assert.match(workflow, /^\s+timeout-minutes:\s*30\s*$/m,
  'the test job must have a bounded execution time');
const checkoutStepStart = workflow.indexOf('      - name: Checkout');
const checkoutStepEnd = workflow.indexOf('      - name: Set up Node.js', checkoutStepStart);
assert.ok(checkoutStepStart >= 0 && checkoutStepEnd > checkoutStepStart);
assert.match(workflow.slice(checkoutStepStart, checkoutStepEnd), /persist-credentials:\s*false/,
  'checkout credentials must not be persisted in the local Git configuration');
assert.match(workflow, /node-version:\s*'22'/,
  'the regression workflow must use the supported Node 22 runtime');
assert.match(workflow, /^  pull_request:\s*$/m,
  'the checks must run for proposed pull requests');
assert.match(workflow, /^  push:\s*$/m,
  'the checks must run for the isolated work branch');
assert.doesNotMatch(workflow, /^  pull_request_target:\s*$/m,
  'the workflow must not use the privileged pull_request_target event');
assert.doesNotMatch(workflow, /(?:supabase functions deploy|wrangler deploy|vercel deploy|npm publish|cloudflare\/pages-action|supabase\/setup-cli)/i,
  'the regression workflow must never deploy or publish artifacts');

const pullRequestTrigger = workflow.slice(workflow.indexOf('  pull_request:'), workflow.indexOf('\npermissions:'));
assert.match(pullRequestTrigger, /- 'supabase-sandbox\/\*\*'/,
  'changes to Sandbox-only homepage migrations must trigger the PR regression gate, not only the branch push workflow');

console.log('PASS homepage_admin_workflow_safety_regression: read-only token, bounded/cancelled runs, Node 22, no privileged PR trigger or deployment action.');
