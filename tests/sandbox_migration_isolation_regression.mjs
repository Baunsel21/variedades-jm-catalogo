import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const projectRef = "xfrxvpzmderenmudegqt";
const workdir = join(root, "supabase-sandbox", projectRef);
const configPath = join(workdir, "supabase", "config.toml");
const config = readFileSync(configPath, "utf8");
assert.match(config, new RegExp(`^project_id\\s*=\\s*"${projectRef}"\\s*$`, "m"));
assert.ok(!config.includes("hnlbbtnfmbnbkcgegufa"), "Sandbox config must not name Production");

const manifestPath = join(root, "tests", "fixtures", "sandbox_migration_history.manifest");
const appliedMigrations = readFileSync(manifestPath, "utf8").split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith("#"));
const pendingManifestPath = join(root, "tests", "fixtures", "sandbox_pending_migrations.manifest");
const pendingMigrations = readFileSync(pendingManifestPath, "utf8").split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith("#"));

const excludedManifestPath = join(root, "tests", "fixtures", "sandbox_excluded_applied_migrations.manifest");
const excludedMigrations = readFileSync(excludedManifestPath, "utf8").split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith("#"));
assert.equal(excludedMigrations.length, 8, "Exactly eight remote Sandbox versions are deliberately excluded from the active workdir: six protected Wompi versions and two archived one-time secret bootstrap migrations.");
const excludedVersions = excludedMigrations.map(line => line.split(/\s+/, 1)[0]);

assert.deepEqual([...excludedVersions].sort(), [
  "20261204163554",
  "20261204193515",
  "20261205043500",
  "20261205060218",
  "20261206212732",
  "20261214011150",
  "20261227032507",
  "20261227032528",
].sort(), "Only the six explicitly protected Wompi versions and two archived one-time bootstrap versions may be excluded.");
assert.equal(new Set([...appliedMigrations, ...excludedVersions]).size, appliedMigrations.length + excludedVersions.length,
  "The safe active workdir and excluded remote versions must not overlap.");
assert.equal(appliedMigrations.length + excludedVersions.length, 133,
  "The safe active workdir manifest plus explicitly excluded remote versions must account for all 133 Sandbox history rows.");
