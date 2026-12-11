import { createCatalogBackupZip, readCatalogBackupZip, sha256Hex } from './admin_catalog_backup_archive.mjs';

const PENDING_CLEANUP_KEY = 'sirevya_catalog_r2_cleanup_pending_v1';
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);
let lastVerifiedBackup = null;
let busy = false;

const $ = id => document.getElementById(id);

function catalogSnapshotFingerprint(catalog) {
  if (!catalog || typeof catalog !== 'object' || !catalog.tables) throw new Error('CATALOG_SNAPSHOT_INVALID');
  const snapshot = JSON.parse(JSON.stringify(catalog));
  delete snapshot.exported_at;
  const sortRows = (rows, fields) => {
    if (!Array.isArray(rows)) return;
    rows.sort((a, b) => {
      for (const field of fields) {
        const av = a?.[field], bv = b?.[field];
        const result = typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av ?? '').localeCompare(String(bv ?? ''));
        if (result) return result;
      }
      return 0;
    });
  };
  sortRows(snapshot.tables.products, ['id']);
  sortRows(snapshot.tables.product_images, ['product_id', 'sort_order', 'id']);
  sortRows(snapshot.tables.categories, ['sort_order', 'id']);
  sortRows(snapshot.tables.product_cost_profiles, ['product_id', 'variant_key', 'id']);
  sortRows(snapshot.tables.product_cost_history_links, ['id']);
  sortRows(snapshot.tables.storefront_product_combos, ['priority', 'created_at', 'id']);
  sortRows(snapshot.tables.sales_product_links, ['id']);
  sortRows(snapshot.tables.inventory_reservation_links, ['id']);
  return JSON.stringify(snapshot);
}

function setStatus(message, kind) {
  const node = $('catalogArchiveStatus');
  if (!node) return;
  node.className = 'status' + (kind ? ' ' + kind : '');
  node.textContent = String(message || '');
}

function setBusy(value) {
  busy = !!value;
  for (const id of ['catalogArchiveDownloadBtn', 'catalogArchiveRestoreBtn', 'catalogArchiveClearBtn', 'catalogArchiveCleanupBtn']) {
    const node = $(id);
    if (node) node.disabled = busy || (id === 'catalogArchiveClearBtn' && !lastVerifiedBackup);
  }
}

function getBridge() {
  const bridge = window.sirevyaCatalogBackupBridge;
  if (!bridge || typeof bridge.getClient !== 'function' || typeof bridge.getContext !== 'function') {
    throw new Error('El administrador todavía no está listo. Recarga el panel e inténtalo de nuevo.');
  }
  const client = bridge.getClient();
  const context = bridge.getContext();
  if (!client || !context?.userId || !context?.projectRef || !context?.workerUrl) {
    throw new Error('Inicia sesión nuevamente como administrador para usar el respaldo del catálogo.');
  }
  return { bridge, client, context };
}

async function getAuthorizedContext() {
  const state = getBridge();
  const { data, error } = await state.client.auth.getSession();
  if (error) throw error;
  const session = data?.session;
  if (!session?.access_token || String(session.user?.id || '') !== String(state.context.userId)) {
    throw new Error('La sesión cambió o venció. Inicia sesión nuevamente antes de continuar.');
  }
  if (!state.bridge.isCurrent(state.context.userId, state.context.authEpoch)) {
    throw new Error('La sesión administrativa cambió. Vuelve a entrar al panel.');
  }
  return { ...state, session };
}

function assertCurrent(state) {
  if (!state.bridge.isCurrent(state.context.userId, state.context.authEpoch)) {
    throw new Error('La sesión administrativa cambió durante la operación. No se continuará.');
  }
}

