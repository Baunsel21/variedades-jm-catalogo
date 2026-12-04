import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isWompiExpiryReconciliationCandidate } from "../sandbox/functions/wompi-expiry-reconciler/reconciliation-candidates.mjs";

const source = readFileSync(new URL("../sandbox/functions/wompi-expiry-reconciler/index.ts", import.meta.url), "utf8");
const deployWorkflow = readFileSync(new URL("../.github/workflows/deploy-wompi-expiry-reconciler-sandbox.yml", import.meta.url), "utf8");
const reference = `SBX-${"B".repeat(32)}`;
const attemptReference = `SW-${"A".repeat(32)}`;
const valid = {
  attempt_reference: attemptReference,
  wompi_reference: attemptReference,
  order_reference: reference,
  status: "PENDING",
  transaction_id: "sandbox-tx-123",
  amount_in_cents: 600000,
  currency: "COP",
  environment: "test",
  is_legacy: false,
  manual_disposition: null,
};

assert.equal(isWompiExpiryReconciliationCandidate(valid), true, "a verified Sandbox PENDING transaction remains eligible");
assert.equal(isWompiExpiryReconciliationCandidate({ ...valid, status: "INITIATED" }), true, "an INITIATED attempt with a known transaction ID remains eligible");
assert.equal(isWompiExpiryReconciliationCandidate({ ...valid, order_reference: "JMRES-ORDER_2026" }), true,
  "valid alphanumeric commercial references accepted by the previous reconciler remain eligible");
assert.equal(isWompiExpiryReconciliationCandidate({ ...valid, transaction_id: null }), false, "no-transaction attempts must be filtered before processing");
assert.equal(isWompiExpiryReconciliationCandidate({ ...valid, transaction_id: "" }), false, "empty transaction IDs must not be queried");
for (const status of ["APPROVED", "APPROVED_LATE", "DECLINED", "VOIDED", "ERROR", "EXPIRED_BEFORE_SUBMISSION"]) {
  assert.equal(isWompiExpiryReconciliationCandidate({ ...valid, status }), false, `${status} is terminal and must not be polled again`);
}
assert.equal(isWompiExpiryReconciliationCandidate({ ...valid, status: "APPROVED_LATE", reconciliation_required: true }), false,
  "late-approved terminal attempts retain their separate reconciliation path without polling Wompi again");
assert.equal(isWompiExpiryReconciliationCandidate({ ...valid, environment: "prod" }), false, "Production attempts must never reach the Sandbox Wompi endpoint");
assert.equal(isWompiExpiryReconciliationCandidate({ ...valid, currency: "USD" }), false, "non-COP attempts must be rejected");
assert.equal(isWompiExpiryReconciliationCandidate({ ...valid, manual_disposition: "NO_TRANSACTION_VERIFIED" }), false, "manually disposed attempts must not be polled");
assert.equal(isWompiExpiryReconciliationCandidate({ ...valid, is_legacy: true }), false, "legacy references are not current-attempt candidates");
assert.equal(isWompiExpiryReconciliationCandidate({ ...valid, attempt_reference: "bad" }), false, "attempt references must retain the SW format");

assert.match(source, /WOMPI_PRIVATE_KEY_TEST/);
assert.match(source, /https:\/\/sandbox\.wompi\.co\/v1\/transactions/);
assert.match(source, /req\.headers\.get\("x-wompi-scheduler-secret"\)/);
assert.match(source, /verify_wompi_scheduler_secret/);
assert.match(source, /authResult\.body !== true/);
assert.match(source, /providerPayload\?\.data\?\.id !== tx/);
assert.match(source, /attemptsUrl\.searchParams\.set\("select",\s*"[^"]*wompi_reference/);
assert.match(source, /const expectedWompiReference = String\(attempt\.wompi_reference \?\? ""\)\.trim\(\)/);
assert.match(source, /String\(provider\.reference \?\? ""\) !== expectedWompiReference/);
assert.match(source, /String\(provider\.currency \?\? ""\)\.toUpperCase\(\) !== "COP"/);
assert.match(source, /Number\(provider\.amount_in_cents\) !== Number\(attempt\.amount_in_cents\)/);
assert.match(source, /attemptsUrl\.searchParams\.set\("status",\s*"in\.\(INITIATED,PENDING\)"\)/);
assert.match(source, /attemptsUrl\.searchParams\.set\("transaction_id",\s*"not\.is\.null"\)/);
assert.match(source, /attemptsUrl\.searchParams\.set\("environment",\s*"eq\.test"\)/);
assert.match(source, /attemptsUrl\.searchParams\.set\("currency",\s*"eq\.COP"\)/);
assert.match(source, /attemptsUrl\.searchParams\.set\("manual_disposition",\s*"is\.null"\)/);
assert.match(source, /attemptRows\.filter\(isWompiExpiryReconciliationCandidate\)/);
assert.match(source, /console\.log\(JSON\.stringify\(/, "the reconciler must preserve its per-run diagnostic summary");
assert.doesNotMatch(source, /attemptsUrl\.searchParams\.set\("order_reference"/,
  "the reconciler must not issue an N+1 attempts-table read for each expired lock");
assert.doesNotMatch(source, /https:\/\/production\.wompi\.co/);
assert.ok(source.indexOf("provider.reference") < source.indexOf("resolve_storefront_wompi_expired_checkout"),
  "provider reference must be validated before the database resolver is called");
assert.ok(source.indexOf("provider.amount_in_cents") < source.indexOf("resolve_storefront_wompi_expired_checkout"),
  "provider amount must be validated before the database resolver is called");
assert.ok(source.indexOf("provider.currency") < source.indexOf("resolve_storefront_wompi_expired_checkout"),
  "provider currency must be validated before the database resolver is called");
assert.ok(deployWorkflow.includes("if: github.ref == 'refs/heads/main'"), "deployment remains restricted to main after review");
assert.ok(deployWorkflow.includes("SUPABASE_PROJECT_REF: xfrxvpzmderenmudegqt"), "deployment remains bound to the Sandbox project");
assert.ok(deployWorkflow.includes("cmp --silent \"sandbox/functions/$FUNCTION_SLUG/reconciliation-candidates.mjs\""),
  "deployment verification must compare the imported candidate helper byte-for-byte");
console.log("PASS Sandbox Wompi reconciler: no-ID and terminal attempts excluded; PENDING with a verified transaction ID retained; Sandbox identity and provider binding guarded.");
