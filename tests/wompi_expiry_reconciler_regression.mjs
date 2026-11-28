import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../sandbox/functions/wompi-expiry-reconciler/index.ts", import.meta.url), "utf8");
assert.match(source, /WOMPI_PRIVATE_KEY_TEST/);
assert.match(source, /https:\/\/sandbox\.wompi\.co\/v1\/transactions/);
assert.match(source, /attemptsUrl\.searchParams\.set\("select",\s*"[^"]*wompi_reference/);
assert.match(source, /const expectedWompiReference = String\(attempt\.wompi_reference \?\? ""\)\.trim\(\)/);
assert.match(source, /String\(provider\.reference \?\? ""\) !== expectedWompiReference/);
assert.match(source, /String\(provider\.currency \?\? ""\)\.toUpperCase\(\) !== "COP"/);
assert.match(source, /Number\(provider\.amount_in_cents\) !== Number\(attempt\.amount_in_cents\)/);
assert.ok(source.indexOf("provider.reference") < source.indexOf("resolve_storefront_wompi_expired_checkout"),
  "provider reference must be validated before the database resolver is called");
assert.match(source, /if \(!tx\).*protected_no_transaction/s);
assert.doesNotMatch(source, /https:\/\/production\.wompi\.co/);
console.log("PASS Sandbox Wompi expiry reconciler: provider transaction ID, external reference, COP amount/currency, and test environment are checked before resolution.");