function normalizeImageKey(value, workerUrl) {
  const original = String(value || '').trim();
  if (!original) return '';
  let path = original;
  if (/^https?:\/\//i.test(path)) {
    let parsed;
    try { parsed = new URL(path); } catch { throw new Error('Una fotografía tiene una dirección no válida: ' + original); }
    const expectedHost = new URL(workerUrl).hostname;
    if (parsed.hostname !== expectedHost) {
      throw new Error('El respaldo encontró una fotografía externa que no puede incluirse de forma autónoma: ' + original);
    }
    path = parsed.pathname;
  }
  path = path.split(/[?#]/)[0].replace(/^\/+/, '');
  try { path = path.split('/').map(part => decodeURIComponent(part)).join('/'); } catch {}
  if (path.startsWith('product-images/')) path = path.slice('product-images/'.length);
  if (!path.startsWith('products/') || path.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('La ruta de una fotografía no pertenece al almacenamiento de productos: ' + original);
  }
  return path;
}

export function collectCatalogImageKeys(catalog, workerUrl) {
  const keys = new Set();
  const add = value => {
    if (value == null || String(value).trim() === '') return;
    const key = normalizeImageKey(value, workerUrl);
    if (key) keys.add(key);
  };
  const products = catalog?.tables?.products;
  const gallery = catalog?.tables?.product_images;
  if (!Array.isArray(products) || !Array.isArray(gallery)) {
    throw new Error('El respaldo no contiene las tablas completas de productos y galerías.');
  }
  for (const product of products) {
    add(product?.image_url);
    add(product?.size_guide_image);
    const visit = value => {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) {
        value.forEach(visit);
        return;
      }
      for (const field of ['image_path', 'image_url', 'photo_path', 'photo_url']) {
        if (typeof value[field] === 'string' && value[field].trim()) add(value[field]);
      }
      Object.values(value).forEach(visit);
    };
    visit(product?.variants);
  }
  for (const row of gallery) add(row?.image_path);
  return [...keys].sort();
}

async function mapLimit(items, limit, task) {
  const output = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      output[index] = await task(items[index], index);
    }
  });
  await Promise.all(workers);
  return output;
}

function workerObjectUrl(state, key) {
  return state.bridge.objectUrl(key);
}

async function fetchArchiveImage(state, key) {
  assertCurrent(state);
  const response = await fetch(workerObjectUrl(state, key), { cache: 'no-store' });
  assertCurrent(state);
  if (!response.ok) throw new Error('No se pudo descargar la fotografía ' + key + ' (HTTP ' + response.status + ').');
  const bytes = new Uint8Array(await response.arrayBuffer());
  assertCurrent(state);
  if (!bytes.byteLength) throw new Error('La fotografía está vacía: ' + key);
  const contentType = String(response.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.has(contentType)) {
    throw new Error('El almacenamiento devolvió un formato de imagen no admitido para ' + key + ': ' + contentType);
  }
  return { key, bytes, contentType };
}

function downloadBlob(blob, filename) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
}

function timestampForFilename() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

export async function downloadCatalogArchive(event) {
  event?.preventDefault?.();
  if (busy) return false;
  setBusy(true);
  setStatus('Preparando respaldo: leyendo el catálogo y sus relaciones…');
  try {
    const state = await getAuthorizedContext();
    const response = await state.client.rpc('admin_catalog_export_v1');
    assertCurrent(state);
    if (response.error) throw response.error;
    const catalog = Array.isArray(response.data) ? response.data[0] : response.data;
    if (!catalog || catalog.format !== 'sirevya-catalog-backup' || catalog.version !== 1 ||
        String(catalog.owner_id || '') !== String(state.context.userId)) {
      throw new Error('Supabase no devolvió un respaldo válido para esta cuenta administradora.');
    }

    const keys = collectCatalogImageKeys(catalog, state.context.workerUrl);
    // A product without photos is valid; the archive still contains every product row.
    // Every referenced photo is independently checked against the manifest below.
    setStatus('Descargando y verificando ' + keys.length + ' fotografías originales…');
    const images = await mapLimit(keys, 3, async (key, index) => {
      const image = await fetchArchiveImage(state, key);
      setStatus('Descargando fotografías: ' + (index + 1) + ' de ' + keys.length + '…');
      return image;
    });

    const zip = await createCatalogBackupZip({
      catalog,
      projectRef: state.context.projectRef,
      images
    });
    const verified = await readCatalogBackupZip(zip, state.context.projectRef);
    assertCurrent(state);
    if (verified.manifest.owner_id !== state.context.userId ||
        verified.manifest.product_count !== catalog.tables.products.length ||
        verified.manifest.image_count !== keys.length) {
      throw new Error('La verificación del ZIP no coincide con el catálogo original. No se habilitó el vaciado.');
    }

    const filename = 'sirevya-respaldo-catalogo-' + timestampForFilename() + '.zip';
    downloadBlob(zip, filename);
    lastVerifiedBackup = {
      ownerId: state.context.userId,
      projectRef: state.context.projectRef,
      productCount: catalog.tables.products.length,
      productIds: catalog.tables.products.map(row => String(row.id)),
      catalogSnapshot: catalog,
      catalogFingerprint: catalogSnapshotFingerprint(catalog),
      imageKeys: keys,
      imageManifest: verified.manifest.images.map(item => ({
        key: String(item.key),
        size: Number(item.size),
        sha256: String(item.sha256)
      })),
      filename
    };
    const clear = $('catalogArchiveClearBtn');
    if (clear) clear.disabled = false;
    const counts = $('catalogArchiveCounts');
    if (counts) {
      counts.textContent = catalog.tables.products.length + ' productos · ' +
        (catalog.tables.categories || []).length + ' categorías · ' + keys.length + ' fotografías verificadas';
    }
    setStatus('Respaldo ZIP generado y verificado. Guárdalo en un lugar seguro antes de vaciar el catálogo.', 'ok');
    return true;
  } catch (error) {
    console.error('No se pudo generar el respaldo completo del catálogo:', error);
    lastVerifiedBackup = null;
    const clear = $('catalogArchiveClearBtn');
    if (clear) clear.disabled = true;
    setStatus('No se generó un respaldo completo; no se habilitó el vaciado. ' + String(error?.message || error), 'err');
    return false;
  } finally {
    setBusy(false);
  }
}

