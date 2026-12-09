import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../supabase/functions/wompi-webhook-sandbox/index.ts', import.meta.url), 'utf8');
const deployWorkflow = readFileSync(new URL('../.github/workflows/deploy-wompi-webhook-sandbox.yml', import.meta.url), 'utf8');

const helperStart = source.indexOf('async function updateWompiWebhookInbox(');
assert.notEqual(helperStart, -1, 'Sandbox webhook must define its durable inbox updater');
const serveStart = source.indexOf('\nDeno.serve', helperStart);
assert.ok(serveStart > helperStart, 'Inbox helper must remain separate from the request handler');
const helper = source.slice(helperStart, serveStart);

assert.match(helper, /searchParams\.set\("event_key", \`eq\.\$\{eventKey\}\`\)/,
  'Inbox updates must be scoped to the exact event key');
assert.match(helper, /Prefer: "return=representation"/,
  'Inbox update must inspect the actual updated rows');
assert.match(helper, /updatedRows\.length === 1/,
  'Exactly one matching inbox row must be updated');
assert.match(helper, /updatedRows\[0\]\?\.event_key === eventKey/,
  'The returned row must belong to the same Wompi event');
assert.match(helper, /updatedRows\[0\]\?\.processing_state === patch\.processing_state/,
  'The returned row must reflect the requested processing state');
assert.match(helper, /verifiedRows\[0\]\?\.processing_state === "processed"/,
  'Duplicate delivery fallback may succeed only when the durable row is already processed');
assert.doesNotMatch(helper, /return response\.ok;/,
  'HTTP success alone must not be treated as proof of a durable inbox update');

const finalAckIndex = source.indexOf('const inboxProcessed = await updateWompiWebhookInbox(');
assert.ok(finalAckIndex >= 0, 'Final successful processing path must close the durable inbox event');
const finalAckEnd = source.indexOf('console.log("Evento Wompi procesado"', finalAckIndex);
assert.ok(finalAckEnd > finalAckIndex, 'Final ACK must precede successful webhook response');
const finalAck = source.slice(finalAckIndex, finalAckEnd);
assert.match(finalAck, /if \(!inboxProcessed\) \{[\s\S]*?return json\([\s\S]*?, 502\)/,
  'Failure to persist the final ACK must return 502 so Wompi retries');

const deploymentCheckIndex = deployWorkflow.indexOf('node tests/wompi_sandbox_webhook_inbox_durable_ack_regression.mjs');
const cliSetupIndex = deployWorkflow.indexOf('Install pinned Supabase CLI');
const deploymentIndex = deployWorkflow.indexOf('Deploy only the Sandbox webhook');
assert.ok(deploymentCheckIndex >= 0 && cliSetupIndex > deploymentCheckIndex && deploymentIndex > cliSetupIndex,
  'Sandbox deploy must run the durable ACK regression before deployment');

console.log('PASS Sandbox Wompi durable inbox ACK: exact-row verification, duplicate-safe confirmation and retry on failed final ACK.');
