import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  isWompiExpiryReconciliationCandidate,
  isWompiReconciliationCheckDue,
  selectDueWompiReconciliationCandidates,
  WOMPI_RECONCILIATION_POLL_INTERVAL_MS,
} from "../sandbox/functions/wompi-expiry-reconciler/reconciliation-candidates.mjs";

const source = readFileSync(new URL("../sandbox/functions/wompi-expiry-reconciler/index.ts", import.meta.url), "utf8");
const regressionWorkflow = readFileSync(new URL("../.github/workflows/sandbox-commercial-regressions.yml", import.meta.url), "utf8");
const pendingMigration = readFileSync(new URL("../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261204010300_sandbox_wompi_pending_reconciliation_throttle.sql", import.meta.url), "utf8");
const couponMigration = readFileSync(new URL("../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261204000400_sandbox_restore_public_coupon_settings_rpc.sql", import.meta.url), "utf8");
const retryGuard = readFileSync(new URL("../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261116180542_sandbox_terminal_cancel_retry_fix_20261116.sql", import.meta.url), "utf8");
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
  attempt_number: 1,
  created_at: "2026-12-04T00:00:00.000Z",
  last_reconciliation_check_at: null,
};

assert.equal(WOMPI_RECONCILIATION_POLL_INTERVAL_MS, 120000, "PENDING polling must be spaced by two minutes");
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

const nowMs = Date.parse("2026-12-04T01:00:00.000Z");
const justChecked = { ...valid, last_reconciliation_check_at: new Date(nowMs).toISOString() };
assert.equal(isWompiReconciliationCheckDue(justChecked, nowMs + 60000), false, "an immediate repeat must be deferred");
assert.equal(isWompiReconciliationCheckDue(justChecked, nowMs + WOMPI_RECONCILIATION_POLL_INTERVAL_MS), true,
  "a new verification becomes due when the complete cooldown elapses");
assert.equal(isWompiReconciliationCheckDue({ ...valid, last_reconciliation_check_at: "not-a-timestamp" }, nowMs), true,
  "an invalid timestamp must not permanently hide a valid transaction");

const poolSize = 32;
const pool = Array.from({ length: poolSize }, (_, index) => {
  const hex = (index + 1).toString(16).toUpperCase().padStart(32, "0");
  return {
    ...valid,
    attempt_reference: `SW-${hex}`,
    wompi_reference: `SW-${hex}`,
    order_reference: `SBX-${hex}`,
    attempt_number: index + 1,
    created_at: new Date(nowMs - (poolSize - index) * 1000).toISOString(),
    last_reconciliation_check_at: null,
  };
});
const firstBatch = selectDueWompiReconciliationCandidates(pool, nowMs, 25);
assert.equal(firstBatch.length, 25, "the reconciler must cap a batch at 25 candidates");
const firstBatchRefs = new Set(firstBatch.map((attempt) => attempt.attempt_reference));
const afterFirstBatch = pool.map((attempt) => firstBatchRefs.has(attempt.attempt_reference)
  ? { ...attempt, last_reconciliation_check_at: new Date(nowMs).toISOString() }
  : attempt);
const secondBatch = selectDueWompiReconciliationCandidates(afterFirstBatch, nowMs + 60000, 25);
assert.equal(secondBatch.length, 7, "the remaining candidates must advance instead of being blocked by the first 25");
assert.ok(secondBatch.every((attempt) => !firstBatchRefs.has(attempt.attempt_reference)), "recently checked attempts must not occupy the next due batch");
assert.equal(selectDueWompiReconciliationCandidates(afterFirstBatch, nowMs + 60000, 25).length, 7,
  "repeating the scan within the cooldown must return only not-yet-polled candidates");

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
assert.match(source, /last_reconciliation_check_at\.is\.null/);
assert.match(source, /last_reconciliation_check_at\.asc\.nullsfirst,created_at\.asc,attempt_number\.asc/);
assert.match(source, /selectDueWompiReconciliationCandidates\(attemptRows,\s*scanAtMs,\s*MAX_BATCH\)/);
assert.match(source, /claim_storefront_wompi_reconciliation_poll/);
assert.match(source, /record_storefront_wompi_pending_verification/);
assert.match(source, /p_verification_source:\s*"WOMPI_API"/);
assert.ok(source.indexOf("claim_storefront_wompi_reconciliation_poll") < source.indexOf("https://sandbox.wompi.co"),
  "the atomic cooldown claim must happen before the provider request");
