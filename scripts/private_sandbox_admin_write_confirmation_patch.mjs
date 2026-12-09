function replaceExactly(source, before, after, label, expectedCount = 1) {
  const count = source.split(before).length - 1;
  if (count !== expectedCount) {
    throw new Error(`Private Sandbox write-confirmation patch ${label}: expected ${expectedCount} source anchor(s), found ${count}`);
  }
  return source.replaceAll(before, after);
}

export function patchPrivateSandboxAdminWriteConfirmations(source) {
  let html = String(source);

  html = replaceExactly(
    html,
    'const {error}=await sb.from("clients").insert({name:n,phone:$("cTelefono").value.trim(),note:$("cNota").value.trim()});\n if(error)alert(error.message);else{$("cNombre").value="";$("cTelefono").value="";$("cNota").value="";toast("Cliente guardado");await cargarTodo()}',
    'const {data:savedClient,error}=await sb.from("clients").insert({name:n,phone:$("cTelefono").value.trim(),note:$("cNota").value.trim()}).select("id").single();\n if(error){alert(error.message);return}if(!savedClient?.id){alert("Supabase no confirmó que el cliente se guardara. El formulario se conservó.");return}$("cNombre").value="";$("cTelefono").value="";$("cNota").value="";toast("Cliente guardado");await cargarTodo()',
    'client insert must confirm one returned row'
  );

  html = replaceExactly(
    html,
    'const {error}=await sb.from("suppliers").insert({user_id:user.id,name,phone:$("prTelefono").value.trim(),contact:$("prContacto").value.trim(),note:$("prNota").value.trim()});\n if(error){alert(error.message);return}\n $("prNombre").value="";$("prTelefono").value="";$("prContacto").value="";$("prNota").value="";toast("Proveedor guardado");await cargarTodo();',
    'const {data:savedSupplier,error}=await sb.from("suppliers").insert({user_id:user.id,name,phone:$("prTelefono").value.trim(),contact:$("prContacto").value.trim(),note:$("prNota").value.trim()}).select("id").single();\n if(error){alert(error.message);return}if(!savedSupplier?.id){alert("Supabase no confirmó que el proveedor se guardara. El formulario se conservó.");return}\n $("prNombre").value="";$("prTelefono").value="";$("prContacto").value="";$("prNota").value="";toast("Proveedor guardado");await cargarTodo();',
    'supplier insert must confirm one returned row'
  );

  html = replaceExactly(
    html,
    'async function borrarProveedor(id){if(!confirm("¿Eliminar este proveedor?"))return;const {error}=await sb.from("suppliers").delete().eq("id",id);if(error)alert(error.message);else{toast("Proveedor eliminado");await cargarTodo()}}',
    'async function borrarProveedor(id){if(!confirm("¿Eliminar este proveedor?"))return;const {data:deletedSupplier,error}=await sb.from("suppliers").delete().eq("id",id).select("id").maybeSingle();if(error){alert(error.message);return}if(!deletedSupplier?.id){alert("Supabase no confirmó que el proveedor se eliminara. No se informó un borrado exitoso.");return}toast("Proveedor eliminado");await cargarTodo()}',
    'supplier delete must confirm one affected row'
  );

  html = replaceExactly(
    html,
    'const query=editingExpenseId?sb.from("expenses").update(payload).eq(\'id\',editingExpenseId).eq(\'user_id\',user.id):sb.from("expenses").insert({user_id:user.id,concept:payload.concept,amount:payload.amount,expense_date:payload.expense_date,category:payload.category,...(supplierId?{supplier_id:supplierId}:{})});\n const {error}=await query;\n if(error){alert(error.message);return}\n cancelarEdicionGasto();toast(wasEditing?"Gasto actualizado":"Gasto guardado");await cargarTodo();',
    'const query=editingExpenseId?sb.from("expenses").update(payload).eq(\'id\',editingExpenseId).eq(\'user_id\',user.id).select("id").maybeSingle():sb.from("expenses").insert({user_id:user.id,concept:payload.concept,amount:payload.amount,expense_date:payload.expense_date,category:payload.category,...(supplierId?{supplier_id:supplierId}:{})}).select("id").single();\n const {data:savedExpense,error}=await query;\n if(error){alert(error.message);return}if(!savedExpense?.id){alert("Supabase no confirmó que el gasto se guardara o actualizara. El formulario se conservó.");return}\n cancelarEdicionGasto();toast(wasEditing?"Gasto actualizado":"Gasto guardado");await cargarTodo();',
    'expense insert/update must confirm one affected row'
  );

  html = replaceExactly(
    html,
    'async function borrarGasto(id){if(!confirm("¿Eliminar este gasto?"))return;const {error}=await sb.from("expenses").delete().eq("id",id);if(error)alert(error.message);else{toast("Gasto eliminado");await cargarTodo()}}',
    'async function borrarGasto(id){if(!confirm("¿Eliminar este gasto?"))return;const {data:deletedExpense,error}=await sb.from("expenses").delete().eq("id",id).select("id").maybeSingle();if(error){alert(error.message);return}if(!deletedExpense?.id){alert("Supabase no confirmó que el gasto se eliminara. No se informó un borrado exitoso.");return}toast("Gasto eliminado");await cargarTodo()}',
    'expense delete must confirm one affected row'
  );

  html = replaceExactly(
    html,
    "const rollback=await sb.from('products').update({image_url:oldPrimary}).eq('id',productId);\n     if(!isEditorCurrent())return false;\n     if(rollback.error)console.error('No se pudo restaurar la foto principal tras el error de galería:',rollback.error);",
    "const rollback=await sb.from('products').update({image_url:oldPrimary}).eq('id',productId).select('id').maybeSingle();\n     if(!isEditorCurrent())return false;\n     if(rollback.error||!rollback.data?.id)console.error('No se pudo confirmar la restauración de la foto principal tras el error de galería:',rollback.error||'cero filas afectadas');",
    'photo-primary compensation must confirm its row'
  );

  return html;
}
