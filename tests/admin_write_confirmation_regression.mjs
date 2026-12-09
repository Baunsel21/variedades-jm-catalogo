import assert from 'node:assert/strict';
import fs from 'node:fs';
import { patchPrivateSandboxAdminWriteConfirmations } from '../scripts/private_sandbox_admin_write_confirmation_patch.mjs';

const rootAdmin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const privateAdmin = patchPrivateSandboxAdminWriteConfirmations(rootAdmin);

const cases = [
  {
    label: 'client insert',
    original: 'const {error}=await sb.from("clients").insert({name:n,phone:$("cTelefono").value.trim(),note:$("cNota").value.trim()});',
    patched: '.from("clients").insert({name:n,phone:$("cTelefono").value.trim(),note:$("cNota").value.trim()}).select("id").single()',
    guard: 'if(!savedClient?.id)',
    success: 'toast("Cliente guardado")'
  },
  {
    label: 'supplier insert',
    original: 'const {error}=await sb.from("suppliers").insert({user_id:user.id,name,phone:$("prTelefono").value.trim(),contact:$("prContacto").value.trim(),note:$("prNota").value.trim()});',
    patched: '.from("suppliers").insert({user_id:user.id,name,phone:$("prTelefono").value.trim(),contact:$("prContacto").value.trim(),note:$("prNota").value.trim()}).select("id").single()',
    guard: 'if(!savedSupplier?.id)',
    success: 'toast("Proveedor guardado")'
  },
  {
    label: 'supplier delete',
    original: 'const {error}=await sb.from("suppliers").delete().eq("id",id);',
    patched: '.from("suppliers").delete().eq("id",id).select("id").maybeSingle()',
    guard: 'if(!deletedSupplier?.id)',
    success: 'toast("Proveedor eliminado")'
  },
  {
    label: 'expense delete',
    original: 'const {error}=await sb.from("expenses").delete().eq("id",id);',
    patched: '.from("expenses").delete().eq("id",id).select("id").maybeSingle()',
    guard: 'if(!deletedExpense?.id)',
    success: 'toast("Gasto eliminado")'
  }
];

for (const test of cases) {
  assert.ok(rootAdmin.includes(test.original), `baseline has the expected ${test.label} mutation`);
  assert.ok(privateAdmin.includes(test.patched), `${test.label} requests the affected row`);
  assert.ok(privateAdmin.includes(test.guard), `${test.label} blocks false success when no row is returned`);
  const guardIndex = privateAdmin.indexOf(test.guard);
  const successIndex = privateAdmin.indexOf(test.success);
  assert.ok(guardIndex >= 0 && successIndex > guardIndex, `${test.label} checks the returned row before showing success`);
}

// Editing an expense and creating one share the same builder path. Both must select
// the affected row, but use maybeSingle for filtered UPDATE and single for INSERT.
assert.ok(privateAdmin.includes('.update(payload).eq(\'id\',editingExpenseId).eq(\'user_id\',user.id).select("id").maybeSingle()'),
  'expense edit confirms an existing, owner-scoped row');
assert.ok(privateAdmin.includes('.insert({user_id:user.id,concept:payload.concept,amount:payload.amount,expense_date:payload.expense_date,category:payload.category,...(supplierId?{supplier_id:supplierId}:{})}).select("id").single()'),
  'expense create requires exactly one returned row');
assert.ok(privateAdmin.includes('if(!savedExpense?.id)'),
  'expense create/edit cannot reset the form or show success after a zero-row response');

// Photo-primary compensation is best-effort but now records a zero-row rollback as
// a visible console error instead of treating error=null as a confirmed rollback.
assert.ok(privateAdmin.includes(".update({image_url:oldPrimary}).eq('id',productId).select('id').maybeSingle()"),
  'photo rollback requests its affected row');
assert.ok(privateAdmin.includes("rollback.error||'cero filas afectadas'"),
  'photo rollback logs when the compensating update did not affect a row');

// The public/root admin file remains the unmodified source; the private builder applies
// this transformation to its generated Sandbox-only copy.
assert.ok(rootAdmin.includes('const {error}=await sb.from("clients").insert('),
  'the root admin source remains unchanged');

console.log('PASS admin_write_confirmation_regression: client/supplier/expense creates, updates and deletes require affected-row confirmation; photo compensation reports zero-row rollback; root admin source unchanged.');
