import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  attachDiagnosticId,
  buildDiagnosticEvent,
  normalizeDiagnosticAction,
  normalizeDiagnosticRequestId,
  normalizeDiagnosticStage,
} from "../supabase/functions/wompi-create-checkout-sandbox/diagnostics.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const edge = readFileSync(resolve(root, "supabase/functions/wompi-create-checkout-sandbox/index.ts"), "utf8");
const frontend = readFileSync(resolve(root, "sandbox/index.html"), "utf8");

const traceId = "a13ddf7c-94e9-4daf-bc25-3d89cef88ba3";
const requestId = "17ff9607-1761-440c-81f4-6690a226ecf6";

assert.equal(normalizeDiagnosticAction("cancel_request"), "cancel_request");
assert.equal(normalizeDiagnosticAction(undefined), "checkout");
assert.equal(normalizeDiagnosticAction("cancel_request\nBearer private"), "unknown");
assert.equal(normalizeDiagnosticStage("request_start"), "request_start");
assert.equal(normalizeDiagnosticStage("email=person@example.com"), "unknown");
assert.equal(normalizeDiagnosticRequestId(requestId), requestId);
assert.equal(normalizeDiagnosticRequestId("person@example.com"), null);

const checkoutEvent = buildDiagnosticEvent({
  action: "checkout",
  stage: "request_start",
  internalCode: "WOMPI_REQUEST_NOT_REPLAYABLE",
  requestId,
  traceId,
  httpStatus: 409,
});
assert.deepEqual(checkoutEvent, {
  event: "wompi_sandbox_checkout_failure",
  action: "checkout",
  stage: "request_start",
  internal_code: "WOMPI_REQUEST_NOT_REPLAYABLE",
  reason: "WOMPI_REQUEST_NOT_REPLAYABLE",
  request_id: requestId,
  trace_id: traceId,
  http_status: 409,
});

for (const [code, stage] of [
  ["WOMPI_REFERENCE_DUPLICATE", "reference_duplicate_guard"],
  ["WOMPI_REFERENCE_CONFLICT", "existing_order_conflict"],
  ["WOMPI_RESERVATION_EXPIRY_INVALID", "reservation_expiry_validation"],
]) {
  const event = buildDiagnosticEvent({ action: "checkout", stage, internalCode: code, requestId, traceId, httpStatus: 409 });
  assert.equal(event.internal_code, code);
  assert.equal(event.stage, stage);
}

const cancelEvent = buildDiagnosticEvent({
  action: "cancel_request",
  stage: "cancel_request_rpc",
  internalCode: "WOMPI_REQUEST_CANCEL_UNCONFIRMED",
  requestId,
  traceId,
  httpStatus: 409,
});
assert.equal(cancelEvent.internal_code, "WOMPI_REQUEST_CANCEL_UNCONFIRMED");
assert.equal(cancelEvent.action, "cancel_request");
assert.equal(cancelEvent.stage, "cancel_request_rpc");

const untrustedEvent = buildDiagnosticEvent({
  action: "checkout\nname=Jhobi",
  stage: "email=person@example.com",
  internalCode: "WOMPI_TOKEN_private-value",
  requestId: "person@example.com",
  traceId: "Bearer secret-token",
  httpStatus: 409,
});
const serializedUntrustedEvent = JSON.stringify(untrustedEvent);
for (const sensitive of ["Jhobi", "person@example.com", "secret-token", "private-value"]) {
  assert.ok(!serializedUntrustedEvent.includes(sensitive), `diagnostic log must omit ${sensitive}`);
}
assert.equal(untrustedEvent.action, "unknown");
assert.equal(untrustedEvent.stage, "unknown");
assert.equal(untrustedEvent.request_id, null);
assert.equal(untrustedEvent.trace_id, null);
assert.match(untrustedEvent.internal_code, /^WOMPI_HTTP_409_UNKNOWN_UNCLASSIFIED$/);

