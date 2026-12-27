import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const project = 'supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations';

// MD5 values are fingerprints of the exact SQL stored in
// supabase_migrations.schema_migrations.statements at Sandbox.
// These tests are local-only: no database connection or migration execution.
const appliedSources = [
  ['20261204163529_sandbox_restore_public_coupon_settings_rpc_20261204.sql', '6007bf18123f0af893196b6c9d50f1a2'],
  ['20261204211508_sandbox_restore_public_coupon_settings_rpc.sql', '6007bf18123f0af893196b6c9d50f1a2'],
  ['20261205181721_sandbox_storefront_shipping_policy_20261205.sql', '70b638fb677b1fe491e1f4641a0815a1'],
  ['20261205210347_sandbox_realtime_public_catalog_policies_20261205.sql', '684ecb44b95a4c434cd8fad1f54a84c3'],
  ['20261209203734_sandbox_homepage_presentation_20261209.sql', '6336b4c27b0dbe2d734b6221bf6cf656'],
  ['20261209204557_sandbox_homepage_category_options_20261209.sql', '6311ead63f7a31a32d664f584d2da7d3'],
  ['20261211171135_admin_catalog_backup_restore_v1_sandbox_check.sql', '63f78672891177d60dcb5783ce53cc95'],
  ['20261211171432_admin_catalog_backup_restore_v1_final_sandbox_validation.sql', '1a96825a21c6d7835383870a29871b73'],
  ['20261213195831_remove_favorites_from_homepage_default.sql', 'ae3611cf7d715cb13cd59eba33798b01'],
  ['20261227025323_20261225010000_whatsapp_ai_inbox_outbox_base.sql', '1987b70eb817800fab037bcbcee19561'],
  ['20261227025625_20261225011000_admin_push_subscriptions_encrypted.sql', '2e72a2d336018e1bbb1fa7008c3b819b'],
  ['20261227025326_20261225012000_whatsapp_ai_handoff_dispatch.sql', '3db4284707380a9b1bf0fba90b414f03'],
  ['20261227025630_whatsapp_handoff_push_subscription_generation.sql', 'fcd2156b0e4e40f0a4491441ef5f6629'],
  ['20261227025411_20261225012500_whatsapp_sender_hash_processing_lease.sql', '84d8a40a5fde095a5c3576c9c1164d7b'],
  ['20261227025413_20261225021000_whatsapp_sender_lease_fencing.sql', 'fe4fb52641f98a78820128d4d9be5218'],
  ['20261227025636_20261226090000_whatsapp_provider_status_receipts.sql', '8053bca91bd815851a72277d0cbf1a13'],
  ['20261227025639_20261226100000_whatsapp_ai_handoff_resume.sql', 'cd983df28e15adae6c087be020c1ad16'],
  ['20261227025642_20261226110000_whatsapp_ai_human_manual_reply.sql', '81e078fab8627029b721470097001f77'],
  ['20261227025647_20261226120000_whatsapp_ai_customer_opt_out.sql', '036a064fa025e5ac3c8ebe948e503443'],
  ['20261227025650_20261226130000_whatsapp_ai_inbox_enqueue_ordering.sql', '521de5eb94cdd80ca401aa02f50c2c8a'],
  ['20261227025654_20261226140000_whatsapp_ai_handoff_admin_push.sql', '5908b61c0c7d75b0a9f2f3d94a8d2ef6'],
  ['20261227030018_whatsapp_sequence_acl_hardening.sql', '1c4c34affa80b6e29558f509efd1b790'],
  ['20261227031750_whatsapp_public_product_details_guarded.sql', '0443e4ad965534d295279d6d270301a0'],
  ['20261227031852_revoke_legacy_public_product_details_rpc.sql', 'f0b71fd486a246afa86f982428ad92ca'],
  ['20261227214214_admin_product_compare_and_swap_pos_idempotency_20261227010100.sql', '836c6b8376529af536ebab1bc1dd629d'],
  ['20261227214217_storefront_marketing_analytics_20261227040000.sql', 'daed540a0f40cd816084e21e367d2337'],
];

for (const [filename, expected] of appliedSources) {
  const file = path.join(root, project, filename);
  const actual = createHash('md5').update(readFileSync(file)).digest('hex');
  assert.equal(actual, expected, `${filename} must preserve the exact applied Sandbox SQL source.`);
}

console.log(`PASS: ${appliedSources.length} Sandbox migration files match their recorded applied SQL fingerprints; no database connection or DDL executed.`);
