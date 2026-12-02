import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isVerifiedTerminalExpiredSessionRetry } from "../supabase/functions/wompi-create-checkout-sandbox/expired-session-recovery.mjs";

const edge = readFileSync(new URL("../supabase/functions/wompi-create-checkout-sandbox/index.ts", import.meta.url), "utf8");
const admin = readFileSync(new URL("../supabase/functions/admin-wompi-sandbox-recovery/index.ts", import.meta.url), "utf8");
const panel = readFileSync(new URL("../sandbox/admin-wompi-recovery.html", import.meta.url), "utf8");
const workflow = readFileSync(new URL("../.github/workflows/deploy-wompi-create-checkout-sandbox.yml", import.meta.url), "utf8");
const adminDeployWorkflow = readFileSync(new URL("../.github/workflows/deploy-admin-wompi-sandbox-recovery.yml", import.meta.url), "utf8");

// Only the exact server-confirmed terminal response may enter the same-order retry path.
const verifiedTerminal = {
  success: false,
  code: "WOMPI_TERMINAL_RETRY_REQUIRED",
  state: "TERMINAL_VERIFIED",
  terminal_retry_required: true,
  provider_state_changed: false,
};
assert.equal(isVerifiedTerminalExpiredSessionRetry(true, verifiedTerminal), true);
assert.equal(isVerifiedTerminalExpiredSessionRetry(false, verifiedTerminal), false);
assert.equal(isVerifiedTerminalExpiredSessionRetry(true, { ...verifiedTerminal, provider_state_changed: true }), false);
assert.equal(isVerifiedTerminalExpiredSessionRetry(true, { ...verifiedTerminal, state: "AMBIGUOUS" }), false);
assert.equal(isVerifiedTerminalExpiredSessionRetry(true, { ...verifiedTerminal, code: "WOMPI_MANUAL_RECOVERY_REQUIRED" }), false);
assert.equal(isVerifiedTerminalExpiredSessionRetry(true, { ...verifiedTerminal, terminal_retry_required: false }), false);

assert.match(edge, /isVerifiedTerminalExpiredSessionRetry\(expiredRetry\.responseOk, expiredRetry\.result\)/);
assert.match(edge, /checkoutRequestId = crypto\.randomUUID\(\)/,
  "The old published request is immutable; a verified terminal retry must use a new request ID.");
assert.match(edge, /Keep the order reference; only the request id is new/,
  "A terminal retry must retain the existing order reference.");
assert.match(edge, /const safeToManualRetry = persisted\.safeToManualRetry === true/);
assert.match(edge, /safeToResume = persisted\.safeToResume === true/);
assert.match(edge, /reservationState === "ACTIVE"/);
assert.match(edge, /Math\.abs\(\(reservationExpiryMs - reservationStartedAtMs\) - WOMPI_RESERVATION_TTL_MS\) <= 1000/);
assert.match(edge, /The original reservation TTL is never extended here/);

// Manual no-transaction attestation is a distinct, explicit admin workflow.
// It records a human Dashboard check; it does not query Wompi or claim provider evidence.
assert.match(admin, /EXPECTED_PROJECT_ID = "xfrxvpzmderenmudegqt"/);
assert.match(admin, /WOMPI_ADMIN_ATTESTATION_RECORDED/);
assert.match(admin, /verify_storefront_wompi_no_transaction/);
assert.match(admin, /is_store_admin/);
assert.match(admin, /provider_response: false/);
assert.match(admin, /payment_started: false/);
assert.doesNotMatch(admin, /wompi\.co/i, "The manual attestation endpoint must not pretend to call Wompi.");
assert.match(panel, /MANUAL_ATTESTATION_FUNCTION = 'admin-wompi-sandbox-recovery'/);
assert.match(panel, /manualExactSearch/);
assert.match(panel, /manualNoTransaction/);
assert.match(panel, /confirm_exact_search: true/);
assert.match(panel, /confirm_no_transaction: true/);
assert.match(panel, /provider_response: data\.provider_response/);
assert.match(panel, /Esta acción NO consulta Wompi y NO es una respuesta oficial del proveedor/);
assert.match(panel, /payment_started: data\.payment_started/);
assert.match(workflow, /expired-session-recovery\.mjs/);
assert.match(adminDeployWorkflow, /workflow_dispatch:/);
assert.match(adminDeployWorkflow, /github\.ref == 'refs\/heads\/main'/);
assert.match(adminDeployWorkflow, /SUPABASE_PROJECT_REF: xfrxvpzmderenmudegqt/);
assert.match(adminDeployWorkflow, /FUNCTION_SLUG: admin-wompi-sandbox-recovery/);
assert.match(adminDeployWorkflow, /verify_jwt = true/);
assert.match(adminDeployWorkflow, /supabase functions deploy "\$FUNCTION_SLUG"[\s\S]*?--use-api/);
assert.doesNotMatch(adminDeployWorkflow, /--no-verify-jwt/);
assert.match(adminDeployWorkflow, /cmp --silent "supabase\/functions\/\$FUNCTION_SLUG\/index\.ts"/);

assert.match(workflow, /cmp --silent "\$expected\/\$f" "\$actual\/\$f"/);

console.log("PASS Wompi Sandbox retry source: strict terminal proof, same order reference/new request ID, 600-second original reservation, admin-only manual attestation clearly distinguished from Wompi provider responses, no payment started.");
