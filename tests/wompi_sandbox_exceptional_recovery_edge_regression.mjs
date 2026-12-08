// Behavioural contract test for sandbox/functions/admin-wompi-exceptional-recovery-sandbox.
// Executes the real handler under Node with a mocked fetch: no network, no Wompi, no Supabase.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { stripTypeScriptTypes } from "node:module";

const sourcePath = new URL("../sandbox/functions/admin-wompi-exceptional-recovery-sandbox/index.ts", import.meta.url);
const source = readFileSync(sourcePath, "utf8");

// Static guards.
assert.match(source, /WOMPI_PRIVATE_KEY_TEST/);
assert.match(source, /https:\/\/sandbox\.wompi\.co\/v1\/transactions\//);
assert.doesNotMatch(source, /production\.wompi\.co|WOMPI_PRIVATE_KEY"|hnlbbtnfmbnbkcgegufa/);
assert.doesNotMatch(source, /method:\s*"(PUT|PATCH|DELETE)"/);
assert.doesNotMatch(source, /console\.(log|error)\(/, "must not log tokens or bodies");
assert.doesNotMatch(source, /12193743-|SBX-3086EB92|SW-54A2B142/, "no hard-coded candidate identifiers");

const js = stripTypeScriptTypes(source.replace(/^import "jsr:[^"]+";\n/m, ""));
const dir = mkdtempSync(join(tmpdir(), "sbx-exc-edge-"));
const file = join(dir, "index.mjs");
writeFileSync(file, js);

const ENV = {
  SUPABASE_URL: "https://xfrxvpzmderenmudegqt.supabase.co",
  SUPABASE_ANON_KEY: "anon-test-key",
  SUPABASE_SERVICE_ROLE_KEY: "service-test-key",
  WOMPI_PRIVATE_KEY_TEST: "prv_test_synthetic",
};
let env = { ...ENV };
globalThis.Deno = { env: { get: (k) => env[k] } };
const { handler } = await import(pathToFileURL(file).href);

const ADMIN = "0b0a0c0d-0000-4000-8000-000000000001";
const TX = "SBXTX-SYNTH-1";
const REF = "SBX-" + "A".repeat(32);
const PRIVATE_ADMIN_ORIGINS = ["http://localhost:4180", "http://127.0.0.1:4180"];
let calls;
let wompi;
let isAdmin;
let rpcResult;
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  calls.push({ url, method: init.method ?? "GET", headers: init.headers, body: init.body });
  const res = (status, data) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  if (url.endsWith("/auth/v1/user")) return res(200, { id: ADMIN });
  if (url.endsWith("/rest/v1/rpc/is_store_admin")) return res(200, isAdmin);
  if (url.startsWith("https://sandbox.wompi.co/v1/transactions/")) return res(wompi.status, wompi.body);
  if (url.endsWith("/rest/v1/rpc/recover_storefront_wompi_exceptional_approved_sandbox")) return res(200, rpcResult);
  throw new Error("unexpected fetch " + url);
};
function reset() {
  calls = []; env = { ...ENV }; isAdmin = true;
  wompi = { status: 200, body: { data: { id: TX, reference: "SW-" + "B".repeat(32), amount_in_cents: 600000, currency: "COP", status: "APPROVED",
    created_at: "2026-11-16T18:18:00.000Z", finalized_at: "2026-11-16T18:18:30.000Z", customer_email: "pii@example.com",
    payment_method: { extra: { name: "PII" } } } } };
  rpcResult = { success: true, code: "SBX_EXC_RECOVERED", already_processed: false, inventory_processed: true };
}
const req = (body, { origin = "https://sirevya.com.co", auth = "Bearer " + "t".repeat(40), method = "POST" } = {}) =>
  new Request("https://edge.local/fn", { method, headers: { origin, authorization: auth, "content-type": "application/json" },
    body: method === "POST" ? JSON.stringify(body) : undefined });
const okBody = { transaction_id: TX, order_reference: REF, confirm_exceptional_recovery: true };
let r;

// 0. CORS preflight: exact Sandbox origins are allowed; arbitrary origins stay denied.
for (const origin of ["https://sirevya.com.co", "https://8765-iruz6enbbvbz3yret8sx2-a320424f.us3.manus.computer", ...PRIVATE_ADMIN_ORIGINS]) {
  reset();
  r = await handler(new Request("https://edge.local/fn", { method: "OPTIONS", headers: {
    origin, "access-control-request-method": "POST", "access-control-request-headers": "authorization, apikey, content-type, x-client-info",
  } }));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), origin);
  assert.equal(r.headers.get("Access-Control-Allow-Methods"), "POST, OPTIONS");
  assert.equal(calls.length, 0, "preflight must not call Supabase, Wompi or recovery RPC");
}
reset();
r = await handler(new Request("https://edge.local/fn", { method: "OPTIONS", headers: {
  origin: "https://evil.example", "access-control-request-method": "POST",
} }));
assert.equal(r.status, 403);
assert.equal(r.headers.get("Access-Control-Allow-Origin"), null);
assert.equal(calls.length, 0, "rejected preflight must have no side effects");
for (const origin of ["http://localhost:4181", "http://127.0.0.1:4181"]) {
  reset();
  r = await handler(new Request("https://edge.local/fn", { method: "OPTIONS", headers: { origin } }));
  assert.equal(r.status, 403);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal(calls.length, 0, "unlisted loopback ports must remain denied");
}

// 1. Happy path: GET by ID to Wompi Sandbox, sanitised evidence to the RPC.
reset();
r = await handler(req(okBody));
assert.equal(r.status, 200);
let out = await r.json();
assert.equal(out.code, "SBX_EXC_RECOVERED");
const wompiCall = calls.find((c) => c.url.startsWith("https://sandbox.wompi.co/"));
assert.equal(wompiCall.url, "https://sandbox.wompi.co/v1/transactions/" + TX);
assert.equal(wompiCall.method, "GET");
assert.equal(wompiCall.headers.Authorization, "Bearer prv_test_synthetic");
const rpcCall = calls.find((c) => c.url.includes("recover_storefront_wompi_exceptional_approved_sandbox"));
const sent = JSON.parse(rpcCall.body);
assert.deepEqual(Object.keys(sent).sort(), ["p_admin_user_id", "p_order_reference", "p_provider", "p_transaction_id"]);
assert.equal(sent.p_admin_user_id, ADMIN);
assert.equal(sent.p_provider.environment, "test");
assert.equal(sent.p_provider.source, "WOMPI_SANDBOX_API");
assert.equal(sent.p_provider.amount_in_cents, 600000);
assert.ok(!("customer_email" in sent.p_provider) && !("payment_method" in sent.p_provider), "no PII forwarded");
assert.ok(!JSON.stringify(out).includes("prv_test"), "key never echoed");
assert.ok(calls.indexOf(wompiCall) < calls.indexOf(rpcCall), "provider read happens before RPC");
for (const origin of PRIVATE_ADMIN_ORIGINS) {
  reset();
  r = await handler(req(okBody, { origin }));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), origin);
  assert.ok(calls.some((c) => c.url.startsWith("https://sandbox.wompi.co/")));
  assert.ok(calls.some((c) => c.url.includes("recover_storefront_wompi_exceptional_approved_sandbox")));
}

