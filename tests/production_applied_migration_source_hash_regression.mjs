import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// MD5 values were read from the exact SQL source stored in
// supabase_migrations.schema_migrations.statements for Production.
// This test checks only local migration source bytes; it never connects to Supabase.
const appliedSources = [
  ['20261214001519_public_catalog_rpc_cleanup_separation.sql', 'd4c8eb925270baa1fc788a17da2bae55'],
  ['20261213164053_revoke_anon_combo_admin_list_access.sql', 'd615e3fe363caf8ed256e3ee9474c6af'],
  ['20261112015220_20261114010000_web_order_tracking_and_change_log.sql', '462341195b26097ac5ecf5005124d450'],
  ['20261114175050_admin_suppliers_expenses.sql', 'fbfe6d3c8c8cdc78c3a6dadad1ac1e8a'],
  ['20261210131233_enable_editorial_homepage_carousel.sql', '10a2032a8643b9d669b925508a41c1fa'],
  ['20261210165616_public_catalog_readonly_seo_rpc.sql', '4634cca44809588cc75fd2cb206e94fa'],
  ['20261108012529_disable_legacy_business_reset.sql', 'd540dcaf4aa0766083d8b59741bc03c4'],
  ['20261211024733_homepage_admin_legacy_contract_compat_20261211.sql', '32319875db76cd59594e60f8dea3a253'],
  ['20261224182527_reject_non_finite_admin_amounts_20261224.sql', 'ece97cd6a2ce1e022a0610d2afd49de9'],
  ['20261227025830_20261225010000_whatsapp_ai_inbox_outbox_base.sql', '1987b70eb817800fab037bcbcee19561'],
  ['20261227025833_20261225011000_admin_push_subscriptions_encrypted.sql', '2e72a2d336018e1bbb1fa7008c3b819b'],
  ['20261227025836_20261225012000_whatsapp_ai_handoff_dispatch.sql', '3db4284707380a9b1bf0fba90b414f03'],
  ['20261227025843_whatsapp_handoff_push_subscription_generation.sql', 'fcd2156b0e4e40f0a4491441ef5f6629'],
  ['20261227025846_20261225012500_whatsapp_sender_hash_processing_lease.sql', '84d8a40a5fde095a5c3576c9c1164d7b'],
  ['20261227025851_20261225021000_whatsapp_sender_lease_fencing.sql', 'fe4fb52641f98a78820128d4d9be5218'],
  ['20261227025854_20261226090000_whatsapp_provider_status_receipts.sql', '8053bca91bd815851a72277d0cbf1a13'],
  ['20261227025857_20261226100000_whatsapp_ai_handoff_resume.sql', 'cd983df28e15adae6c087be020c1ad16'],
  ['20261227025902_20261226110000_whatsapp_ai_human_manual_reply.sql', '81e078fab8627029b721470097001f77'],
  ['20261227025905_20261226120000_whatsapp_ai_customer_opt_out.sql', '036a064fa025e5ac3c8ebe948e503443'],
  ['20261227025912_20261226130000_whatsapp_ai_inbox_enqueue_ordering.sql', '521de5eb94cdd80ca401aa02f50c2c8a'],
  ['20261227025915_20261226140000_whatsapp_ai_handoff_admin_push.sql', '5908b61c0c7d75b0a9f2f3d94a8d2ef6'],
  ['20261227030016_whatsapp_sequence_acl_hardening.sql', '1c4c34affa80b6e29558f509efd1b790'],
  ['20261227031747_whatsapp_public_product_details_guarded.sql', '0443e4ad965534d295279d6d270301a0'],
  ['20261227031849_revoke_legacy_public_product_details_rpc.sql', 'f0b71fd486a246afa86f982428ad92ca'],
  ['20261229221608_20261227010100_admin_product_compare_and_swap_pos_idempotency.sql', '836c6b8376529af536ebab1bc1dd629d'],
];

for (const [filename, expected] of appliedSources) {
  const file = path.join(root, 'supabase', 'migrations', filename);
  const actual = createHash('md5').update(readFileSync(file)).digest('hex');
  assert.equal(actual, expected, `${filename} must preserve the exact applied Production SQL source.`);
}

console.log(`PASS: ${appliedSources.length} Production migration files match the remote applied SQL fingerprints; no database connection or DDL executed.`);
