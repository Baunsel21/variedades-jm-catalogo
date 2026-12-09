import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../supabase/functions/wompi-webhook-sandbox/index.ts', import.meta.url), 'utf8');
const workflow = readFileSync(new URL('../.github/workflows/deploy-wompi-webhook-sandbox.yml', import.meta.url), 'utf8');
const from = (start, end) => {
  const startAt = source.indexOf(start);
  assert.notEqual(startAt, -1, `Missing source anchor: ${start}`);
  const endAt = source.indexOf(end, startAt + start.length);
  assert.notEqual(endAt, -1, `Missing source end anchor: ${end}`);
  return source.slice(startAt, endAt);
};

const inboxUpdate = from('async function updateWompiWebhookInbox(', 'async function markWompiWebhookInboxProcessed(');
assert.match(inboxUpdate, /searchParams\.set\("select",\s*"event_key,processing_state"\)/,
  'inbox PATCH requests the durable identity and state');
assert.match(inboxUpdate, /Prefer:\s*"return=representation"/,
  'inbox PATCH must return affected rows, not only an HTTP success');
assert.match(inboxUpdate, /updatedRows\.length\s*===\s*1/,
  'only exactly one durable row may confirm a state transition');
assert.match(inboxUpdate, /updatedRows\[0\]\?\.event_key\s*===\s*eventKey/,
  'returned durable row must match the captured event key');
assert.match(inboxUpdate, /updatedRows\[0\]\?\.processing_state\s*===\s*patch\.processing_state/,
  'returned durable row must match the requested processing state');
assert.match(inboxUpdate, /updatedRows\.length\s*===\s*0[\s\S]*?verifyResponse[\s\S]*?processing_state[\s\S]*?===\s*"processed"/,
  'a zero-row nonterminal update is accepted only after a durable processed-state read');
assert.match(inboxUpdate, /if\s*\(!response\.ok\)\s*return false/,
  'HTTP success alone is insufficient to confirm an inbox transition');
assert.match(inboxUpdate, /url\.searchParams\.set\("event_key",\s*`eq\.\$\{eventKey\}`\)/,
  'Inbox updates must be filtered by the exact durable event key');
assert.match(inboxUpdate, /verifyUrl\.searchParams\.set\("event_key",\s*`eq\.\$\{eventKey\}`\)/,
  'Zero-row verification must read back the same durable event key');
assert.match(inboxUpdate, /verifiedRows\[0\]\?\.processing_state\s*===\s*"processed"/);
assert.ok(!inboxUpdate.includes('return response.ok;'), 'HTTP 2xx alone is not proof of durable acknowledgement');

const closeHelper = from('async function markWompiWebhookInboxProcessed(', 'Deno.serve(');
assert.match(closeHelper, /if\s*\(!eventKey\)\s*return true/);
assert.match(closeHelper, /processing_state:\s*"processed"/);
assert.match(closeHelper, /return updateWompiWebhookInbox\(/);

const handler = source.slice(source.indexOf('Deno.serve('));
for (const required of [
  'const expectedEnvironment = "test" as const',
  'Deno.env.get("WOMPI_EVENT_SECRET_TEST")',
  'Deno.env.get("WOMPI_PRIVATE_KEY_TEST")',
  'const wompiBaseUrl = "https://sandbox.wompi.co/v1"',
  'if (transition.late_approval === true || String(transition.status ?? "") === "APPROVED_LATE")',
  'if (transition.is_current !== true)',
  'if (storedStatus === "APPROVED" && status !== "APPROVED")',
  'if (["DECLINED", "VOIDED", "ERROR"].includes(storedStatus) && status !== "APPROVED")',
  'El pedido se procesó, pero el inbox no confirmó el cierre durable',
]) {
  assert.ok(handler.includes(required), `Sandbox webhook invariant remains present: ${required}`);
}

const lateBranch = from('if (transition.late_approval === true || String(transition.status ?? "") === "APPROVED_LATE")', 'if (transition.is_current !== true)');
assert.match(lateBranch, /if\s*\(!inboxUpdated\)[\s\S]*?return json\([\s\S]*?,\s*502\)/,
  'APPROVED_LATE must request redelivery when its durable close cannot be confirmed');
assert.match(lateBranch, /processing_state:\s*reconciliationStored\s*\?\s*"processed"\s*:\s*"review"/,
  'late approvals retain the distinct durable reconciliation-review state');

const oldAttemptBranch = from('if (transition.is_current !== true)', 'status = String(transition.status ?? status)');
assert.match(oldAttemptBranch, /markWompiWebhookInboxProcessed[\s\S]*?if\s*\(!inboxProcessed\)[\s\S]*?502[\s\S]*?return json\(\{\s*received:\s*true/,
  'an old-attempt success response requires durable inbox closure');

const finalAckBranch = from('if (eventInboxKey) {\n      const inboxProcessed = await markWompiWebhookInboxProcessed', 'console.log("Evento Wompi procesado."');
assert.match(finalAckBranch, /if\s*\(!inboxProcessed\)[\s\S]*?return json\([\s\S]*?,\s*502\)/,
  'business completion must return a retryable response unless the durable inbox ACK is confirmed');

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
  assert.ok(failureStart >= 0, `Call ${callCount} must handle an unconfirmed inbox acknowledgement`);
  const openingBrace = source.indexOf('{', failureStart);
  const block = balancedBlock(source, openingBrace);
  assert.ok(block.includes('return json('), `Call ${callCount} must return a retryable HTTP response`);
  assert.ok(block.includes('502'), `Call ${callCount} must return HTTP 502 on unconfirmed durable close`);
  cursor += callToken.length;
}
assert.equal(callCount, 7, 'All seven terminal/idempotent webhook paths must close the durable inbox safely');

const regressionStep = workflow.indexOf('node tests/wompi_sandbox_webhook_inbox_durable_ack_regression.mjs');
const cliStep = workflow.indexOf('Install pinned Supabase CLI');
const deployStep = workflow.indexOf('Deploy only the Sandbox webhook');
assert.ok(regressionStep >= 0 && cliStep > regressionStep && deployStep > cliStep,
  'The durable inbox regression must pass before any Sandbox webhook deployment');

console.log('PASS wompi_sandbox_webhook_inbox_durable_ack_regression: exact event key, durable row evidence, zero-row read-back, seven terminal paths, Sandbox-only signature/API, APPROVED_LATE/stale-attempt handling, and deploy gate.');