export function openCatalogRestoreFile() {
  if (busy) return;
  const input = $('catalogArchiveFile');
  if (input) {
    input.value = '';
    input.click();
  }
}

async function uploadArchiveImage(state, image, index, total) {
  const contentType = String(image.contentType || '').toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.has(contentType)) throw new Error('El ZIP contiene un formato de fotografía no permitido: ' + contentType);
  const productIds = new Set((state.restoreProductIds || []).map(String));
  const prefix = String(image.key || '').split('/')[1] || '';
  if (!String(image.key || '').startsWith('products/') || !productIds.has(prefix)) {
    throw new Error('El ZIP intenta restaurar una fotografía fuera de los productos incluidos: ' + image.key);
  }
  const url = workerObjectUrl(state, image.key);
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    assertCurrent(state);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 60000);
    try {
      const response = await fetch(url, {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ' + state.session.access_token,
          'Content-Type': contentType
        },
        body: new Blob([image.bytes], { type: contentType }),
        cache: 'no-store',
        signal: controller.signal
      });
      const body = await response.text();
      assertCurrent(state);
      if (!response.ok) {
        let message = body;
        try { const parsed = JSON.parse(body); message = parsed.message || parsed.error || body; } catch {}
        throw new Error(message || ('Cloudflare R2 rechazó ' + image.key + ' (HTTP ' + response.status + ').'));
      }
      if (body.trim()) {
        let parsed;
        try { parsed = JSON.parse(body); } catch { throw new Error('Cloudflare respondió con un formato inválido al restaurar ' + image.key + '.'); }
        if (parsed.ok === false) throw new Error(parsed.message || parsed.error || 'R2 no confirmó ' + image.key + '.');
      }
      let verified = await fetch(url, { method: 'HEAD', cache: 'no-store' });
      if (verified.status === 405 || verified.status === 501) {
        verified = await fetch(url, { headers: { Range: 'bytes=0-0' }, cache: 'no-store' });
      }
      assertCurrent(state);
      if (!verified.ok) throw new Error('R2 no confirmó la fotografía restaurada ' + image.key + ' (HTTP ' + verified.status + ').');
      return true;
    } catch (error) {
      lastError = error;
      if (attempt === 3 || !state.bridge.isCurrent(state.context.userId, state.context.authEpoch)) throw error;
      await new Promise(resolve => window.setTimeout(resolve, Math.min(1000 * (2 ** attempt), 4000)));
    } finally {
      window.clearTimeout(timeout);
    }
  }
  throw lastError || new Error('No se pudo restaurar la fotografía ' + image.key + '.');
}

