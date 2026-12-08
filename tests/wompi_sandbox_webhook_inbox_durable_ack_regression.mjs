import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../supabase/functions/wompi-webhook-sandbox/index.ts', import.meta.url), 'utf8');
const deployWorkflow = readFileSync(new URL('../.github/workflows/deploy-wompi-webhook-sandbox.yml', import.meta.url), 'utf8');

const helperStart = source.indexOf('async function updateWompiWebhookInbox(');
assert.notEqual(helperStart, -1, 'Sandbox webhook must define its durable inbox updater');
const serveStart = source.indexOf('\nDeno.serve', helperStart);
assert.ok(serveStart > helperStart, 'Inbox helper must remain separate from the request handler');
const helper = source.slice(helperStart, serveStart);

assert.match(helper, /searchParams\.set\("event_key", `eq\.\$\{eventKey\}`\)/,
  'Inbox updates must be scoped to the exact event key');
assert.match(helper, /searchParams\.set\("select", "event_key,processing_state"\)/,
  'Inbox update must request the row fields needed for a durable acknowledgement');
assert.match(helper, /Prefer: "return=representation"/,
  'Inbox update must inspect the actual updated rows instead of trusting an empty 204');
assert.match(helper, /updatedRows\.length === 1/,
  'Exactly one matching inbox row must be updated');
assert.match(helper, /updatedRows\[0\]\?\.event_key === eventKey/,
  'The returned row must belong to the same Wompi event');
assert.match(helper, /updatedRows\[0\]\?\.processing_state === patch\.processing_state/,
  'The returned row must reflect the requested processing state');
assert.match(helper, /patch\.processing_state !== "processed" && Array\.isArray\(updatedRows\) && updatedRows\.length === 0/,
  'A duplicate nonterminal delivery must use the explicit idempotent fallback');
assert.match(helper, /verifyUrl\.searchParams\.set\("event_key", `eq\.\$\{eventKey\}`\)/,
  'The fallback must re-read the exact inbox row');
assert.match(helper, /verifiedRows\[0\]\?\.processing_state === "processed"/,
  'The fallback may succeed only when the durable row is already processed');
assert.doesNotMatch(helper, /return response\.ok;/,
  'HTTP success alone must not be treated as proof of a durable inbox update');

const inboxCloseBlocks = [...source.matchAll(
  /const inboxProcessed = await updateWompiWebhookInbox\([\s\S]*?\);\s*if \(!inboxProcessed\) \{([\s\S]*?)\n\s*\}/g
)];
assert.equal(inboxCloseBlocks.length, 3,
  'Late-attempt, duplicate-approved and normal completion paths must all check inbox closure');
const deploymentCheckIndex = deployWorkflow.indexOf('node tests/wompi_sandbox_webhook_inbox_durable_ack_regression.mjs');
const cliSetupIndex = deployWorkflow.indexOf('Install pinned Supabase CLI');
const deploymentIndex = deployWorkflow.indexOf('Deploy only the Sandbox webhook');
assert.ok(deploymentCheckIndex >= 0 && cliSetupIndex > deploymentCheckIndex && deploymentIndex > cliSetupIndex,
  'Manual Sandbox webhook deployment must run the durable inbox regression before any Supabase deployment');
for (const [index, match] of inboxCloseBlocks.entries()) {
  assert.match(match[1], /return json\([\s\S]*?, 502\)/,
    `Inbox closure failure at path ${index + 1} must request an idempotent Wompi retry`);
}

console.log('PASS Sandbox Wompi webhook durable inbox acknowledgement: exact-row update verification, duplicate idempotency and retry-on-unconfirmed-close paths.');