const responseBody = { code: "WOMPI_REQUEST_NOT_REPLAYABLE", error: "safe existing user message" };
assert.deepEqual(attachDiagnosticId(responseBody, traceId), { ...responseBody, diagnostic_id: traceId });
assert.deepEqual(responseBody, { code: "WOMPI_REQUEST_NOT_REPLAYABLE", error: "safe existing user message" });
assert.deepEqual(attachDiagnosticId("not-json-object", traceId), "not-json-object");
assert.deepEqual(attachDiagnosticId(responseBody, "not-a-trace-id"), responseBody);

// Integration contract: every Edge response in Deno.serve is routed through
// the request-local wrapper, which preserves status/body and only adds an opaque ID.
assert.ok(edge.includes('import { attachDiagnosticId, buildDiagnosticEvent, normalizeDiagnosticAction, normalizeDiagnosticRequestId } from "./diagnostics.mjs";'));
assert.ok(edge.includes("const buildJsonResponse = json;"));
assert.ok(edge.includes("const json = (responseBody: unknown, status = 200): Response => {"));
assert.ok(edge.includes("console.warn(JSON.stringify(diagnosticEvent));"));
assert.ok(edge.includes("attachDiagnosticId(responseBody, diagnosticTraceId)"));
assert.ok(edge.includes('body?.action === "cancel_request"'));
assert.ok(edge.includes('"cancel_storefront_wompi_checkout_request_owned"'));
assert.ok(edge.includes('"publish_storefront_wompi_checkout_request"'));
assert.ok(edge.includes('"reserve_lock"'));
assert.ok(edge.includes('"prepare"'));
assert.ok(edge.includes('"claim"'));
assert.ok(edge.includes('"begin_attempt"'));
assert.ok(edge.includes('code: "WOMPI_REFERENCE_DUPLICATE"'));
assert.ok(edge.includes('diagnosticStage = "reference_duplicate_guard"'));
assert.ok(edge.includes('code: "WOMPI_REFERENCE_CONFLICT"'));
assert.ok(edge.includes('diagnosticStage = "existing_order_conflict"'));
assert.ok(edge.includes('code: "WOMPI_RESERVATION_EXPIRY_INVALID"'));
assert.ok(edge.includes('diagnosticStage = diagnosticAction === "cancel_request"'));
for (const [, stage] of edge.matchAll(/diagnosticStage = "([a-z_]+)"/g)) {
  assert.equal(normalizeDiagnosticStage(stage), stage, `Edge stage ${stage} must be allowlisted`);
}

// Cancellation is dispatched and returned before normal checkout processing.
const cancelActionOffset = edge.indexOf('if (body?.action === "cancel_request")');
const invalidActionOffset = edge.indexOf("if (body?.action != null)", cancelActionOffset);
const checkoutEnvironmentOffset = edge.indexOf("const requestedWompiEnvironment", invalidActionOffset);
assert.ok(cancelActionOffset >= 0 && invalidActionOffset > cancelActionOffset && checkoutEnvironmentOffset > invalidActionOffset);
assert.ok(edge.slice(cancelActionOffset, invalidActionOffset).includes("return json("));

// Existing browser retry/idempotency gates remain present; this test never invokes them.
assert.ok(frontend.includes("preparationAttempt<2"));
assert.ok(frontend.includes("cancelActiveWompiCheckoutRequest('checkout_response_error')"));
assert.ok(frontend.includes("selectWompiCheckoutRequest(paymentReference)"));
assert.ok(frontend.includes("payload.checkout_request_id=activeWompiCheckoutRequestId"));
assert.ok(edge.includes('"start_storefront_wompi_checkout_request"'));
assert.ok(edge.includes('"retry_lock"'));
assert.ok(edge.includes('"reserve_lock"'));

console.log("PASS: Sandbox diagnostic action/stage/code/ID sanitization, safe response correlation, checkout/cancel dispatch separation, and preserved checkout/retry/idempotency contracts.");
console.log("NOTE: Local regression only; no Edge invocation, checkout, cancellation, Supabase request, or Wompi call was made.");