assert.equal(appliedMigrations.length, 125, "Active Sandbox workdir manifest must include the configurable homepage, section/media contract, confirmed presentation/category migrations, POS idempotency, marketing analytics, CTA style and search_path hardening sources.");
assert.ok(appliedMigrations.includes("20261204210357_sandbox_configurable_storefront_homepage.sql"), "The configurable homepage migration is applied only to Sandbox.");
assert.ok(appliedMigrations.includes("20261205033753_sandbox_homepage_video_section_order_20261204.sql"), "The applied Sandbox media/section-order contract must remain in its version history.");
assert.ok(appliedMigrations.includes("20261205052759_sandbox_homepage_video_upload_bucket_20261205.sql"), "The applied Sandbox homepage video bucket migration source must remain traceable.");
assert.ok(appliedMigrations.includes("20261207033159_sandbox_r2_image_deletion_serialization.sql"), "The applied Sandbox R2 deletion serialization migration source must remain traceable.");
assert.ok(appliedMigrations.includes("20261209203734_sandbox_homepage_presentation_20261209.sql"), "The presentation migration was applied only to Sandbox.");
assert.ok(appliedMigrations.includes("20261209204557_sandbox_homepage_category_options_20261209.sql"), "The category-options migration was applied only to Sandbox.");
assert.ok(appliedMigrations.includes("20261213064500_revoke_anon_combo_admin_list_access.sql"), "The anonymous execute grant is removed from the Sandbox admin combo RPC.");
assert.ok(appliedMigrations.includes("20261218192836_sandbox_restrict_direct_table_acl.sql"), "The table ACL migration is recorded with the exact applied Sandbox version.");
assert.ok(appliedMigrations.includes("20261204163529_sandbox_restore_public_coupon_settings_rpc_20261204.sql"), "The exact applied Sandbox migration source is preserved.");
assert.ok(appliedMigrations.includes("20261204211508_sandbox_restore_public_coupon_settings_rpc.sql"), "The exact applied Sandbox migration source is preserved.");
assert.ok(appliedMigrations.includes("20261205181721_sandbox_storefront_shipping_policy_20261205.sql"), "The exact applied Sandbox migration source is preserved.");
assert.ok(appliedMigrations.includes("20261205210347_sandbox_realtime_public_catalog_policies_20261205.sql"), "The exact applied Sandbox migration source is preserved.");
assert.ok(appliedMigrations.includes("20261211171135_admin_catalog_backup_restore_v1_sandbox_check.sql"), "The exact applied Sandbox migration source is preserved.");
assert.ok(appliedMigrations.includes("20261211171432_admin_catalog_backup_restore_v1_final_sandbox_validation.sql"), "The exact applied Sandbox migration source is preserved.");
assert.ok(appliedMigrations.includes("20261227025323_20261225010000_whatsapp_ai_inbox_outbox_base.sql"), "The exact applied WhatsApp/Push migration source is recorded in Sandbox history.");
assert.ok(appliedMigrations.includes("20261227025326_20261225012000_whatsapp_ai_handoff_dispatch.sql"), "The exact applied WhatsApp/Push migration source is recorded in Sandbox history.");
assert.ok(appliedMigrations.includes("20261227025411_20261225012500_whatsapp_sender_hash_processing_lease.sql"), "The exact applied WhatsApp/Push migration source is recorded in Sandbox history.");
assert.ok(appliedMigrations.includes("20261227025413_20261225021000_whatsapp_sender_lease_fencing.sql"), "The exact applied WhatsApp/Push migration source is recorded in Sandbox history.");
assert.ok(appliedMigrations.includes("20261227025625_20261225011000_admin_push_subscriptions_encrypted.sql"), "The exact applied WhatsApp/Push migration source is recorded in Sandbox history.");
assert.ok(appliedMigrations.includes("20261227025630_whatsapp_handoff_push_subscription_generation.sql"), "The exact applied WhatsApp/Push migration source is recorded in Sandbox history.");
assert.ok(appliedMigrations.includes("20261227025636_20261226090000_whatsapp_provider_status_receipts.sql"), "The exact applied WhatsApp/Push migration source is recorded in Sandbox history.");
assert.ok(appliedMigrations.includes("20261227025639_20261226100000_whatsapp_ai_handoff_resume.sql"), "The exact applied WhatsApp/Push migration source is recorded in Sandbox history.");
assert.ok(appliedMigrations.includes("20261227025642_20261226110000_whatsapp_ai_human_manual_reply.sql"), "The exact applied WhatsApp/Push migration source is recorded in Sandbox history.");
assert.ok(appliedMigrations.includes("20261227025647_20261226120000_whatsapp_ai_customer_opt_out.sql"), "The exact applied WhatsApp/Push migration source is recorded in Sandbox history.");
assert.ok(appliedMigrations.includes("20261227025650_20261226130000_whatsapp_ai_inbox_enqueue_ordering.sql"), "The exact applied WhatsApp/Push migration source is recorded in Sandbox history.");
assert.ok(appliedMigrations.includes("20261227025654_20261226140000_whatsapp_ai_handoff_admin_push.sql"), "The exact applied WhatsApp/Push migration source is recorded in Sandbox history.");
assert.ok(appliedMigrations.includes("20261227030018_whatsapp_sequence_acl_hardening.sql"), "The exact applied WhatsApp/Push migration source is recorded in Sandbox history.");
assert.ok(appliedMigrations.includes("20261227031750_whatsapp_public_product_details_guarded.sql"), "The guarded product-details RPC source is recorded in Sandbox history.");
assert.ok(appliedMigrations.includes("20261227031852_revoke_legacy_public_product_details_rpc.sql"), "The legacy product-details ACL hardening source is recorded in Sandbox history.");
assert.ok(appliedMigrations.includes("20261227214214_admin_product_compare_and_swap_pos_idempotency_20261227010100.sql"), "The exact applied POS idempotency source is recorded in Sandbox history.");
assert.ok(appliedMigrations.includes("20261227214217_storefront_marketing_analytics_20261227040000.sql"), "The exact applied marketing analytics source is recorded in Sandbox history.");
assert.ok(appliedMigrations.includes("20261229012433_sandbox_telegram_helpers_backfill_20261228.sql"), "The Telegram helper backfill must be recorded using its exact remote Sandbox version.");
assert.ok(appliedMigrations.includes("20261229013206_sandbox_telegram_fail_open_minimal_payload_20261229.sql"), "The Telegram fail-open migration must be recorded using its exact remote Sandbox version.");
assert.ok(appliedMigrations.includes("20261229054914_sandbox_homepage_cta_style_20261229050000.sql"), "The applied homepage CTA style migration must be recorded using its exact remote Sandbox version.");
assert.ok(appliedMigrations.includes("20261229062252_harden_sales_history_helper_search_path.sql"), "The applied Sandbox administrator search_path hardening must be recorded using its exact remote version.");
assert.equal(new Set(appliedMigrations).size, appliedMigrations.length, "Applied Sandbox history must not contain duplicate versions.");
assert.equal(new Set([...appliedMigrations, ...pendingMigrations]).size, appliedMigrations.length + pendingMigrations.length,
  "Applied and pending Sandbox migration manifests must not overlap.");

