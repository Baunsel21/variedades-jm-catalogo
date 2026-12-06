import assert from 'node:assert/strict';
import fs from 'node:fs';

const workflowPath = new URL('../.github/workflows/homepage-admin-layout-preview-check.yml', import.meta.url);
const workflow = fs.readFileSync(workflowPath, 'utf8');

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

console.log('PASS homepage_admin_workflow_safety_regression: read-only token, bounded/cancelled runs, Node 22, no privileged PR trigger or deployment action.');