export async function restoreCatalogArchive(event) {
  const file = event?.target?.files?.[0];
  if (!file || busy) return false;
  setBusy(true);
  setStatus('Validando el ZIP, el administrador y todas las fotografías…');
  try {
    const state = await getAuthorizedContext();
    const restored = await readCatalogBackupZip(file, state.context.projectRef);
    assertCurrent(state);
    if (String(restored.catalog.owner_id || '') !== String(state.context.userId)) {
      throw new Error('Este respaldo pertenece a otra cuenta administradora. No se restauró nada.');
    }
    const products = restored.catalog.tables.products;
    if (!Array.isArray(products) || !products.length) throw new Error('El archivo no contiene productos para restaurar.');
    const ids = products.map(row => String(row.id || ''));
    if (ids.some(id => !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) ||
        new Set(ids).size !== ids.length) {
      throw new Error('El ZIP contiene identificadores de productos inválidos o repetidos.');
    }

    const expectedKeys = collectCatalogImageKeys(restored.catalog, state.context.workerUrl);
    const archiveKeys = new Set(restored.images.map(image => image.key));
    const missing = expectedKeys.filter(key => !archiveKeys.has(key));
    if (missing.length) throw new Error('Al ZIP le faltan ' + missing.length + ' fotografías referenciadas por los productos. No se restauró nada.');

    const productsCheck = await state.client.from('products').select('id', { count: 'exact', head: true });
    assertCurrent(state);
    if (productsCheck.error) throw productsCheck.error;
    if (Number(productsCheck.count || 0) !== 0) {
      throw new Error('El catálogo no está vacío. Vacía primero el catálogo actual con su respaldo verificado; la restauración no sobrescribe productos.');
    }
    // Shared category-pair combo rules intentionally survive catalog clearing.
    // The restore RPC rejects only ID collisions for archived product-pair rules.

    const confirmed = window.confirm(
      'Vas a restaurar ' + products.length + ' productos y ' + restored.images.length +
      ' fotografías, junto con precios, cantidades, variantes, galerías, categorías y relaciones históricas.\n\n' +
      'Esta restauración solo funciona en esta tienda y con la misma cuenta administradora. ¿Deseas continuar?'
    );
    if (!confirmed) {
      setStatus('Restauración cancelada. No se modificó el catálogo.');
      return false;
    }

    state.restoreProductIds = ids;
    setStatus('Restaurando fotografías en el almacenamiento seguro: 0 de ' + restored.images.length + '…');
    await mapLimit(restored.images, 3, async (image, index) => {
      await uploadArchiveImage(state, image, index, restored.images.length);
      setStatus('Restaurando fotografías: ' + (index + 1) + ' de ' + restored.images.length + '…');
      return true;
    });
    assertCurrent(state);

    setStatus('Fotografías verificadas. Restaurando productos, inventario, precios y relaciones…');
    const result = await state.client.rpc('admin_catalog_restore_v1', { p_catalog: restored.catalog });
    assertCurrent(state);
    if (result.error) throw result.error;
    if (result.data?.success !== true || Number(result.data?.restored_products) !== products.length) {
      throw new Error('Supabase no confirmó la restauración completa de los productos.');
    }
    lastVerifiedBackup = null;
    const clear = $('catalogArchiveClearBtn');
    if (clear) clear.disabled = true;
    const counts = $('catalogArchiveCounts');
    if (counts) counts.textContent = Number(result.data.restored_products) + ' productos restaurados · ' +
      Number(result.data.restored_gallery_rows || 0) + ' fotos de galería · ' +
      restored.images.length + ' archivos de imagen verificados';
    await state.bridge.reloadCatalog(state.context.userId, state.context.authEpoch);
    setStatus('Restauración completada. Se recuperaron los productos, fotografías, precios, existencias, variantes, galerías, categorías y relaciones históricas.', 'ok');
    return true;
  } catch (error) {
    console.error('No se pudo restaurar el catálogo:', error);
    setStatus('No se confirmó una restauración completa. El ZIP original sigue intacto y puedes volver a intentarlo. ' + String(error?.message || error), 'err');
    return false;
  } finally {
    if (event?.target) event.target.value = '';
    setBusy(false);
  }
}

function readPendingCleanupIds() {
  try {
    const value = JSON.parse(localStorage.getItem(PENDING_CLEANUP_KEY) || '[]');
    return Array.isArray(value) ? value.map(String).filter(id => /^[0-9a-f-]{36}$/i.test(id)) : [];
  } catch { return []; }
}

function writePendingCleanupIds(ids) {
  try {
    if (ids.length) localStorage.setItem(PENDING_CLEANUP_KEY, JSON.stringify([...new Set(ids)]));
    else localStorage.removeItem(PENDING_CLEANUP_KEY);
  } catch {}
  const button = $('catalogArchiveCleanupBtn');
  if (button) button.hidden = !ids.length;
  if (button) button.disabled = busy || !ids.length;
}

