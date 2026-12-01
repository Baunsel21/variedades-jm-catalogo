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

// Return IDs are persisted before the follow-up reconciliation request is made.
includes(frontend, "storeWompiCheckoutRequestRecord({...record,returnTransactionId:transactionId});", "return transaction ID persistence");
includes(frontend, "action:'reconcile_return_state'", "return-state Edge action");
includes(frontend, "transaction_id:String(record.returnTransactionId||'').trim()", "persisted transaction ID sent for verification");
includes(frontend, "typeof data?.safeToRetry!=='boolean'||typeof data?.safeToRenew!=='boolean'", "strict retry/renew response contract");
includes(frontend, "typeof data?.safeToResume!=='boolean'", "strict resume response contract");
includes(frontend, "'CHECKOUT_RESUMABLE'", "same-reservation return state");
includes(frontend, "status==='TERMINAL'&&safeToRetry", "same-reservation retry gate");
includes(frontend, "status==='TERMINAL'&&safeToRenew", "explicit terminal renewal gate");

// The Edge function verifies the provider transaction by ID and keeps Sandbox credentials/host.
includes(edge, 'Deno.env.get("WOMPI_PRIVATE_KEY_TEST")', "Sandbox-only Wompi private key");
includes(edge, "https://sandbox.wompi.co/v1/transactions/${encodeURIComponent(providerLookupId)}", "Wompi Sandbox transaction lookup by ID");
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

console.log("PASS: Sandbox frontend/Edge source contracts for project isolation, return transaction persistence, provider ID verification, approved-order guard, and retry/renew gates.");
console.log("NOTE: This is a static source-contract check; it does not call Supabase or Wompi and does not replace the PostgreSQL 17 SQL regressions.");
