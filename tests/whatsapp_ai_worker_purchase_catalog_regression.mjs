import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const worker = read('../supabase/functions/whatsapp-ai-worker/index.ts');
const core = read('../supabase/functions/whatsapp-ai/core.mjs');

const intentSet = worker.match(/const CATALOG_INTENTS = new Set\(\[([^\]]+)\]\);/);
assert.ok(intentSet, 'the worker must define its catalog-dependent intent set');
assert.match(intentSet[1], /['"]purchase['"]/, 'purchase must be catalog-dependent');

const needsCatalog = worker.match(/function needsCatalog\(intent: string\): boolean \{ return CATALOG_INTENTS\.has\(intent\); \}/);
assert.ok(needsCatalog, 'the worker must route catalog-dependent intents through one gate');

const catalogGate = worker.indexOf('if (needsCatalog(intent)) {');
const catalogLoader = worker.indexOf("const loadCatalog = () =>");
const catalogRpc = worker.indexOf("supabase.rpc('get_public_catalog')");
assert.ok(catalogLoader >= 0 && catalogRpc > catalogLoader,
  'the worker must expose a loader backed by the public catalog RPC');
const nextIntentBlock = worker.indexOf("if (intent === 'promotion'", catalogGate);
const catalogGateBlock = worker.slice(catalogGate, nextIntentBlock);
assert.ok(catalogGate >= 0 && catalogGateBlock.includes('const snapshot = await loadCatalog();'),
  'purchase must enter the worker gate that awaits the public catalog snapshot');
assert.match(worker, /let catalogPromise: Promise<\{ ok: boolean; rows: any\[\] \}> \| null = null;/,
  'catalog snapshot is shared for the processed event, not requested repeatedly');

assert.match(core, /return 'purchase';/, 'the conversation engine must recognize purchase requests');
assert.match(core, /if \(intent === 'purchase'\)/, 'the conversation engine must guide the customer to the official checkout');
assert.match(core, /function productUrl\(product\)/, 'product links must pass through the UUID-safe URL builder');
assert.doesNotMatch(core, /\\\\n/, 'WhatsApp product and flow-step replies must use real line breaks, not literal backslash-n sequences from double-escaped template strings');
assert.match(core, /if \(intent === 'purchase' && wordsForProductSearch\(text\)\.length === 0 && !hasAvailableLastProduct\)/,
  'a purchase without a product or valid context must ask for clarification rather than choose an arbitrary item');

console.log('PASS whatsapp_ai_worker_purchase_catalog_regression: purchase intent loads the current public catalog before product selection, canonical link generation and checkout guidance.');