async function cleanR2ProductFolders(state, productIds) {
  const remaining = [];
  let cleaned = 0;
  await mapLimit(productIds, 2, async productId => {
    try {
      assertCurrent(state);
      await state.bridge.deleteProductImages(String(productId), () =>
        state.bridge.isCurrent(state.context.userId, state.context.authEpoch)
      );
      cleaned += 1;
    } catch (error) {
      console.warn('No se pudo limpiar la carpeta R2 del producto ' + productId + ':', error);
      remaining.push(String(productId));
    }
  });
  return { cleaned, remaining };
}

export async function retryCatalogImageCleanup() {
  if (busy) return false;
  const ids = readPendingCleanupIds();
  if (!ids.length) {
    writePendingCleanupIds([]);
    return true;
  }
  setBusy(true);
  setStatus('Reintentando la limpieza de fotografías antiguas en Cloudflare R2…');
  try {
    const state = await getAuthorizedContext();
    const result = await cleanR2ProductFolders(state, ids);
    writePendingCleanupIds(result.remaining);
    if (result.remaining.length) {
      setStatus('El catálogo ya está vacío, pero quedaron ' + result.remaining.length +
        ' carpetas de fotos pendientes de limpiar. Puedes volver a intentarlo.', 'err');
      return false;
    }
    setStatus('Limpieza de fotografías antiguas completada. El ZIP descargado conserva el respaldo para restaurar.', 'ok');
    return true;
  } catch (error) {
    setStatus('No se pudo completar la limpieza de fotografías. No se modificó el respaldo local. ' + String(error?.message || error), 'err');
    return false;
  } finally {
    setBusy(false);
  }
}