for (const line of excludedMigrations) {
  const [version, name] = line.split(/\s+/, 2);
  assert.match(version, /^\d{14}$/);
  assert.ok(name, `Excluded version ${version} must retain its remote migration name.`);
  assert.ok(!existsSync(join(workdir, "supabase", "migrations", `${version}_${name}.sql`)),
    `${version} is intentionally excluded from the active Sandbox migration workdir.`);
}
for (const archived of [
  "20261227032505_sirevya_runtime_secret_bootstrap_once.sql",
  "20261227032526_drop_sirevya_runtime_secret_bootstrap_once.sql",
]) {
  assert.ok(existsSync(join(root, "docs", "deployment", "applied-migration-sources", archived)),
    `${archived} must be preserved outside active migration discovery.`);
}

const migrationDirectory = join(workdir, "supabase", "migrations");
const actualMigrations = readdirSync(migrationDirectory).filter(name => name.endsWith(".sql")).sort();
assert.deepEqual(actualMigrations, [...appliedMigrations, ...pendingMigrations].sort(),
  "Sandbox workdir must equal the exact remote applied history plus explicitly listed local pending migrations.");

const expectedWompiMigrations = [
  "20261129015108_20261129100000_sandbox_wompi_return_state_read_rpc.sql",
  "20261129015111_20261129100100_sandbox_wompi_checkout_approved_guard.sql",
  "20261129015113_20261129100200_sandbox_wompi_terminal_retry_original_reservation.sql",
  "20261129210613_sandbox_wompi_exceptional_approved_recovery_20261129.sql",
  "20261201011707_20261201010100_sandbox_wompi_resume_same_10m_reservation.sql",
  "20261201024901_sandbox_wompi_approved_guard_projection.sql",
  "20261201055911_20261201055000_sandbox_wompi_enforce_original_600s_reservation.sql",
  "20261202061458_20261202120000_sandbox_wompi_admin_recovery_attestation.sql",
  "20261202061549_20261202120100_sandbox_wompi_ambiguous_expiry_lock_guard.sql",
  "20261202061633_20261202120200_sandbox_wompi_manual_retry_return_state.sql",
  "20261202110931_sandbox_wompi_manual_retry_preserve_original_600s_reservation.sql",
];
for (const name of expectedWompiMigrations) {
  assert.ok([...appliedMigrations, ...pendingMigrations].includes(name), `${name} must be listed in the Sandbox migration manifest`);
  assert.ok(existsSync(join(migrationDirectory, name)), `${name} must be in the isolated Sandbox workdir`);
  assert.ok(!existsSync(join(root, "supabase", "migrations", name)), `${name} must not be selectable from the Production migration directory`);
}

