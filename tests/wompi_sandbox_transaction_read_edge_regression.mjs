// Behavioural contract test for the read-only Sandbox Wompi transaction lookup.
// Runs the real handler under Node with mocked fetch: no network, Supabase or Wompi.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { stripTypeScriptTypes } from "node:module";

const sourcePath = new URL("../supabase/functions/admin-wompi-transaction-read-sandbox/index.ts", import.meta.url);
const source = readFileSync(sourcePath, "utf8");
assert.match(source, /EXPECTED_PROJECT_ID = "xfrxvpzmderenmudegqt"/);
assert.match(source, /ALLOWED_ORIGINS = new Set<string>\(\[/);
assert.match(source, /"https:\/\/xfrxvpzmderenmudegqt\.supabase\.co"/);
assert.match(source, /"https:\/\/8765-iruz6enbbvbz3yret8sx2-a320424f\.us3\.manus\.computer"/);
assert.match(source, /"http:\/\/localhost:4180"/);
assert.match(source, /"http:\/\/127\.0\.0\.1:4180"/);
assert.doesNotMatch(source, /https:\/\/sirevya\.com\.co/);
assert.doesNotMatch(source, /https:\/\/[^"\s]*\.manus\.space/);
assert.match(source, /https:\/\/sandbox\.wompi\.co\/v1\/transactions\//);
assert.doesNotMatch(source, /api\.sandbox\.payouts\.wompi\.co|payouts\.wompi\.co/);
assert.match(source, /WOMPI_REFERENCE_PATTERN = \/\^SW-\[A-F0-9\]\{32\}\$\//);
assert.match(source, /storefront_wompi_payment_attempts/);
assert.match(source, /storefront_wompi_webhook_inbox/);
assert.match(source, /storefront_wompi_checkout_requests/);
assert.match(source, /WOMPI_PRIVATE_KEY_TEST/);
assert.match(source, /is_store_admin/);
assert.doesNotMatch(source, /hnlbbtnfmbnbkcgegufa|production\.wompi\.co|WOMPI_PRIVATE_KEY"/);
assert.doesNotMatch(source, /recover_storefront|finalize_inventory_reservation|inventory_reservations|UPDATE\s|INSERT\s|DELETE\s/i);
assert.doesNotMatch(source, /method:\s*"(POST|PUT|PATCH|DELETE)"\s*,\s*headers:\s*serviceHeaders/);
assert.doesNotMatch(source, /console\.(log|error)\(/);

const js = stripTypeScriptTypes(source);
const dir = mkdtempSync(join(tmpdir(), "wompi-read-edge-"));
const file = join(dir, "index.mjs");
writeFileSync(file, js);
const ENV = {
  SUPABASE_URL: "https://xfrxvpzmderenmudegqt.supabase.co",
  SUPABASE_ANON_KEY: "anon-synthetic",
  SUPABASE_SERVICE_ROLE_KEY: "service-synthetic",
  WOMPI_PRIVATE_KEY_TEST: "prv_test_synthetic",
};
let env = { ...ENV };
globalThis.Deno = { env: { get: (key) => env[key] } };
const { handler } = await import(pathToFileURL(file).href);
const ADMIN = "0b0a0c0d-0000-4000-8000-000000000001";
const TX = "12193743-1794853192-78441";
const REF = "SW-54A2B1427EE042ABA249A43438B1A916";
const WOMPI_REF = "JMRES-LOCAL-ORDER-20261202-001";
const ORDER = "SBX-74245C28357F4FBE87122F72736A7C39";
const CHECKOUT = "616ef5f2-69a4-41da-8599-40715c58db02";
const ORIGIN = "https://xfrxvpzmderenmudegqt.supabase.co";
const PANEL_ORIGIN = "https://8765-iruz6enbbvbz3yret8sx2-a320424f.us3.manus.computer";
const PRIVATE_ADMIN_ORIGINS = ["http://localhost:4180", "http://127.0.0.1:4180"];
const PROJECT_URL = "https://xfrxvpzmderenmudegqt.supabase.co";
let calls, isAdmin, userStatus, provider, throwProvider, local;
const res = (status, data) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const makeAttempt = (overrides = {}) => ({
  attempt_reference: REF, wompi_reference: WOMPI_REF, is_legacy: false, order_reference: ORDER,
  attempt_number: 1, environment: "test", amount_in_cents: 200000, currency: "COP", status: "INITIATED",
  transaction_id: null, verified_at: null, checkout_request_id: CHECKOUT, ...overrides,
});
const makeOrder = (overrides = {}) => ({
  reference: ORDER, total: 2000, payment_status: "PENDING", order_status: "NUEVO", transaction_id: null, ...overrides,
});
const makeCheckout = (overrides = {}) => ({
  request_id: CHECKOUT, reference: ORDER, state: "published", attempt_reference: REF,
  amount_in_cents: 200000, published_at: "2026-11-16T17:23:05.256Z", ...overrides,
});
const makeEvent = (overrides = {}) => ({
  transaction_id: TX, wompi_reference: WOMPI_REF, attempt_reference: REF, order_reference: ORDER,
  checkout_request_id: CHECKOUT, provider_status: "PENDING", amount_in_cents: 200000, currency: "COP",
  environment: "test", signature_checksum: "a".repeat(64), processing_state: "retryable",
  provider_verified_at: null, received_at: "2026-11-16T17:23:05.500Z", ...overrides,
});

globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  calls.push({ url, method: init.method ?? "GET", headers: init.headers, body: init.body });
  if (url.endsWith("/auth/v1/user")) return res(userStatus, userStatus === 200 ? { id: ADMIN } : { message: "invalid session" });
  if (url.endsWith("/rest/v1/rpc/is_store_admin")) return res(200, isAdmin);
  if (url.startsWith(PROJECT_URL + "/rest/v1/")) {
    assert.equal(init.method, "GET", "local evidence must be read-only");
    const parsed = new URL(url);
    const path = parsed.pathname;
    const query = parsed.searchParams;
    if (path.endsWith("/storefront_wompi_payment_attempts")) {
      assert.match(query.get("select") ?? "", /attempt_reference,wompi_reference/);
      assert.match(query.get("or") ?? "", /attempt_reference\.eq\./);
      return res(200, local.attempts);
    }
    if (path.endsWith("/storefront_wompi_webhook_inbox")) {
      assert.match(query.get("select") ?? "", /signature_checksum,processing_state/);
      assert.match(query.get("or") ?? "", /attempt_reference\.eq\./);
      return res(200, local.events);
    }
    if (path.endsWith("/orders")) {
      assert.equal(query.get("reference"), `eq.${ORDER}`);
      assert.match(query.get("select") ?? "", /reference,total,payment_status,order_status,transaction_id/);
      return res(200, local.orders);
    }
    if (path.endsWith("/storefront_wompi_checkout_requests")) {
      assert.equal(query.get("request_id"), `eq.${CHECKOUT}`);
      assert.match(query.get("select") ?? "", /request_id,reference,state,attempt_reference,amount_in_cents,published_at/);
      return res(200, local.checkouts);
    }
  }
  if (url.startsWith("https://sandbox.wompi.co/v1/transactions/")) {
    if (throwProvider) throw new Error("synthetic network error");
    return res(provider.status, provider.body);
  }
  throw new Error("unexpected fetch " + url);
};
function reset() {
  calls = []; env = { ...ENV }; isAdmin = true; userStatus = 200; throwProvider = false;
  local = { attempts: [makeAttempt()], orders: [makeOrder()], checkouts: [makeCheckout()], events: [] };
  provider = { status: 200, body: { data: {
    id: TX, reference: WOMPI_REF, amount_in_cents: 200000, currency: "COP", status: "APPROVED",
    created_at: "2026-11-16T17:23:06.000Z", finalized_at: "2026-11-16T17:24:00.000Z",
    customer_email: "private@example.test", payment_method: { type: "CARD" },
  } } };
}
const request = (body, { origin = ORIGIN, auth = "Bearer " + "t".repeat(40), method = "POST" } = {}) =>
  new Request("https://edge.local/lookup", { method, headers: { origin, authorization: auth, "content-type": "application/json" }, body: method === "POST" ? JSON.stringify(body) : undefined });
const noProviderCall = () => assert.ok(!calls.some((call) => call.url.includes("wompi.co")));
const noWrites = () => {
  for (const call of calls) {
    if (call.url.includes("/rest/v1/")) {
      const isAdminPredicate = call.url.endsWith("/rest/v1/rpc/is_store_admin");
      assert.equal(call.method, isAdminPredicate ? "POST" : "GET", "lookup must not write to Sandbox tables");
    }
    if (call.url.includes("wompi.co")) assert.equal(call.method, "GET", "Wompi must only receive a GET");
  }
  assert.ok(!calls.some((call) => call.url.includes("payouts.wompi.co")), "Third-Party Payments host is forbidden");
};
const baseBody = { transaction_id: TX };
let response, output;

// CORS remains limited to the Sandbox project and the existing independent panel origin.
reset();
response = await handler(new Request("https://edge.local/lookup", { method: "OPTIONS", headers: { origin: ORIGIN } }));
assert.equal(response.status, 200);
assert.equal(response.headers.get("access-control-allow-origin"), ORIGIN);
assert.equal(response.headers.get("access-control-allow-methods"), "POST, OPTIONS");
reset();
response = await handler(new Request("https://edge.local/lookup", { method: "OPTIONS", headers: { origin: PANEL_ORIGIN } }));
assert.equal(response.status, 200);
assert.equal(response.headers.get("access-control-allow-origin"), PANEL_ORIGIN);
assert.equal(response.headers.get("access-control-allow-methods"), "POST, OPTIONS");
assert.equal(calls.length, 0);
for (const origin of PRIVATE_ADMIN_ORIGINS) {
  reset();
  response = await handler(new Request("https://edge.local/lookup", { method: "OPTIONS", headers: { origin } }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), origin);
  assert.equal(response.headers.get("access-control-allow-methods"), "POST, OPTIONS");
  assert.equal(calls.length, 0, "private-admin preflight must not call Supabase or Wompi");
}
for (const origin of ["http://localhost:4181", "http://127.0.0.1:4181"]) {
  reset();
  response = await handler(new Request("https://edge.local/lookup", { method: "OPTIONS", headers: { origin } }));
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  assert.equal(calls.length, 0);
}

// Direct transaction-ID lookup uses the one documented commerce Sandbox endpoint.
reset();
response = await handler(request(baseBody));
assert.equal(response.status, 200);
output = await response.json();
assert.equal(output.state, "APPROVED");
assert.equal(output.transaction.id, TX);
assert.equal(output.transaction.reference, WOMPI_REF);
assert.equal(output.transaction.amount_in_cents, 200000);
assert.equal(output.transaction.currency, "COP");
assert.equal(output.transaction.environment, "test");
assert.equal(output.provider_lookup_performed, true);
assert.equal(output.read_only, true);
assert.ok(!JSON.stringify(output).includes("prv_test"));
assert.ok(!JSON.stringify(output).includes("private@example.test"));
assert.ok(!JSON.stringify(output).includes("payment_method"));
assert.ok(!JSON.stringify(output).includes("signature_checksum"));
const wompiCall = calls.find((call) => call.url.startsWith("https://sandbox.wompi.co/"));
assert.equal(wompiCall.url, "https://sandbox.wompi.co/v1/transactions/" + TX);
assert.equal(wompiCall.method, "GET");
assert.equal(wompiCall.headers.Authorization, "Bearer prv_test_synthetic");
assert.equal(calls.filter((call) => call.url.includes("wompi.co")).length, 1);
assert.equal(calls.filter((call) => call.url.endsWith("/rest/v1/rpc/is_store_admin")).length, 1);
noWrites();
reset();
response = await handler(request(baseBody, { origin: PANEL_ORIGIN }));
assert.equal(response.status, 200);
assert.equal(response.headers.get("access-control-allow-origin"), PANEL_ORIGIN);
output = await response.json();
assert.equal(output.state, "APPROVED");
assert.equal(calls.filter((call) => call.url.includes("wompi.co")).length, 1);
noWrites();

// SW-* resolves from trusted Sandbox records, then Wompi is queried only by the linked ID.
reset();
local.events = [makeEvent()];
response = await handler(request({ reference: REF }, { origin: PANEL_ORIGIN }));
assert.equal(response.status, 200);
output = await response.json();
assert.equal(output.state, "APPROVED");
assert.equal(output.transaction.id, TX);
assert.equal(output.transaction.reference, WOMPI_REF, "internal SW key and provider reference may differ");
assert.equal(output.local_evidence.attempt_reference, REF);
assert.equal(output.local_evidence.order_reference, ORDER);
assert.deepEqual(output.local_evidence.transaction_id_sources, ["webhook"]);
assert.equal(output.provider_lookup_performed, true);
const resolvedCall = calls.find((call) => call.url.includes("wompi.co"));
assert.equal(resolvedCall.url, "https://sandbox.wompi.co/v1/transactions/" + TX);
assert.equal(resolvedCall.method, "GET");
assert.equal(calls.filter((call) => call.url.includes("wompi.co")).length, 1);
noWrites();

// An attempt-level ID can resolve even when the inbox has no event; still query only by ID.
reset();
local.attempts[0].transaction_id = TX;
local.orders[0].transaction_id = TX;
response = await handler(request({ reference: REF }));
output = await response.json();
assert.equal(output.state, "APPROVED");
assert.deepEqual(output.local_evidence.transaction_id_sources, ["attempt", "order"]);
assert.equal(calls.filter((call) => call.url.startsWith("https://sandbox.wompi.co/")).length, 1);
noWrites();

// An initiated attempt with no ID and no webhook remains UNKNOWN and never calls Wompi,
// even when the private key is absent; it is not NOT_FOUND, declined, or cancelled.
reset();
env.WOMPI_PRIVATE_KEY_TEST = "";
response = await handler(request({ reference: REF }));
assert.equal(response.status, 200);
output = await response.json();
assert.equal(output.success, false);
assert.equal(output.state, "UNKNOWN");
assert.equal(output.code, "TRANSACTION_ID_UNAVAILABLE");
assert.equal(output.provider_lookup_performed, false);
assert.equal(output.local_evidence.attempt_status, "INITIATED");
assert.equal(output.local_evidence.checkout_state, "published");
assert.equal(output.local_evidence.transaction_id_present, false);
noProviderCall();
noWrites();

// No local attempt and no event also returns UNKNOWN without inventing a provider search.
reset();
local.attempts = [];
response = await handler(request({ reference: REF }));
output = await response.json();
assert.equal(output.state, "UNKNOWN");
assert.equal(output.code, "TRANSACTION_ID_UNAVAILABLE");
assert.equal(output.provider_lookup_performed, false);
noProviderCall();
noWrites();

// Local relationship conflicts, duplicate attempts, invalid events and mismatched amounts fail closed.
for (const mutate of [
  (state) => { state.attempts.push(makeAttempt({ attempt_number: 2 })); },
  (state) => { state.orders[0].total = 2500; },
  (state) => { state.checkouts[0].amount_in_cents = 199900; },
  (state) => { state.events = [makeEvent({ amount_in_cents: 199900 })]; },
  (state) => { state.events = [makeEvent({ environment: "prod" })]; },
  (state) => { state.events = [makeEvent({ processing_state: "review" })]; },
  (state) => { state.events = [makeEvent({ signature_checksum: "invalid" })]; },
]) {
  reset();
  local.events = [makeEvent()];
  mutate(local);
  response = await handler(request({ reference: REF }));
  output = await response.json();
  assert.ok(["LOCAL_EVIDENCE_AMBIGUOUS", "LOCAL_EVIDENCE_MISMATCH"].includes(output.code), output.code);
  assert.ok(["UNKNOWN", "UNVERIFIED"].includes(output.state), output.state);
  assert.equal(output.provider_lookup_performed, false);
  noProviderCall();
  noWrites();
}
reset();
local.events = [makeEvent(), makeEvent({ transaction_id: "DIFFERENT-TX" })];
response = await handler(request({ reference: REF }));
output = await response.json();
assert.equal(output.code, "LOCAL_EVIDENCE_CONFLICT");
assert.equal(output.provider_lookup_performed, false);
noProviderCall();
noWrites();
reset();
local.attempts[0].transaction_id = TX;
local.events = [makeEvent({ transaction_id: "DIFFERENT-TX" })];
response = await handler(request({ reference: REF }));
output = await response.json();
assert.equal(output.code, "LOCAL_EVIDENCE_CONFLICT");
assert.equal(output.provider_lookup_performed, false);
noProviderCall();
noWrites();

// Wompi data must match the locally bound reference, amount, currency and test environment.
for (const mutate of [
  () => { provider.body.data.reference = REF; },
  () => { provider.body.data.amount_in_cents = 199900; },
  () => { provider.body.data.currency = "USD"; },
]) {
  reset();
  local.events = [makeEvent()];
  mutate();
  response = await handler(request({ reference: REF }));
  output = await response.json();
  assert.equal(output.code, "WOMPI_RESPONSE_MISMATCH");
  assert.equal(output.state, "UNVERIFIED");
  assert.equal(output.provider_http_status, 200);
  assert.equal(output.provider_lookup_performed, true);
  noWrites();
}

// Provider statuses preserve their meaning; HTTP 404 is explicitly UNVERIFIED, never NOT_FOUND.
for (const [status, expected] of [["PENDING", "PENDING"], ["DECLINED", "REJECTED"], ["ERROR", "REJECTED"], ["VOIDED", "REJECTED"]]) {
  reset(); provider.body.data.status = status;
  response = await handler(request(baseBody)); output = await response.json();
  assert.equal(output.state, expected); assert.equal(output.transaction.status, status); noWrites();
}
reset(); provider = { status: 404, body: { error: { type: "NOT_FOUND_ERROR" } } };
response = await handler(request(baseBody)); output = await response.json();
assert.equal(response.status, 200); assert.equal(output.state, "UNVERIFIED"); assert.equal(output.code, "WOMPI_404_UNVERIFIED");
assert.equal(output.provider_http_status, 404); assert.ok(!("transaction" in output));
assert.notEqual(output.code, "TRANSACTION_NOT_FOUND"); noWrites();
reset(); local.events = [makeEvent()]; provider = { status: 404, body: { error: { type: "NOT_FOUND_ERROR" } } };
response = await handler(request({ reference: REF })); output = await response.json();
assert.equal(output.state, "UNVERIFIED"); assert.equal(output.code, "WOMPI_404_UNVERIFIED");
assert.equal(output.provider_http_status, 404); assert.equal(output.local_evidence.attempt_reference, REF); noWrites();
reset(); provider = { status: 401, body: { error: "sensitive upstream payload" } };
response = await handler(request(baseBody)); output = await response.json();
assert.equal(response.status, 200); assert.equal(output.success, false); assert.equal(output.code, "WOMPI_AUTHENTICATION_FAILED");
assert.equal(output.provider_http_status, 401); assert.ok(!JSON.stringify(output).includes("sensitive")); noWrites();
reset(); provider = { status: 403, body: { error: "another sensitive upstream payload" } };
response = await handler(request(baseBody)); output = await response.json();
assert.equal(response.status, 200); assert.equal(output.success, false); assert.equal(output.code, "WOMPI_ACCESS_DENIED");
assert.equal(output.provider_http_status, 403); assert.ok(!JSON.stringify(output).includes("sensitive")); noWrites();
reset(); provider = { status: 400, body: { error: "sensitive client error" } };
response = await handler(request(baseBody)); output = await response.json();
assert.equal(response.status, 200); assert.equal(output.code, "WOMPI_UPSTREAM_ERROR");
assert.equal(output.provider_http_status, 400); assert.ok(!JSON.stringify(output).includes("sensitive")); noWrites();
reset(); provider.body.data.id = TX + "-different";
response = await handler(request(baseBody)); output = await response.json();
assert.equal(response.status, 200); assert.equal(output.code, "WOMPI_RESPONSE_MISMATCH");
assert.equal(output.provider_http_status, 200); noWrites();
reset(); provider.body.data.status = "APPROVED/PENDING";
response = await handler(request(baseBody)); output = await response.json();
assert.equal(response.status, 200); assert.equal(output.code, "WOMPI_RESPONSE_INVALID");
assert.equal(output.provider_http_status, 200); noWrites();
for (const status of [429, 500]) {
  reset(); provider = { status, body: { error: "internal upstream payload" } };
  response = await handler(request(baseBody)); output = await response.json();
  assert.equal(response.status, 200); assert.equal(output.code, "WOMPI_TEMPORARY_ERROR");
  assert.equal(output.provider_http_status, status); assert.ok(!JSON.stringify(output).includes("payload")); noWrites();
}
reset(); throwProvider = true;
response = await handler(request(baseBody)); output = await response.json();
assert.equal(response.status, 200); assert.equal(output.state, "TEMPORARY_ERROR"); assert.equal(output.provider_lookup_performed, true); noWrites();

// Fail closed before any provider call for wrong origin/session/admin/project/key/request/method.
reset(); response = await handler(request(baseBody, { origin: "https://evil.example" })); assert.equal(response.status, 403); noProviderCall(); noWrites();
reset(); response = await handler(request(baseBody, { origin: "https://sirevya.com.co" })); assert.equal(response.status, 403); noProviderCall(); noWrites();
reset(); response = await handler(request(baseBody, { origin: "https://hnlbbtnfmbnbkcgegufa.supabase.co" })); assert.equal(response.status, 403); noProviderCall(); noWrites();
reset(); response = await handler(request(baseBody, { auth: "" })); assert.equal(response.status, 401); noProviderCall(); noWrites();
reset(); userStatus = 401; response = await handler(request(baseBody)); assert.equal(response.status, 401); assert.equal((await response.json()).code, "ADMIN_SESSION_INVALID"); noProviderCall(); noWrites();
reset(); isAdmin = false; response = await handler(request(baseBody)); assert.equal(response.status, 403); noProviderCall(); noWrites();
reset(); env.SUPABASE_URL = "https://hnlbbtnfmbnbkcgegufa.supabase.co"; response = await handler(request(baseBody)); assert.equal(response.status, 503); noProviderCall(); noWrites();
reset(); env.WOMPI_PRIVATE_KEY_TEST = "prv_prod_synthetic"; response = await handler(request(baseBody)); output = await response.json();
assert.equal(response.status, 200); assert.equal(output.code, "WOMPI_TEST_KEY_PREFIX_INVALID"); noProviderCall(); noWrites();
reset(); env.SUPABASE_SERVICE_ROLE_KEY = ""; response = await handler(request({ reference: REF })); output = await response.json();
assert.equal(output.code, "LOCAL_EVIDENCE_CONFIG_INCOMPLETE"); assert.equal(output.provider_lookup_performed, undefined); noProviderCall(); noWrites();
for (const bad of [{ transaction_id: "../x" }, { transaction_id: TX, url: "https://evil.example" },
  { reference: "SW-../x" }, { reference: REF, transaction_id: TX }, {}, [], null]) {
  reset(); response = await handler(request(bad)); assert.equal(response.status, 400); noProviderCall(); noWrites();
}
reset();
response = await handler(new Request("https://edge.local/lookup", { method: "POST", headers: { origin: ORIGIN, authorization: "Bearer " + "t".repeat(40), "content-type": "application/json" }, body: "{" }));
assert.equal(response.status, 400); assert.equal((await response.json()).code, "INVALID_REQUEST"); noProviderCall(); noWrites();
reset(); response = await handler(request(baseBody, { method: "GET" })); assert.equal(response.status, 405); noProviderCall(); noWrites();

console.log("PASS admin-wompi-transaction-read-sandbox: authenticated Sandbox admin, local SW resolution, UNKNOWN without ID/event, official Wompi Sandbox GET by ID only, local/provider consistency checks, non-conclusive HTTP errors, no writes or recovery.");