assert.ok(source.indexOf("provider.reference") < source.indexOf("record_storefront_wompi_pending_verification"),
  "the provider reference must be validated before a PENDING verification is recorded");
assert.ok(source.indexOf("provider.amount_in_cents") < source.indexOf("record_storefront_wompi_pending_verification"),
  "the provider amount must be validated before a PENDING verification is recorded");
assert.ok(source.indexOf("provider.currency") < source.indexOf("record_storefront_wompi_pending_verification"),
  "the provider currency must be validated before a PENDING verification is recorded");
assert.doesNotMatch(source, /attemptsUrl\.searchParams\.set\("order_reference"/,
  "the reconciler must not issue an N+1 attempts-table read for each lock");
assert.doesNotMatch(source, /https:\/\/production\.wompi\.co/);
assert.match(retryGuard, /v_attempt\.status IN \('ERROR','DECLINED','VOIDED'\)[\s\S]*?verified_at IS NOT NULL AND v_attempt\.terminal_at IS NOT NULL/,
  "verified_at alone must not unlock a terminal retry");
const pendingPreflightEnd = pendingMigration.indexOf("$sandbox_preflight$;");
const pendingFirstAlter = pendingMigration.search(/^ALTER TABLE/m);
assert.ok(pendingPreflightEnd > 0 && pendingFirstAlter > pendingPreflightEnd,
  "the Wompi compatibility preflight must complete before the first ALTER TABLE");
const pendingPreflight = pendingMigration.slice(0, pendingPreflightEnd);
for (const field of ["attempt_reference", "wompi_reference", "order_reference", "transaction_id", "amount_in_cents", "currency", "environment", "status", "is_legacy", "manual_disposition", "created_at", "attempt_number", "verified_at", "updated_at"]) {
  assert.ok(pendingPreflight.includes(`('${field}'`), `the Wompi preflight must validate ${field}`);
}
assert.ok(pendingPreflight.includes("last_reconciliation_check_at existe con tipo incompatible"));
assert.ok(pendingPreflight.includes("c.contype IN ('p','u')"));
assert.ok(pendingPreflight.includes("amount_in_cents[[:space:]]*>[[:space:]]*0"));
const couponPreflightEnd = couponMigration.indexOf("$sandbox_preflight$;");
const couponFunctionStart = couponMigration.indexOf("CREATE OR REPLACE FUNCTION");
assert.ok(couponPreflightEnd > 0 && couponFunctionStart > couponPreflightEnd,
  "the coupon id compatibility preflight must complete before CREATE FUNCTION");
const couponPreflight = couponMigration.slice(0, couponPreflightEnd);
assert.ok(couponPreflight.includes("store_settings.id debe ser smallint, integer o bigint NOT NULL"));
assert.ok(couponPreflight.includes("c.contype IN ('p','u')"));
assert.match(pendingMigration, /ADD COLUMN IF NOT EXISTS last_reconciliation_check_at/);
assert.match(pendingMigration, /verified_at=v_now/);
assert.match(pendingMigration, /interval '2 minutes'/);
assert.match(pendingMigration, /p_verification_source[\s\S]*WOMPI_API/);
assert.doesNotMatch(pendingMigration, /UPDATE public\.(orders|inventory_reservations|storefront_wompi_checkout_locks)/,
  "recording a verified PENDING response must not mutate orders, reservations or locks");
assert.match(regressionWorkflow, /sandbox\/functions\/wompi-expiry-reconciler\/\*\*/);
assert.match(regressionWorkflow, /tests\/wompi_expiry_reconciler_regression\.mjs/);
assert.match(regressionWorkflow, /tests\/run_wompi_pending_reconciliation_scratch\.sh/);
assert.match(regressionWorkflow, /node tests\/wompi_expiry_reconciler_regression\.mjs/);
assert.match(regressionWorkflow, /bash tests\/run_wompi_pending_reconciliation_scratch\.sh/);
assert.doesNotMatch(regressionWorkflow, /supabase functions deploy|supabase db push|SUPABASE_ACCESS_TOKEN/,
  "the regression workflow must remain scratch-only and must not deploy");
console.log("PASS Sandbox Wompi reconciler: due polling interval, fair batches, transaction/provider identity guards, pending recording and terminal protections.");
