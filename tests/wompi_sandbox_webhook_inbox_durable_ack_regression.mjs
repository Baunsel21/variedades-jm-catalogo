import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../supabase/functions/wompi-webhook-sandbox/index.ts', import.meta.url), 'utf8');
const workflow = readFileSync(new URL('../.github/workflows/deploy-wompi-webhook-sandbox.yml', import.meta.url), 'utf8');

const helperStart = source.indexOf('async function updateWompiWebhookInbox(');
const helperEnd = source.indexOf('async function markWompiWebhookInboxProcessed(', helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, 'Sandbox webhook must define its durable inbox updater');
const helper = source.slice(helperStart, helperEnd);

assert.match(helper, /url\.searchParams\.set\("event_key", .eq\.\$\{eventKey\}.\)/,
  'Inbox update must be filtered by the exact event key');
assert.match(helper, /url\.searchParams\.set\("select", "event_key,processing_state"\)/);
assert.match(helper, /Prefer: "return=representation"/);
assert.match(helper, /updatedRows\.length === 1/);
assert.match(helper, /updatedRows\[0\]\?\.event_key === eventKey/);
assert.match(helper, /updatedRows\[0\]\?\.processing_state === patch\.processing_state/);
assert.match(helper, /verifyUrl\.searchParams\.set\("event_key", .eq\.\$\{eventKey\}.\)/);
assert.match(helper, /verifiedRows\[0\]\?\.processing_state === "processed"/);
assert.ok(!helper.includes('return response.ok;'), 'HTTP 2xx alone is not proof of durable acknowledgement');

function balancedBlock(text, openingBraceIndex) {
  let depth = 0;
  for (let i = openingBraceIndex; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(openingBraceIndex, i + 1);
    }
  }
  throw new Error('Unclosed conditional block');
}

const callToken = 'const inboxProcessed = await markWompiWebhookInboxProcessed(';
let cursor = 0;
let callCount = 0;
while ((cursor = source.indexOf(callToken, cursor)) >= 0) {
  callCount += 1;
  const failureStart = source.indexOf('if (!inboxProcessed)', cursor);
  assert.ok(failureStart >= 0, 'Call ' + callCount + ' must handle an unconfirmed inbox acknowledgement');
  const openingBrace = source.indexOf('{', failureStart);
  const block = balancedBlock(source, openingBrace);
  assert.ok(block.includes('return json('), 'Call ' + callCount + ' must return a retryable HTTP response');
  assert.ok(block.includes('502'), 'Call ' + callCount + ' must return HTTP 502 on unconfirmed durable close');
  cursor += callToken.length;
}
assert.equal(callCount, 7, 'All seven terminal/idempotent webhook paths must close the durable inbox safely');

const regressionStep = workflow.indexOf('node tests/wompi_sandbox_webhook_inbox_durable_ack_regression.mjs');
const cliStep = workflow.indexOf('Install pinned Supabase CLI');
const deployStep = workflow.indexOf('Deploy only the Sandbox webhook');
assert.ok(regressionStep >= 0 && cliStep > regressionStep && deployStep > cliStep,
  'The durable inbox regression must pass before any Sandbox webhook deployment');

console.log('wompi_sandbox_webhook_inbox_durable_ack_regression: PASS');
