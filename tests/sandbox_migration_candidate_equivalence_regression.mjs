import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const workdir = join(root, "supabase-sandbox", "xfrxvpzmderenmudegqt", "supabase", "migrations");
const readLines = relative => readFileSync(join(root, relative), "utf8")
  .split(/\r?\n/)
  .map(line => line.trim())
  .filter(line => line && !line.startsWith("#"));
const applied = readLines("tests/fixtures/sandbox_migration_history.manifest");
const pending = readLines("tests/fixtures/sandbox_pending_migrations.manifest");
const excluded = readLines("tests/fixtures/sandbox_excluded_applied_migrations.manifest");
const equivalences = readLines("tests/fixtures/sandbox_migration_candidate_equivalences.manifest")
  .map(line => line.split("|"));

assert.equal(equivalences.length, 6, "The candidate equivalence snapshot must cover every pending Sandbox candidate.");
assert.equal(pending.length, 6, "Only the five historical Sandbox candidates plus the new homepage CTA style migration remain pending after the individually approved Telegram helper backfill.");
assert.ok(applied.some(line => line.startsWith("20261229012433_") && line.includes("sandbox_telegram_helpers_backfill_20261228.sql")), "The Telegram helper backfill must be recorded at its exact applied remote version.");
assert.ok(applied.some(line => line.startsWith("20261229013206_") && line.includes("sandbox_telegram_fail_open_minimal_payload_20261229.sql")), "The Telegram fail-open migration must be recorded at its exact applied remote version.");
assert.ok(!pending.includes("20261228190000_sandbox_telegram_notification_helpers_backfill_20261228.sql"), "The already-applied Telegram helper migration must not remain pending.");
assert.equal(new Set(pending).size, pending.length, "Pending candidate filenames must remain unique.");

const appliedVersions = new Set(applied.map(line => line.match(/^(\d{14})/)?.[1]));
const excludedVersions = new Set(excluded.map(line => line.split(/\s+/, 1)[0]));
const pendingSet = new Set(pending);

for (const [candidate, remoteCsv, status, expectedHash] of equivalences) {
  assert.ok(pendingSet.has(candidate), `Candidate must remain pending: ${candidate}`);
  const candidatePath = join(workdir, candidate);
  assert.ok(existsSync(candidatePath), `Candidate SQL source must remain present: ${candidate}`);
  const source = readFileSync(candidatePath, "utf8");
  const normalized = status.endsWith("_trimmed") ? source.trimEnd() : source;
  const actualHash = createHash("md5").update(normalized, "utf8").digest("hex");
  assert.equal(actualHash, expectedHash, `Candidate source fingerprint changed: ${candidate}`);

  const remoteVersions = remoteCsv ? remoteCsv.split(",") : [];
  if (status === "applied_duplicate_trimmed") {
    assert.equal(remoteVersions.length, 2, "The coupon duplicate must retain both observed remote aliases.");
    for (const version of remoteVersions) {
      assert.ok(appliedVersions.has(version), `Already-applied coupon alias must stay in the applied manifest: ${version}`);
      assert.ok(!excludedVersions.has(version), `Coupon alias must not be marked protected/excluded: ${version}`);
    }
  } else if (status === "excluded_wompi_trimmed" || status === "excluded_wompi_exact") {
    assert.equal(remoteVersions.length, 1, "Each protected Wompi candidate must map to exactly one excluded remote version.");
    assert.ok(excludedVersions.has(remoteVersions[0]), `Protected Wompi alias must remain excluded: ${remoteVersions[0]}`);
    assert.ok(!appliedVersions.has(remoteVersions[0]), `Protected Wompi alias must not enter the active workdir: ${remoteVersions[0]}`);
  } else if (status === "unmatched_pending" || status === "unmatched_pending_trimmed") {
    assert.equal(remoteVersions.length, 0, `Unmatched candidate must not claim a remote alias: ${candidate}`);
  } else {
    assert.fail(`Unknown candidate equivalence status: ${status}`);
  }
}

assert.equal(applied.length + excluded.length, 130,
  "The active applied manifest plus protected/archived exclusions must remain equal to the 130-row remote snapshot after the approved Telegram helper backfill.");
console.log("PASS sandbox_migration_candidate_equivalence_regression: all six pending candidates (five historical plus the new homepage CTA style migration) remain fail-closed and the individually applied Telegram helper migration is tracked; coupon/Wompi aliases and unmatched sources are classified without replay.");