// 2. Wrong origin, missing session, non-admin, bad body, non-test key, wrong project: no Wompi call, no RPC.
const noSideEffects = () => assert.ok(!calls.some((c) => c.url.includes("wompi.co") || c.url.includes("recover_storefront")));
reset(); r = await handler(req(okBody, { origin: "https://evil.example" })); assert.equal(r.status, 403); noSideEffects();
reset(); r = await handler(req(okBody, { auth: "" })); assert.equal(r.status, 401); noSideEffects();
reset(); isAdmin = false; r = await handler(req(okBody)); assert.equal(r.status, 403); noSideEffects();
for (const bad of [{ ...okBody, confirm_exceptional_recovery: false }, { transaction_id: TX, order_reference: REF },
  { ...okBody, extra: 1 }, { ...okBody, transaction_id: "../x" }, { ...okBody, order_reference: "PEDIDO-1" }]) {
  reset(); r = await handler(req(bad)); assert.equal(r.status, 400); noSideEffects();
}
reset(); env.WOMPI_PRIVATE_KEY_TEST = "prv_prod_x"; r = await handler(req(okBody)); assert.equal(r.status, 503); noSideEffects();
reset(); env.SUPABASE_URL = "https://hnlbbtnfmbnbkcgegufa.supabase.co"; r = await handler(req(okBody)); assert.equal(r.status, 503); noSideEffects();
reset(); r = await handler(req(okBody, { method: "GET" })); assert.equal(r.status, 405); noSideEffects();

// 3. Provider 404 / mismatched id: fail closed without RPC (absence of a webhook or transaction is not a decline).
reset(); wompi = { status: 404, body: { error: { type: "NOT_FOUND_ERROR" } } };
r = await handler(req(okBody)); assert.equal(r.status, 409); out = await r.json();
assert.equal(out.code, "SBX_EXC_PROVIDER_READ_FAILED"); assert.ok(!calls.some((c) => c.url.includes("recover_storefront")));
reset(); wompi.body.data.id = "OTHER"; r = await handler(req(okBody)); assert.equal(r.status, 409);
assert.ok(!calls.some((c) => c.url.includes("recover_storefront")));

// 4. Non-APPROVED provider status is forwarded verbatim so SQL rejects it; RPC codes are whitelisted.
reset(); wompi.body.data.status = "DECLINED"; rpcResult = { success: false, code: "SBX_EXC_PROVIDER_NOT_APPROVED" };
r = await handler(req(okBody)); assert.equal(r.status, 409); out = await r.json();
assert.equal(out.code, "SBX_EXC_PROVIDER_NOT_APPROVED"); assert.equal(JSON.parse(calls.at(-1).body).p_provider.status, "DECLINED");
reset(); rpcResult = { success: false, code: "<script>" }; r = await handler(req(okBody)); out = await r.json();
assert.equal(out.code, "SBX_EXC_RPC_FAILED");

console.log("PASS admin-wompi-exceptional-recovery-sandbox: admin-only, Sandbox project/key, GET-by-ID to Wompi Sandbox before RPC, sanitised evidence, fail-closed on 404/mismatch, no Production endpoints, no hard-coded IDs.");
