import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRetiredReserveOrderHandler } from "../supabase/functions/whatsapp-reserve-order/core.mjs";

const handler = createRetiredReserveOrderHandler();

for (const method of ["GET", "POST", "PUT", "DELETE"]) {
  const request = new Request("https://example.supabase.co/functions/v1/whatsapp-reserve-order", {
    method,
    headers: {
      origin: "https://sirevya.com.co",
      "content-type": "application/json",
    },
    body: method === "GET" ? undefined : JSON.stringify({
      reference: "WA-UNTRUSTED-REQUEST",
      items: [{ id: "00000000-0000-4000-8000-000000000001", qty: 999999 }],
    }),
  });
  const response = await handler(request);
  assert.equal(response.status, 410, "Every non-preflight method must remain retired");
  assert.equal(response.headers.get("cache-control"), "no-store");
  const payload = await response.json();
  assert.equal(payload.success, false);
  assert.equal(payload.error, "WHATSAPP_RESERVATION_ENDPOINT_RETIRED");
}

const allowedPreflight = await handler(new Request(
  "https://example.supabase.co/functions/v1/whatsapp-reserve-order",
  { method: "OPTIONS", headers: { origin: "https://sirevya.com.co" } },
));
assert.equal(allowedPreflight.status, 204);
assert.equal(allowedPreflight.headers.get("access-control-allow-origin"), "https://sirevya.com.co");

const rejectedOriginPreflight = await handler(new Request(
  "https://example.supabase.co/functions/v1/whatsapp-reserve-order",
  { method: "OPTIONS", headers: { origin: "https://attacker.example" } },
));
assert.equal(rejectedOriginPreflight.status, 204);
assert.equal(rejectedOriginPreflight.headers.get("access-control-allow-origin"), null);

const index = readFileSync(new URL("../supabase/functions/whatsapp-reserve-order/index.ts", import.meta.url), "utf8");
const core = readFileSync(new URL("../supabase/functions/whatsapp-reserve-order/core.mjs", import.meta.url), "utf8");
assert.match(index, /createRetiredReserveOrderHandler/);
assert.doesNotMatch(index + core, /SUPABASE_SERVICE_ROLE_KEY|SUPABASE_SECRET_KEYS|reserve_whatsapp_inventory|fetch\s*\(|Deno\.env/i);
assert.doesNotMatch(core, /Access-Control-Allow-Origin["']?\s*:\s*["']\*["']/i);

console.log("PASS: Legacy public WhatsApp inventory-reservation endpoint is retired; no stock, reservation, or service-role mutation path remains.");
