import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { stripTypeScriptTypes } from "node:module";

const [nodeMajor, nodeMinor] = process.versions.node.split(".").map(Number);
if (nodeMajor < 22 || (nodeMajor === 22 && nodeMinor < 6)) {
  console.log("SKIP Wompi Sandbox manual-recovery CORS: Node 22.6+ is required for built-in TypeScript stripping.");
  process.exit(0);
}

const source = readFileSync(new URL("../supabase/functions/admin-wompi-sandbox-recovery/index.ts", import.meta.url), "utf8");
assert.match(source, /"http:\/\/localhost:4180"/);
assert.match(source, /"http:\/\/127\.0\.0\.1:4180"/);
assert.match(source, /ALLOWED_ORIGINS = new Set\(\[/);

const dir = mkdtempSync(join(tmpdir(), "wompi-manual-cors-"));
const file = join(dir, "index.mjs");
writeFileSync(file, stripTypeScriptTypes(source));
globalThis.Deno = { env: { get: () => "" } };
let outboundCalls = 0;
globalThis.fetch = async () => {
  outboundCalls += 1;
  throw new Error("preflight must not call an upstream service");
};
const { handler } = await import(pathToFileURL(file).href);

const allowedOrigins = [
  "https://sirevya.com.co",
  "https://8765-iruz6enbbvbz3yret8sx2-a320424f.us3.manus.computer",
  "http://localhost:4180",
  "http://127.0.0.1:4180",
];
for (const origin of allowedOrigins) {
  const response = await handler(new Request("https://edge.local/manual", { method: "OPTIONS", headers: { origin } }));
  assert.equal(response.status, 200, `${origin}: preflight is allowed`);
  assert.equal(response.headers.get("access-control-allow-origin"), origin);
  assert.equal(response.headers.get("access-control-allow-methods"), "POST, OPTIONS");
  assert.equal(outboundCalls, 0, "preflight must not contact Supabase or Wompi");
}

for (const origin of ["http://localhost:4181", "http://127.0.0.1:4181", "https://hnlbbtnfmbnbkcgegufa.supabase.co", "null"]) {
  const response = await handler(new Request("https://edge.local/manual", { method: "OPTIONS", headers: { origin } }));
  assert.equal(response.status, 403, `${origin}: unlisted origin is denied`);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  assert.equal(outboundCalls, 0, "denied preflight must have no side effects");
}

const absentOrigin = await handler(new Request("https://edge.local/manual", { method: "OPTIONS" }));
assert.equal(absentOrigin.status, 403);
assert.equal(absentOrigin.headers.get("access-control-allow-origin"), null);
assert.equal(outboundCalls, 0);

console.log("PASS Wompi Sandbox manual-recovery CORS: exact private loopback origins accepted; adjacent ports and Production project denied; OPTIONS has no upstream effects.");
