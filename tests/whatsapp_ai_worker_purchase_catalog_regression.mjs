import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const worker = read('../supabase/functions/whatsapp-ai-worker/index.ts');
const core = read('../supabase/functions/whatsapp-ai/core.mjs');

assert.match(worker, /const CATALOG_INTENTS = new Set\(\[[^\]]*'purchase'[^\]]*\]\)/,
  'purchase intent must enter the same live catalog-loading path as price and availability');
assert.match(worker, /function needsCatalog\(intent: string\): boolean \{ return CATALOG_INTENTS\.has\(intent\); \}/);
assert.match(worker, /if \(needsCatalog\(intent\)\) \{/,
  'the worker must load a fresh public catalog snapshot for purchase intent');
assert.match(worker, /get_public_catalog_readonly/,
  'purchase must use the existing read-only public catalog RPC');
assert.match(core, /return 'purchase';/,
  'the deterministic conversation engine must identify purchase intent');
assert.match(core, /if \(intent === 'purchase'\)/,
  'the conversation engine must provide the safe official-checkout guidance');
assert.match(core, /function productUrl\(product\)/,
  'product responses must use the canonical UUID-validated product URL helper');
console.log('PASS whatsapp_ai_worker_purchase_catalog_regression: purchase intent loads the public catalog before selecting a product and building the official product link.');
