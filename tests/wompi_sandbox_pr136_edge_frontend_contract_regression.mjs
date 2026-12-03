import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const frontend = readFileSync(resolve(root, "sandbox/index.html"), "utf8");
const edge = readFileSync(resolve(root, "supabase/functions/wompi-create-checkout-sandbox/index.ts"), "utf8");

function includes(source, fragment, label) {
  assert.ok(source.includes(fragment), `${label}: expected source contract was not found`);
}

// The standalone storefront must be pinned to the Sandbox project and function.
includes(frontend, 'const SUPABASE_URL="https://xfrxvpzmderenmudegqt.supabase.co";', "Sandbox Supabase project");
includes(frontend, 'const WOMPI_SIGNATURE_ENDPOINT=SUPABASE_URL+"/functions/v1/wompi-create-checkout-sandbox";', "Sandbox Edge endpoint");
includes(frontend, "const WOMPI_PUBLIC_ENVIRONMENT=WOMPI_PUBLIC_KEY.startsWith('pub_test_')?'test'", "Wompi test public-key environment");
includes(frontend, "function isWompiSandboxEnvironmentSafe()", "frontend Sandbox fail-closed guard");
includes(frontend, "edgeUrl.pathname==='/functions/v1/wompi-create-checkout-sandbox'", "frontend endpoint path guard");