export async function clearCatalogAfterBackup(event) {
  event?.preventDefault?.();
  if (busy) return false;
  setBusy(true);
  try {
    const state = await getAuthorizedContext();
    if (!lastVerifiedBackup || lastVerifiedBackup.ownerId !== state.context.userId ||
        lastVerifiedBackup.projectRef !== state.context.projectRef) {
      throw new Error('Primero descarga y verifica un respaldo ZIP completo en esta sesión.');
    }
    const snapshotResponse = await state.client.rpc('admin_catalog_export_v1');
    assertCurrent(state);
    if (snapshotResponse.error) throw snapshotResponse.error;
    const currentCatalog = Array.isArray(snapshotResponse.data) ? snapshotResponse.data[0] : snapshotResponse.data;
    if (!currentCatalog || String(currentCatalog.owner_id || '') !== String(state.context.userId) ||
        catalogSnapshotFingerprint(currentCatalog) !== lastVerifiedBackup.catalogFingerprint) {
      lastVerifiedBackup = null;
      const clear = $('catalogArchiveClearBtn');
      if (clear) clear.disabled = true;
      throw new Error('El catálogo cambió desde el respaldo (productos, precios, stock, galerías, categorías o relaciones). Descarga un ZIP nuevo antes de vaciarlo.');
    }
    const count = Array.isArray(currentCatalog.tables?.products) ? currentCatalog.tables.products.length : -1;
    if (count !== lastVerifiedBackup.productCount) {
      lastVerifiedBackup = null;
      const clear = $('catalogArchiveClearBtn');
      if (clear) clear.disabled = true;
      throw new Error('La cantidad de productos cambió desde el respaldo. Descarga un ZIP nuevo antes de vaciarlo.');
    }
    const currentImageKeys = collectCatalogImageKeys(currentCatalog, state.context.workerUrl);
    if (JSON.stringify(currentImageKeys) !== JSON.stringify(lastVerifiedBackup.imageKeys)) {
      lastVerifiedBackup = null;
      const clear = $('catalogArchiveClearBtn');
      if (clear) clear.disabled = true;
      throw new Error('Las referencias de fotografías cambiaron desde el respaldo. Descarga un ZIP nuevo antes de vaciarlo.');
    }
    const first = window.confirm(
      'ATENCIÓN: vas a vaciar los ' + count + ' productos del catálogo.\n\n' +
      'Se eliminarán los productos, galerías, variantes y reglas de combos. Se conservarán pedidos web, ventas, clientes, historial financiero, pagos, Wompi, envíos y configuraciones. Las fotos antiguas se limpiarán de R2 después de confirmar el vaciado.\n\n' +
      'Asegúrate de haber guardado el ZIP descargado. ¿Deseas continuar?'
    );
    if (!first) {
      setStatus('Vaciado cancelado. No se eliminó ningún producto.');
      return false;
    }
    const phrase = window.prompt('Segunda confirmación de seguridad: escribe exactamente VACIAR CATALOGO para continuar.');
    if (phrase !== 'VACIAR CATALOGO') {
      setStatus('Vaciado cancelado: la frase de confirmación no coincide. No se eliminó ningún producto.');
      return false;
    }

    setStatus('Revalidando las fotografías originales antes del vaciado…');
    await mapLimit(lastVerifiedBackup.imageManifest, 3, async item => {
      const image = await fetchArchiveImage(state, item.key);
      if (image.bytes.byteLength !== item.size ||
          image.contentType.toLowerCase() !== item.contentType ||
          await sha256Hex(image.bytes) !== item.sha256) {
        lastVerifiedBackup = null;
        const clear = $('catalogArchiveClearBtn');
        if (clear) clear.disabled = true;
        throw new Error('La fotografía cambió desde el respaldo: ' + item.key + '. Descarga un ZIP nuevo antes de vaciar.');
      }
      return true;
    });
    assertCurrent(state);

    setStatus('Validando reservas activas y vaciando el catálogo de forma transaccional…');
    const result = await state.client.rpc('admin_catalog_clear_v2', { p_expected_count: count, p_expected_catalog: lastVerifiedBackup.catalogSnapshot });
    assertCurrent(state);
    if (result.error) throw result.error;
    if (result.data?.success !== true || Number(result.data?.deleted_products) !== count) {
      throw new Error('Supabase no confirmó el vaciado completo. No se continuará con la limpieza de fotografías.');
    }

    const productIds = Array.isArray(result.data.product_ids) ? result.data.product_ids.map(String) : lastVerifiedBackup.productIds;
    writePendingCleanupIds(productIds);
    lastVerifiedBackup = null;
    const clear = $('catalogArchiveClearBtn');
    if (clear) clear.disabled = true;

    setStatus('Catálogo vacío. Limpiando las fotografías antiguas de R2; el ZIP descargado conserva la restauración…');
    const cleanup = await cleanR2ProductFolders(state, productIds);
    writePendingCleanupIds(cleanup.remaining);
    await state.bridge.reloadCatalog(state.context.userId, state.context.authEpoch);
    const counts = $('catalogArchiveCounts');
    if (counts) counts.textContent = '0 productos en el catálogo. Respaldo ZIP descargado antes del vaciado.';
    if (cleanup.remaining.length) {
      setStatus('Catálogo vaciado correctamente. ' + cleanup.cleaned + ' carpetas de fotos se limpiaron; ' +
        cleanup.remaining.length + ' quedaron pendientes. Usa “Reintentar limpieza de fotos”. El ZIP conserva la restauración completa.', 'err');
    } else {
      setStatus('Catálogo vaciado correctamente. Se conservaron pedidos, ventas, clientes, historial, Wompi y configuraciones. Las fotos antiguas se limpiaron; el ZIP permite restaurar todo.', 'ok');
    }
    return true;
  } catch (error) {
    console.error('No se pudo vaciar el catálogo:', error);
    setStatus('No se vació el catálogo o la operación quedó bloqueada. No se continuará si Supabase no confirmó el resultado. ' + String(error?.message || error), 'err');
    return false;
  } finally {
    setBusy(false);
  }
}

window.downloadCatalogArchive = downloadCatalogArchive;
window.openCatalogRestoreFile = openCatalogRestoreFile;
window.restoreCatalogArchive = restoreCatalogArchive;
window.clearCatalogAfterBackup = clearCatalogAfterBackup;
window.retryCatalogImageCleanup = retryCatalogImageCleanup;

document.addEventListener('DOMContentLoaded', () => {
  const counts = $('catalogArchiveCounts');
  if (counts) counts.textContent = 'El recuento y la verificación se realizan al descargar el respaldo.';
  const clear = $('catalogArchiveClearBtn');
  if (clear) clear.disabled = true;
  writePendingCleanupIds(readPendingCleanupIds());
});
