import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const storefront = readFileSync(join(root, 'sandbox', 'index.html'), 'utf8');
const helperStart = storefront.indexOf('// PostgREST normally returns fewer than 1,000 rows in a single response.');
const helperEnd = storefront.indexOf('\nlet catalogInitialLoadComplete', helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, 'the shared RPC pagination helper remains present');
const helperSource = storefront.slice(helperStart, helperEnd);

const pages = [
  { data: Array.from({ length: 1000 }, (_, index) => ({ id: `item-${index}` })), error: null },
  { data: [{ id: 'item-1000' }], error: null },
  { data: [{ id: 'legacy' }], error: null },
];
const calls = [];
const sb = {
  rpc(...args) {
    const call = { args, range: null };
    calls.push(call);
    const result = pages[calls.length - 1];
    return {
      range(from, to) { call.range = [from, to]; return this; },
      then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
    };
  },
};
const context = { sb };
vm.runInNewContext(`${helperSource}\nglobalThis.fetchAllRpcRows = fetchAllRpcRows;`, context);

const rows = await context.fetchAllRpcRows('get_public_catalog_readonly', null, { get: true });
assert.equal(rows.error, null);
assert.equal(rows.data.length, 1001, 'GET catalog pagination collects every page');
assert.equal(calls.length, 2, 'a full 1,000-row page requests one more page');
assert.equal(calls[0].args[0], 'get_public_catalog_readonly');
assert.equal(JSON.stringify(calls[0].args[1]), '{}');
assert.equal(JSON.stringify(calls[0].args[2]), '{"get":true}', 'catalog request uses Supabase GET mode');
assert.deepEqual(calls.map(call => call.range), [[0, 999], [1000, 1999]], 'GET mode retains PostgREST range pagination');

const legacyRows = await context.fetchAllRpcRows('legacy_rpc');
assert.equal(legacyRows.data.length, 1);
assert.deepEqual(calls[2].args, ['legacy_rpc'], 'RPCs without explicit options preserve their previous call signature');

const catalogCalls = [...storefront.matchAll(/fetchAllRpcRows\('get_public_catalog(?:_readonly)?'/g)];
assert.equal(catalogCalls.length, 2, 'startup and inventory refresh have exactly two base catalog call sites');
assert.equal([...storefront.matchAll(/fetchAllRpcRows\('get_public_catalog_readonly',null,\{get:true\}\)/g)].length, 2,
  'both base catalog reads use the explicit read-only GET RPC');
assert.equal([...storefront.matchAll(/fetchAllRpcRows\('get_public_product_commercial_attributes',null,\{get:true\}\)/g)].length, 2,
  'commercial attributes are fetched with GET in startup and inventory refresh');
assert.doesNotMatch(storefront, /fetchAllRpcRows\('get_public_catalog',/,
  'Sandbox storefront does not fall back to the legacy volatile RPC');

console.log('PASS: Sandbox catalog reads use the GET-only RPC, keep pagination, and leave unrelated RPC transport unchanged.');
