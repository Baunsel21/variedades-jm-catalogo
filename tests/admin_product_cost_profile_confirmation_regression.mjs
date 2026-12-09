import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { patchPrivateSandboxProductCostConfirmation } from '../scripts/private_sandbox_admin_product_cost_confirmation_patch.mjs';

const rootAdmin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const privateAdmin = patchPrivateSandboxProductCostConfirmation(rootAdmin);

const originalRpc = "const {error}=await sb.rpc('admin_upsert_product_cost',{p_product_id:productId,p_variant_key:variant,p_purchase_cost:purchase,p_import_cost:importCost,p_other_cost:otherCost,p_effective_from:effective});";
assert.ok(rootAdmin.includes(originalRpc), 'root admin remains the unmodified source');
assert.ok(privateAdmin.includes("const {data,error}=await sb.rpc('admin_upsert_product_cost'"),
  'the private admin captures the returned cost profile');
assert.ok(privateAdmin.includes('adminCostProfileResponseMatches(savedProfile,{product_id:productId,variant_key:variant'),
  'the private admin verifies the row belongs to this product and variant');
assert.ok(privateAdmin.indexOf('adminCostProfileResponseMatches(savedProfile') <
  privateAdmin.indexOf("status.textContent='Coste histórico guardado."),
  'cost-profile success is shown only after exact response validation');
assert.ok(privateAdmin.includes('Supabase no confirmó el registro exacto del coste histórico'),
  'missing or inconsistent response does not produce a false success');

const start = privateAdmin.indexOf('function adminCostProfileResponseMatches(');
assert.notEqual(start, -1);
const open = privateAdmin.indexOf('{', start);
let depth = 0, end = -1;
for (let i = open; i < privateAdmin.length; i += 1) {
  if (privateAdmin[i] === '{') depth += 1;
  if (privateAdmin[i] === '}') { depth -= 1; if (depth === 0) { end = i + 1; break; } }
}
assert.ok(end > open);
const helper = privateAdmin.slice(start, end);
const context = vm.createContext({});
const matches = vm.runInContext(helper + '\nadminCostProfileResponseMatches', context);

const expected = {
  product_id: '123e4567-e89b-42d3-a456-426614174000',
  variant_key: 'negro|m',
  purchase_cost: 25000,
  import_cost: 3000,
  other_cost: 500,
  effective_from: '2026-12-09'
};
const saved = {
  ...expected,
  id: '223e4567-e89b-42d3-a456-426614174000',
  user_id: '323e4567-e89b-42d3-a456-426614174000',
  purchase_cost: '25000',
  import_cost: '3000.00',
  other_cost: '500',
  created_at: '2026-12-09T02:00:00Z',
  updated_at: '2026-12-09T02:00:00Z'
};
assert.equal(matches(saved, expected), true, 'a matching persisted database row is accepted');
assert.equal(matches(null, expected), false, 'null response is not reported as saved');
assert.equal(matches([], expected), false, 'empty response is not reported as saved');
assert.equal(matches({ ...saved, product_id: '423e4567-e89b-42d3-a456-426614174000' }, expected), false);
assert.equal(matches({ ...saved, variant_key: 'azul|m' }, expected), false);
assert.equal(matches({ ...saved, purchase_cost: 0 }, expected), false);
assert.equal(matches({ ...saved, effective_from: '2026-12-10' }, expected), false);

console.log('PASS admin_product_cost_profile_confirmation_regression: returned row, product/variant identity, all costs and effective date are confirmed before success; root admin unchanged.');
