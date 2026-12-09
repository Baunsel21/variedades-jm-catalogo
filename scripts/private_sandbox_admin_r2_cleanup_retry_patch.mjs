function replaceExactly(source, before, after, label, expectedCount = 1) {
  const count = source.split(before).length - 1;
  if (count !== expectedCount) {
    throw new Error(`Private Sandbox R2 retry patch ${label}: expected ${expectedCount} source anchor(s), found ${count}`);
  }
  return source.replaceAll(before, after);
}

export function patchPrivateSandboxR2CleanupRetry(source) {
  let html = String(source);

  const helpers = `
const SIREVYA_PENDING_R2_PRODUCT_CLEANUP_KEY = 'sirevya_pending_r2_product_cleanup_v1';
let sirevyaPendingR2CleanupRetrySession = '';
function readPendingR2ProductCleanups() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SIREVYA_PENDING_R2_PRODUCT_CLEANUP_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter(row => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(row?.productId || ''))) : [];
  } catch (_) { return []; }
}
function writePendingR2ProductCleanups(rows) {
  try {
    const safeRows = (Array.isArray(rows) ? rows : []).filter(row => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(row?.productId || '')));
    localStorage.setItem(SIREVYA_PENDING_R2_PRODUCT_CLEANUP_KEY, JSON.stringify(safeRows));
    return true;
  } catch (error) {
    console.warn('No se pudo guardar la cola local de limpieza R2:', error);
    return false;
  }
}
function queuePendingR2ProductCleanup(productId, productName = '') {
  const id = String(productId || '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return false;
  const rows = readPendingR2ProductCleanups().filter(row => String(row.productId) !== id);
  rows.push({ productId: id, productName: String(productName || '').slice(0, 120), queuedAt: Date.now(), lastAttemptAt: Date.now(), attempts: 0, lastError: '' });
  return writePendingR2ProductCleanups(rows);
}
function removePendingR2ProductCleanup(productId) {
  const id = String(productId || '');
  return writePendingR2ProductCleanups(readPendingR2ProductCleanups().filter(row => String(row.productId) !== id));
}
function updatePendingR2ProductCleanup(productId, error) {
  const id = String(productId || '');
  const rows = readPendingR2ProductCleanups();
  const row = rows.find(item => String(item.productId) === id);
  if (!row) return false;
  row.lastAttemptAt = Date.now();
  row.attempts = Math.max(0, Number(row.attempts) || 0) + 1;
  row.lastError = String(error?.message || error || 'R2 cleanup did not confirm completion').slice(0, 400);
  return writePendingR2ProductCleanups(rows);
}
async function retryPendingR2ProductCleanups(isCurrent = () => true) {
  if (typeof deleteProductImagesFromR2 !== 'function' || !isCurrent()) return false;
  const rows = readPendingR2ProductCleanups();
  if (!rows.length) return true;
  const retryDelayMs = 10 * 60 * 1000;
  if (!rows.some(row => Date.now() - Math.max(0, Number(row.lastAttemptAt) || 0) >= retryDelayMs)) return false;
  const sessionKey = String(adminSessionUserId || '') + ':' + String(adminAuthEpoch);
  if (!sessionKey || sessionKey === ':' || sirevyaPendingR2CleanupRetrySession === sessionKey) return false;
  sirevyaPendingR2CleanupRetrySession = sessionKey;
  let completed = 0, waiting = 0;
  for (const row of rows) {
    if (!isCurrent()) return false;
    if (Date.now() - Math.max(0, Number(row.lastAttemptAt) || 0) < retryDelayMs) { waiting += 1; continue; }
    try {
      const result = await deleteProductImagesFromR2(row.productId, isCurrent);
      if (!isCurrent()) return false;
      if (result?.ok === true && (!Array.isArray(result.pending) || result.pending.length === 0)) {
        const removed = removePendingR2ProductCleanup(row.productId);
        if (removed) {
          completed += 1;
        } else {
          waiting += 1;
          console.warn('R2 confirmó la limpieza, pero no se pudo retirar la tarea local de reintento; se conserva para otra sesión:', row.productId);
        }
      } else {
        updatePendingR2ProductCleanup(row.productId, result?.pending?.[0]?.error || 'R2 no confirmó la limpieza completa');
        waiting += 1;
      }
    } catch (error) {
      if (!isCurrent()) return false;
      updatePendingR2ProductCleanup(row.productId, error);
      waiting += 1;
      console.warn('Continúa pendiente la limpieza R2 del producto eliminado:', row.productId, error);
    }
  }
  if (completed) toast(\`Se completó la limpieza R2 de \${completed} producto(s) eliminado(s).\`);
  if (waiting) console.info('Hay limpiezas R2 pendientes; se reintentará en una próxima sesión administrativa.', waiting);
  return waiting === 0;
}
`;

  html = replaceExactly(
    html,
    'async function borrarProducto(id){',
    helpers + '\nasync function borrarProducto(id){',
    'insert persisted cleanup retry helpers'
  );

  html = replaceExactly(
    html,
    'if(!response?.success){alert(response?.message||\'No se pudo eliminar el producto.\');return}\n // Reflejar la eliminación en la interfaz y notificar las otras pestañas antes',
    'if(!response?.success){alert(response?.message||\'No se pudo eliminar el producto.\');return}\n // Persist a same-device retry task before starting the non-transactional R2 cleanup.\n // The Worker performs the authoritative reference/lease checks again on every retry.\n const cleanupTaskSaved=queuePendingR2ProductCleanup(productId,p.name);\n if(!cleanupTaskSaved)console.warn(\'No se pudo guardar una tarea local de reintento R2 para el producto eliminado:\',productId);\n // Reflejar la eliminación en la interfaz y notificar las otras pestañas antes',
    'queue cleanup after confirmed database delete'
  );

  html = replaceExactly(
    html,
    'void deleteProductImagesFromR2(id,isCurrent).then(deleted=>{\n   if(!isCurrent())return;\n   const count=Number(deleted?.deleted)||0;\n   if(count)console.info(\'Fotos físicas de R2 eliminadas:\',count);\n }).catch(cleanupError=>{\n   if(!isCurrent())return;\n   console.warn("El producto se borró de la base, pero no se pudieron limpiar sus fotos de R2:",cleanupError);\n   toast("El producto se eliminó, pero algunas fotos antiguas pueden seguir en R2.");\n });',
    'void deleteProductImagesFromR2(id,isCurrent).then(deleted=>{\n   if(!isCurrent())return;\n   const count=Number(deleted?.deleted)||0;\n   if(deleted?.ok===true&&(!Array.isArray(deleted.pending)||deleted.pending.length===0))removePendingR2ProductCleanup(id);\n   else{const retrySaved=updatePendingR2ProductCleanup(id,deleted?.pending?.[0]?.error||\'R2 no confirmó la limpieza completa\');if(!retrySaved)toast(\'El producto se eliminó, pero no se pudo guardar la tarea de reintento R2 en este navegador. Conserva esta advertencia para soporte.\');else toast(\'El producto se eliminó. La limpieza R2 quedó en cola para el siguiente acceso administrativo.\')}\n   if(count)console.info(\'Fotos físicas de R2 eliminadas:\',count);\n }).catch(cleanupError=>{\n   if(!isCurrent())return;\n   const retrySaved=updatePendingR2ProductCleanup(id,cleanupError);\n   console.warn("El producto se borró de la base, pero no se pudieron limpiar sus fotos de R2:",cleanupError);\n   if(!retrySaved)toast("El producto se eliminó, pero no se pudo guardar la tarea de reintento R2 en este navegador. Conserva esta advertencia para soporte.");else toast("El producto se eliminó. La limpieza R2 quedó en cola para el siguiente acceso administrativo.");\n });',
    'retain and retry failed product image cleanup'
  );

  html = replaceExactly(
    html,
    'try{return await loadPromise}finally{if(adminDashboardLoadPromises.get(loadKey)===loadPromise)adminDashboardLoadPromises.delete(loadKey)}',
    'try{const loaded=await loadPromise;if(loaded===true&&isCurrent())void retryPendingR2ProductCleanups(isCurrent).catch(error=>{if(isCurrent())console.warn(\'No se pudieron reintentar limpiezas R2 pendientes:\',error)});return loaded}finally{if(adminDashboardLoadPromises.get(loadKey)===loadPromise)adminDashboardLoadPromises.delete(loadKey)}',
    'retry pending R2 tasks after a successful authenticated dashboard load'
  );

  return html;
}