for (const name of [...appliedMigrations, ...pendingMigrations]) {
  assert.ok(/^\d{14}_[A-Za-z0-9_-]+\.sql$/.test(name), `Invalid Sandbox migration filename: ${name}`);
  assert.ok(existsSync(join(migrationDirectory, name)), `${name} must be in Sandbox workdir`);
}
for (const name of pendingMigrations) {
  assert.ok(!existsSync(join(root, "supabase", "migrations", name)), `${name} is Sandbox-only and must not enter Production migrations`);
}

const sandboxOnlyStandardMigrations = [
  "20261117114000_sandbox_wompi_expired_session_retry.sql",
  "20261117162000_sandbox_wompi_atomic_transaction_link.sql",
  "20261118163000_sandbox_wompi_reconciliation_ledger_upsert.sql",
  "20261119212600_sandbox_restore_wompi_reservation_10m.sql",
  "20261128190000_sandbox_wompi_expiry_reconciler_lock_read_grant.sql",
  "20261128193000_sandbox_filter_pending_wompi_orders_by_phone.sql",
  "20261128201500_sandbox_remove_one_time_wompi_recovery_helper.sql",
  "20261128230000_ignore_expired_locks_in_wompi_manual_recovery.sql",
  "20261201025000_sandbox_wompi_approved_guard_projection.sql",
];
for (const name of sandboxOnlyStandardMigrations) {
  assert.ok(!existsSync(join(root, "supabase", "migrations", name)), `${name} must not be in the standard Production migration path`);
}

for (const productionMigration of [
  "20261128192353_ignore_expired_locks_in_wompi_manual_recovery.sql",
  "20261128192534_fix_cod_coupon_original_subtotal_column.sql",
]) {
  assert.ok(existsSync(join(root, "supabase", "migrations", productionMigration)),
    `${productionMigration} must remain in the Production migration path with its applied version`);
}

const deployScript = readFileSync(join(root, "scripts", "supabase-sandbox-migrations.sh"), "utf8");
assert.match(deployScript, /EXPECTED_PROJECT_REF='xfrxvpzmderenmudegqt'/);
assert.match(deployScript, /SUPABASE_PROJECT_REF/);
assert.match(deployScript, /SIREVYA_SANDBOX_MIGRATIONS_CONFIRM/);
assert.match(deployScript, /supabase --workdir "\$WORKDIR" db push --remote="\$EXPECTED_PROJECT_REF"/);
assert.doesNotMatch(deployScript, /--include-all/);

assert.match(deployScript, /PENDING_MANIFEST=.*sandbox_pending_migrations\.manifest/,
  "The explicit Sandbox apply helper reads the pending-migration manifest.");
assert.match(deployScript, /grep -qEv.*\(#\|\$\)/,
  "The apply helper refuses bulk db push while any pending migration remains.");
assert.ok(deployScript.indexOf("PENDING_MANIFEST") < deployScript.indexOf('exec supabase'),
  "The pending-migration guard runs before the only remote db push command.");

for (const workflowPath of [
  ".github/workflows/sandbox-regressions.yml",
  ".github/workflows/wompi-sandbox-exceptional-recovery-scratch.yml",
]) {
  const workflow = readFileSync(join(root, workflowPath), "utf8");
  assert.match(workflow, /supabase-sandbox\/\*\*/m, `${workflowPath} must trigger on isolated migrations`);
}

console.log(`PASS: Sandbox manifest matches the ${appliedMigrations.length} applied plus ${pendingMigrations.length} pending migrations; all 11 Wompi Sandbox migrations are isolated from Production and the migration push script is pinned to Sandbox.`);