// Return IDs are persisted before an explicit query or the existing reconciliation request.
includes(frontend, "storeWompiCheckoutRequestRecord({...record,returnTransactionId:transactionId});", "return transaction ID persistence");
includes(frontend, "const returnStateAction=options.readOnly===true?'query_return_state':'reconcile_return_state';", "manual read-only query and existing return reconciliation action");
includes(frontend, "action:returnStateAction", "selected return-state Edge action");
includes(frontend, "transaction_id:String(record.returnTransactionId||'').trim()", "persisted transaction ID sent for verification");
includes(frontend, "typeof data?.safeToRetry!=='boolean'||typeof data?.safeToRenew!=='boolean'", "strict retry/renew response contract");
includes(frontend, "typeof data?.safeToResume!=='boolean'", "strict resume response contract");
includes(frontend, "'CHECKOUT_RESUMABLE'", "same-reservation return state");
includes(frontend, "status==='TERMINAL'&&safeToRetry", "same-reservation retry gate");
includes(frontend, "status==='TERMINAL'&&safeToRenew", "explicit terminal renewal gate");
includes(frontend, "'MANUAL_RETRY_READY'", "server-confirmed manual-retry-ready state");
includes(frontend, "data?.safeToManualRetry!==undefined&&typeof data?.safeToManualRetry!=='boolean'", "manual retry flag type checked when returned; older non-manual responses may omit it");
includes(frontend, "(status==='MANUAL_RETRY_READY')!==safeToManualRetry", "manual retry state/flag binding");
includes(frontend, "status==='MANUAL_RETRY_READY'&&wompiRecoveryState.safeToManualRetry===true", "manual retry enabled only by the server flag");
includes(frontend, "manualRetryReady&&!manualRetryRequestId", "original request ID required for manual resume");
includes(frontend, "requestSelection.requestId!==manualRetryRequestId", "same checkout request retained after manual attestation");
includes(frontend, "window.__SIREVYA_WOMPI_PREPARE_ONLY__===true", "private preview prepare-only gate");
includes(frontend, "data.checkoutRequestId||'')!==String(seed.requestId||'')", "prepared view binds the original request ID");
includes(frontend, "No se abrió Wompi y no se inició PSE.", "prepare-only message excludes provider checkout");
includes(frontend, "window.__SIREVYA_WOMPI_PREPARED__===true", "duplicate preparation is blocked");
includes(frontend, "window.__SIREVYA_PREVIEW_BLOCKED__===true", "preview seed conflict fails closed before checkout");
includes(frontend, "status==='MANUAL_RETRY_READY'&&safeToManualRetry&&record.reference===seed.reference&&record.requestId===seed.requestId", "preview unlock requires backend confirmation for original order/request");
includes(frontend, "wompiRecoveryState.status!=='verification_required'", "only the phone-verification action is allowed before backend confirmation");
const payWithWompiStart = frontend.indexOf("async function payWithWompi(");
assert.ok(payWithWompiStart >= 0, "payWithWompi must exist for the prepare-only source contract");
const payWithWompiEnd = frontend.indexOf("\n}\n\nlet contraEntregaInProgress=false;", payWithWompiStart);
assert.ok(payWithWompiEnd > payWithWompiStart, "payWithWompi body boundary must be found");
const payWithWompi = frontend.slice(payWithWompiStart, payWithWompiEnd + 2);
const prepareOnlyBranches = [...payWithWompi.matchAll(/if\s*\(\s*window\.__SIREVYA_WOMPI_PREPARE_ONLY__===true\s*\)\s*\{/g)];
assert.equal(prepareOnlyBranches.length, 2, "exactly two prepare-only branches must exist inside payWithWompi");
const firstPrepareOnlyAt = prepareOnlyBranches[0].index;
const secondPrepareOnlyAt = prepareOnlyBranches[1].index;
const attemptSave = "saveWompiCheckoutAttempt(activeWompiCheckoutRequestId,paymentReference,String(data.attemptReference));";
const attemptSavedAt = payWithWompi.indexOf(attemptSave);
assert.ok(firstPrepareOnlyAt >= 0 && attemptSavedAt > firstPrepareOnlyAt, "first prepare-only validation must precede saving the attempt");
const firstPrepareOnlyEndAt = payWithWompi.indexOf("\n  }\n\n  saveActiveReservationItems(", firstPrepareOnlyAt);
assert.ok(firstPrepareOnlyEndAt > firstPrepareOnlyAt && firstPrepareOnlyEndAt < attemptSavedAt,
  "first prepare-only validation branch must end before attempt storage");
const firstPrepareOnlyBranch = payWithWompi.slice(firstPrepareOnlyAt, firstPrepareOnlyEndAt);
const requiredValidationChecks = [
  "const seed=window.__SIREVYA_RECOVERY_SEED__||{};",
  "String(data.reference||'')!==String(seed.reference||'')",
  "String(data.checkoutRequestId||'')!==String(seed.requestId||'')",
  "data.newOrderAfterTerminalMismatch===true"
];
for (const check of requiredValidationChecks) {
  assert.ok(firstPrepareOnlyBranch.includes(check),
    `first prepare-only validation branch must include ${check} before attempt storage`);
}
const secondPrepareOnlyEndAt = payWithWompi.indexOf("\n  }\n\n  const form=document.createElement('form');", secondPrepareOnlyAt);
assert.ok(secondPrepareOnlyAt > attemptSavedAt && secondPrepareOnlyEndAt > secondPrepareOnlyAt,
  "second prepare-only branch must follow attempt storage and end before Checkout form creation");
const secondPrepareOnlyBranch = payWithWompi.slice(secondPrepareOnlyAt, secondPrepareOnlyEndAt);
const preparedFlagAt = secondPrepareOnlyBranch.indexOf("window.__SIREVYA_WOMPI_PREPARED__=true;");
const prepareOnlyReturnAt = secondPrepareOnlyBranch.indexOf("return;");
const webCheckoutFormAt = payWithWompi.indexOf("const form=document.createElement('form');", secondPrepareOnlyEndAt);
const webCheckoutSubmitAt = payWithWompi.indexOf("form.submit();", webCheckoutFormAt);
assert.ok(preparedFlagAt >= 0 && prepareOnlyReturnAt > preparedFlagAt,
  "second prepare-only branch must mark prepared and return within that branch");
assert.ok(webCheckoutFormAt > secondPrepareOnlyEndAt && webCheckoutSubmitAt > webCheckoutFormAt,
  "Checkout form creation and submission must remain after the second prepare-only return");

// The Edge function verifies the provider transaction by ID and keeps Sandbox credentials/host.
includes(edge, 'Deno.env.get("WOMPI_PRIVATE_KEY_TEST")', "Sandbox-only Wompi private key");
includes(edge, "https://sandbox.wompi.co/v1/transactions/${encodeURIComponent(providerLookupId)}", "Wompi Sandbox transaction lookup by ID");
includes(edge, "Deliberately do not log request data", "buyer data excluded from app diagnostic logs");
includes(edge, "providerTransactionId !== providerLookupId", "provider transaction ID binding");
includes(edge, 'String(tx?.reference ?? "").trim() !== attemptReference', "provider reference binding");
includes(edge, 'Number(tx?.amount_in_cents) !== amountInCents', "provider amount binding");
includes(edge, 'String(tx?.currency ?? "").trim().toUpperCase() !== "COP"', "provider currency binding");
includes(edge, 'const terminalRetrySafe = persisted.safeToRetry === true;', "server-authorized retry flag");
includes(edge, 'const terminalRenewSafe = persisted.safeToRenew === true;', "server-authorized renewal flag");
includes(edge, 'const safeToResume = persisted.safeToResume === true', "server-authorized same-reservation resume flag");
includes(edge, 'lockExpiresAt: String(lock?.expiresAt ?? "")', "Sandbox return exposes the original lock expiry");
includes(edge, '!providerLookupId && !transactionId && !orderTransactionId && !lockTransactionId && !suppliedTransactionId', "webhook inbox transaction ID blocks resume");
includes(edge, 'state: "CHECKOUT_RESUMABLE"', "resumable checkout state is returned only with provider ID absent");

// Approved/late-approved and reconciliation evidence is fail-closed before checkout creation.
includes(edge, "/rest/v1/rpc/list_wompi_checkout_guard_orders_for_phone", "approved-order guard RPC");
includes(edge, "if (!approvedGuardResponse.ok || approvedGuardResult?.success !== true || !Array.isArray(approvedGuardResult.orders))", "approved-order guard fail-closed check");
includes(edge, '"APPROVED_LATE"', "late approval state handling");
includes(edge, '"DECLINED", "ERROR", "VOIDED"', "terminal provider state handling");

console.log("PASS: Sandbox frontend/Edge source contracts for project isolation, return transaction persistence, provider ID verification, approved-order guard, retry/renew gates, and prepare-only no-PSE mode.");
console.log("NOTE: This is a static source-contract check; it does not call Supabase or Wompi and does not replace the PostgreSQL 17 SQL regressions.");
