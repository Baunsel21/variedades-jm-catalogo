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
assert.doesNotMatch(source, /https:\/\/sirevya\.com\.co/);
assert.doesNotMatch(source, /https:\/\/[^"\s]*\.manus\.space/);
assert.match(source, /https:\/\/sandbox\.wompi\.co\/v1\/transactions\//);
assert.match(source, /https:\/\/api\.sandbox\.payouts\.wompi\.co\/v1\/transactions\//);
assert.match(source, /WOMPI_REFERENCE_PATTERN = \/\^SW-\[A-F0-9\]\{32\}\$\//);
assert.match(source, /WOMPI_PRIVATE_KEY_TEST/);
assert.match(source, /is_store_admin/);
assert.doesNotMatch(source, /hnlbbtnfmbnbkcgegufa|production\.wompi\.co|WOMPI_PRIVATE_KEY"/);
assert.doesNotMatch(source, /recover_storefront|finalize_inventory_reservation|inventory_reservations|UPDATE\s|INSERT\s|DELETE\s/i);
assert.doesNotMatch(source, /method:\s*"(PUT|PATCH|DELETE)"/);
assert.doesNotMatch(source, /console\.(log|error)\(/);

const js = stripTypeScriptTypes(source);
const dir = mkdtempSync(join(tmpdir(), "wompi-read-edge-"));
const file = join(dir, "index.mjs");
writeFileSync(file, js);
const ENV = {
  SUPABASE_URL: "https://xfrxvpzmderenmudegqt.supabase.co",
  SUPABASE_ANON_KEY: "anon-synthetic",
  WOMPI_PRIVATE_KEY_TEST: "prv_test_synthetic",
};
let env = { ...ENV };
globalThis.Deno = { env: { get: (key) => env[key] } };
const { handler } = await import(pathToFileURL(file).href);
const ADMIN = "0b0a0c0d-0000-4000-8000-000000000001";
const TX = "12193743-1794853192-78441";
const REF = "SW-54A2B1427EE042ABA249A43438B1A916";
const ORIGIN = "https://xfrxvpzmderenmudegqt.supabase.co";
const PANEL_ORIGIN = "https://8765-iruz6enbbvbz3yret8sx2-a320424f.us3.manus.computer";
let calls, isAdmin, userStatus, provider, throwProvider;
const res = (status, data) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  calls.push({ url, method: init.method ?? "GET", headers: init.headers, body: init.body });
  if (url.endsWith("/auth/v1/user")) return res(userStatus, userStatus === 200 ? { id: ADMIN } : { message: "invalid session" });
  if (url.endsWith("/rest/v1/rpc/is_store_admin")) return res(200, isAdmin);
  if (url.startsWith("https://sandbox.wompi.co/v1/transactions/") || url.startsWith("https://api.sandbox.payouts.wompi.co/v1/transactions/")) {
    if (throwProvider) throw new Error("synthetic network error");
    return res(provider.status, provider.body);
  }
  throw new Error("unexpected fetch " + url);
};
function reset() {
  calls = []; env = { ...ENV }; isAdmin = true; userStatus = 200; throwProvider = false;
  provider = { status: 200, body: { data: { id: TX, reference: "SW-54A2B1427EE042ABA249A43438B1A916", amount_in_cents: 600000, currency: "COP", status: "APPROVED", created_at: "2026-11-27T20:24:00.000Z", finalized_at: "2026-11-27T20:24:30.000Z", customer_email: "private@example.test", payment_method: { type: "CARD" } } } };
}
const request = (body, { origin = ORIGIN, auth = "Bearer " + "t".repeat(40), method = "POST" } = {}) =>
  new Request("https://edge.local/lookup", { method, headers: { origin, authorization: auth, "content-type": "application/json" }, body: method === "POST" ? JSON.stringify(body) : undefined });
const noProviderCall = () => assert.ok(!calls.some((call) => call.url.includes("wompi.co")));
const noWrites = () => assert.ok(!calls.some((call) => /rpc\/(?!is_store_admin)|\/rest\/v1\/(?!rpc\/is_store_admin)/.test(call.url)));
const baseBody = { transaction_id: TX };
let response;

// Successful lookup: exactly one fixed-URL Wompi GET and only the read-only admin predicate.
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
reset();
response = await handler(request(baseBody));
assert.equal(response.status, 200);
let output = await response.json();
assert.equal(output.state, "APPROVED");
assert.equal(output.transaction.id, TX);
assert.equal(output.transaction.reference, "SW-54A2B1427EE042ABA249A43438B1A916");
assert.equal(output.transaction.amount_in_cents, 600000);
assert.equal(output.transaction.currency, "COP");
assert.equal(output.transaction.environment, "test");
assert.equal(output.read_only, true);
assert.ok(!JSON.stringify(output).includes("prv_test"));
assert.ok(!JSON.stringify(output).includes("private@example.test"));
assert.ok(!JSON.stringify(output).includes("payment_method"));
const wompiCall = calls.find((call) => call.url.startsWith("https://sandbox.wompi.co/"));
assert.equal(wompiCall.url, "https://sandbox.wompi.co/v1/transactions/" + TX);
assert.equal(wompiCall.method, "GET");
assert.equal(wompiCall.headers.Authorization, "Bearer prv_test_synthetic");
assert.equal(calls.filter((call) => call.url.includes("wompi.co")).length, 1);
assert.equal(calls.filter((call) => call.url.endsWith("/rest/v1/rpc/is_store_admin")).length, 1);
noWrites();
reset(); response = await handler(request(baseBody, { origin: PANEL_ORIGIN }));
assert.equal(response.status, 200);
assert.equal(response.headers.get("access-control-allow-origin"), PANEL_ORIGIN);
output = await response.json();
assert.equal(output.state, "APPROVED");
assert.equal(output.transaction.id, TX);
assert.equal(calls.filter((call) => call.url.includes("wompi.co")).length, 1);
noWrites();

// Lookup by an exact attempt reference uses only Wompi's confirmed Sandbox endpoint.
reset();
response = await handler(request({ reference: REF }, { origin: PANEL_ORIGIN }));
assert.equal(response.status, 200);
output = await response.json();
assert.equal(output.state, "APPROVED");
assert.equal(output.transaction.id, TX);
assert.equal(output.transaction.reference, REF);
const referenceCall = calls.find((call) => call.url.startsWith("https://api.sandbox.payouts.wompi.co/"));
assert.equal(referenceCall.url, "https://api.sandbox.payouts.wompi.co/v1/transactions/" + REF);
assert.equal(referenceCall.method, "GET");
assert.equal(referenceCall.headers.Authorization, "Bearer prv_test_synthetic");
assert.equal(calls.filter((call) => call.url.includes("wompi.co")).length, 1);
assert.equal(calls.filter((call) => call.url.startsWith("https://sandbox.wompi.co/")).length, 0);
noWrites();

// Provider states are preserved and classified; absence is not a decline.
for (const [status, expected] of [["PENDING", "PENDING"], ["DECLINED", "REJECTED"], ["ERROR", "REJECTED"], ["VOIDED", "REJECTED"]]) {
  reset(); provider.body.data.status = status;
  response = await handler(request(baseBody)); output = await response.json();
  assert.equal(output.state, expected); assert.equal(output.transaction.status, status); noWrites();
}
reset(); provider = { status: 404, body: { error: { type: "NOT_FOUND_ERROR" } } };
response = await handler(request(baseBody)); output = await response.json();
assert.equal(response.status, 200); assert.equal(output.state, "NOT_FOUND"); assert.equal(output.code, "TRANSACTION_NOT_FOUND");
assert.ok(!("transaction" in output)); noWrites();
reset(); provider = { status: 404, body: { error: { type: "NOT_FOUND_ERROR" } } };
response = await handler(request({ reference: REF })); output = await response.json();
assert.equal(response.status, 200); assert.equal(output.state, "NOT_FOUND"); assert.equal(output.code, "TRANSACTION_NOT_FOUND");
assert.equal(output.provider_http_status, 404); assert.ok(!("transaction" in output)); noWrites();
reset(); provider = { status: 401, body: { error: "sensitive upstream payload" } };
response = await handler(request(baseBody)); output = await response.json();
assert.equal(response.status, 200); assert.equal(output.success, false); assert.equal(output.code, "WOMPI_CREDENTIAL_INVALID");
assert.equal(output.provider_http_status, 401); assert.ok(!JSON.stringify(output).includes("sensitive")); noWrites();
reset(); provider = { status: 403, body: { error: "another sensitive upstream payload" } };
response = await handler(request(baseBody)); output = await response.json();
assert.equal(response.status, 200); assert.equal(output.success, false); assert.equal(output.code, "WOMPI_CREDENTIAL_INVALID");
assert.equal(output.provider_http_status, 403); assert.ok(!JSON.stringify(output).includes("sensitive")); noWrites();
reset(); provider = { status: 400, body: { error: "sensitive client error" } };
response = await handler(request(baseBody)); output = await response.json();
assert.equal(response.status, 200); assert.equal(output.code, "WOMPI_UPSTREAM_ERROR");
assert.equal(output.provider_http_status, 400); assert.ok(!JSON.stringify(output).includes("sensitive")); noWrites();
reset(); provider.body.data.id = TX + "-different";
response = await handler(request(baseBody)); output = await response.json();
assert.equal(response.status, 200); assert.equal(output.code, "WOMPI_RESPONSE_MISMATCH");
assert.equal(output.provider_http_status, 200); noWrites();
reset(); provider.body.data.reference = "SW-" + "A".repeat(32);
response = await handler(request({ reference: REF })); output = await response.json();
assert.equal(response.status, 200); assert.equal(output.code, "WOMPI_RESPONSE_MISMATCH");
assert.equal(output.provider_http_status, 200); noWrites();
reset(); provider.body.data.status = "APPROVED/PENDING";
response = await handler(request(baseBody)); output = await response.json();
assert.equal(response.status, 200); assert.equal(output.code, "WOMPI_RESPONSE_INVALID");
assert.equal(output.provider_http_status, 200); noWrites();
reset(); provider = { status: 500, body: { error: "internal upstream payload" } };
response = await handler(request(baseBody)); output = await response.json();
assert.equal(response.status, 503); assert.equal(output.code, "WOMPI_TEMPORARY_ERROR"); assert.equal(output.provider_http_status, 500); assert.ok(!JSON.stringify(output).includes("payload")); noWrites();
reset(); throwProvider = true;
response = await handler(request(baseBody)); output = await response.json();
assert.equal(response.status, 503); assert.equal(output.state, "TEMPORARY_ERROR"); noWrites();

// Fail closed before contacting Wompi for wrong origin/session/admin/project/key/request/method.
reset(); response = await handler(request(baseBody, { origin: "https://evil.example" })); assert.equal(response.status, 403); noProviderCall(); noWrites();
reset(); response = await handler(request(baseBody, { origin: "https://sirevya.com.co" })); assert.equal(response.status, 403); noProviderCall(); noWrites();
reset(); response = await handler(request(baseBody, { origin: "https://hnlbbtnfmbnbkcgegufa.supabase.co" })); assert.equal(response.status, 403); noProviderCall(); noWrites();
reset(); response = await handler(request(baseBody, { auth: "" })); assert.equal(response.status, 401); noProviderCall(); noWrites();
reset(); userStatus = 401; response = await handler(request(baseBody)); assert.equal(response.status, 401); assert.equal((await response.json()).code, "ADMIN_SESSION_INVALID"); noProviderCall(); noWrites();
reset(); isAdmin = false; response = await handler(request(baseBody)); assert.equal(response.status, 403); noProviderCall(); noWrites();
reset(); env.SUPABASE_URL = "https://hnlbbtnfmbnbkcgegufa.supabase.co"; response = await handler(request(baseBody)); assert.equal(response.status, 503); noProviderCall(); noWrites();
reset(); env.WOMPI_PRIVATE_KEY_TEST = "prv_prod_synthetic"; response = await handler(request(baseBody)); assert.equal(response.status, 503); noProviderCall(); noWrites();
for (const bad of [{ transaction_id: "../x" }, { transaction_id: TX, url: "https://evil.example" },
  { reference: "SW-../x" }, { reference: REF, transaction_id: TX }, {}, [], null]) {
  reset(); response = await handler(request(bad)); assert.equal(response.status, 400); noProviderCall(); noWrites();
}
reset();
response = await handler(new Request("https://edge.local/lookup", { method: "POST", headers: { origin: ORIGIN, authorization: "Bearer " + "t".repeat(40), "content-type": "application/json" }, body: "{" }));
assert.equal(response.status, 400); assert.equal((await response.json()).code, "INVALID_REQUEST"); noProviderCall(); noWrites();
reset(); response = await handler(request(baseBody, { method: "GET" })); assert.equal(response.status, 405); noProviderCall(); noWrites();

console.log("PASS admin-wompi-transaction-read-sandbox: authenticated Sandbox admin, fixed Wompi Sandbox GET by ID or exact attempt reference, status distinctions, sanitized response, no recovery RPC or writes.");
