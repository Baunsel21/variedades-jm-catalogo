import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const [nodeMajor, nodeMinor] = process.versions.node.split(".").map(Number);
if (nodeMajor < 22 || (nodeMajor === 22 && nodeMinor < 6)) {
  console.log("SKIP Sandbox cancel-origin regression: Node 22.6+ is required for built-in TypeScript stripping.");
  process.exit(0);
}
if (process.env.SIREVYA_SANDBOX_CANCEL_ORIGIN_CHILD !== "1") {
  const child = spawnSync(process.execPath, ["--no-warnings", "--experimental-strip-types", fileURLToPath(import.meta.url), "--child"], {
    encoding: "utf8",
    env: { ...process.env, SIREVYA_SANDBOX_CANCEL_ORIGIN_CHILD: "1" },
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(child.stderr || child.stdout || `Edge child exited ${child.status}`);
  process.stdout.write(child.stdout);
  process.stderr.write(child.stderr);
  process.exit(0);
}

const projectUrl = "https://supabase.invalid";
const requestId = "00000000-0000-4000-8000-000000000001";
const reference = `SBX-${"A".repeat(32)}`;
const phoneHash = "a".repeat(64);
const privatePreviewOrigin = "https://8768-iruz6enbbvbz3yret8sx2-a320424f.us3.manus.computer";
const recentPreviewOrigin = "https://4178-ij84orp74mv6432u9rco4-6435058c.us5.manus.computer";
const fetchCalls = [];
let checkoutHandler;

globalThis.Deno = {
  env: { get: name => ({ SUPABASE_URL: projectUrl, SUPABASE_SERVICE_ROLE_KEY: "synthetic-test-key" })[name] ?? null },
  serve: handler => { checkoutHandler = handler; },
};
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  fetchCalls.push({ origin: url.origin, path: url.pathname, method: init.method || "GET", body: init.body ? JSON.parse(String(init.body)) : null });
  if (url.origin !== projectUrl || url.pathname !== "/rest/v1/rpc/cancel_storefront_wompi_checkout_request_owned") {
    throw new Error(`Unexpected non-mock request: ${url.origin}${url.pathname}`);
  }
  return new Response(JSON.stringify({ success: true, state: "cancelled", released: true, idempotent: false }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
};

await import(new URL("../supabase/functions/wompi-create-checkout-sandbox/index.ts", import.meta.url).href);
assert.equal(typeof checkoutHandler, "function", "Sandbox checkout handler must be captured");

function cancelRequest(origin) {
  return new Request("https://edge.invalid/wompi-create-checkout-sandbox", {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({
      action: "cancel_request",
      checkout_request_id: requestId,
      reference,
      customer_phone_hash: phoneHash,
      reason: "form_changed",
    }),
  });
}

const rejected = await checkoutHandler(cancelRequest("https://attacker.invalid"));
assert.equal(rejected.status, 403, "unlisted origin must stay rejected");
assert.equal((await rejected.json()).code, "WOMPI_REQUEST_CANCEL_ORIGIN_INVALID");
assert.equal(fetchCalls.length, 0, "rejected origin must not call the database RPC");

const allowed = await checkoutHandler(cancelRequest(privatePreviewOrigin));
assert.equal(allowed.status, 200, "the exact private Sandbox preview origin must be allowed");
const recentAllowed = await checkoutHandler(cancelRequest(recentPreviewOrigin));
assert.equal(recentAllowed.status, 200, "the exact recent private Sandbox preview origin must be allowed");
const result = await allowed.json();
const recentResult = await recentAllowed.json();
assert.equal(recentResult.success, true);
assert.equal(recentResult.state, "cancelled");
assert.equal(recentResult.released, true);
assert.equal(result.success, true);
assert.equal(result.state, "cancelled");
assert.equal(result.released, true);
assert.equal(fetchCalls.length, 2, "each allowed cancellation calls the mocked owned-cancel RPC once");
assert.equal(fetchCalls[0].origin, projectUrl);
assert.equal(fetchCalls[0].path, "/rest/v1/rpc/cancel_storefront_wompi_checkout_request_owned");
assert.equal(fetchCalls[0].body.p_request_id, requestId);
assert.equal(fetchCalls[0].body.p_reference, reference);
assert.equal(fetchCalls[0].body.p_customer_phone_hash, phoneHash);
assert.equal(fetchCalls[1].body.p_request_id, requestId);
assert.equal(fetchCalls[1].body.p_reference, reference);
assert.equal(fetchCalls[1].body.p_customer_phone_hash, phoneHash);
assert.equal(fetchCalls.some(call => call.origin.endsWith("wompi.co")), false, "the regression must not call Wompi");

console.log("PASS: Sandbox cancel_request accepts only the exact private preview origin and still denies unrelated origins; only the Supabase RPC mock was used.");
