import assert from 'node:assert/strict';
import fs from 'node:fs';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const source = admin.match(/async function reorderCategory\([^\n]*\)\{[\s\S]*?\n\}/)?.[0];
assert.ok(source, 'reorderCategory must exist');

const run = (globals) => {
  const context = vm.createContext(globals);
  new vm.Script(source).runInContext(context);
  return context;
};
import vm from 'node:vm';

const rows = [{ id: 10, name: 'Uno', sort_order: 100 }, { id: 20, name: 'Dos', sort_order: 200 }];
let calls = 0, saved = 0, loaded = 0, toast = 0;
let current = true;
const context = run({
  adminSessionUserId: 'A', adminAuthEpoch: 1,
  adminAuthOperationStillCurrent: () => current,
  categoryOrderSaving: false, categorias: ['Uno', 'Dos'], categoryRecords: rows,
  sb: { rpc(name, args) {
    assert.equal(name, 'admin_reorder_categories');
    assert.deepEqual(Array.from(args.p_category_ids), [20, 10]);
    calls++;
    return Promise.resolve({ data: { success: true }, error: null });
  } },
  renderCategoryManager() {}, saveCategoriesLocal() { saved++; },
  loadCategoriesFromTable: async () => { loaded++; },
  toast() {}, alert() {}, console,
});
assert.equal(await context.reorderCategory(0, 1), true);
assert.equal(calls, 1, 'must use exactly one atomic RPC');
assert.equal(saved, 1);
assert.equal(loaded, 1);

// A stale operation must stop after its RPC response and never write local state.
let resolveRpc;
const stale = run({
  adminSessionUserId: 'A', adminAuthEpoch: 2,
  adminAuthOperationStillCurrent: () => current,
  categoryOrderSaving: false, categorias: ['Uno', 'Dos'], categoryRecords: rows,
  sb: { rpc: () => new Promise(resolve => { resolveRpc = resolve; }) },
  renderCategoryManager() {}, saveCategoriesLocal() { saved++; },
  loadCategoriesFromTable: async () => { loaded++; },
  toast() {}, alert() {}, console,
});
const pending = stale.reorderCategory(0, 1);
await Promise.resolve();
current = false;
resolveRpc({ data: { success: true }, error: null });
assert.equal(await pending, false);
assert.equal(saved, 1, 'stale response must not write local state');
assert.equal(loaded, 1, 'stale response must not reload data');

console.log('PASS category_reorder_atomic_regression: one RPC, exact ordering, stale-session response ignored.');
