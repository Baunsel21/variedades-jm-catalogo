const SANDBOX_SUPABASE_URL = 'https://xfrxvpzmderenmudegqt.supabase.co';
const PRODUCT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const USER_ID_RE = PRODUCT_ID_RE;
const AUTH_STORAGE_KEY = 'sirevya-sandbox-homepage-editor-auth';
const GALLERY_LIMIT = 500;
const PRODUCT_LIMIT = 500;
const IMAGE_WORKER_HOST = 'sirevya-images.variedadesjm99.workers.dev';
const PRODUCTION_HOSTS = ['sirevya.com.co', IMAGE_WORKER_HOST];

export class ProductGalleryAdminError extends Error {
  constructor(message, code = 'GALLERY_OPERATION_FAILED') {
    super(String(message || 'La operación de galería no se confirmó.'));
    this.name = 'ProductGalleryAdminError';
    this.code = code;
  }
}

function requireUuid(value, label) {
  const text = String(value || '');
  if (!PRODUCT_ID_RE.test(text)) throw new ProductGalleryAdminError(`${label} no es un UUID válido; no se envió ninguna escritura.`, 'INVALID_ID');
  return text;
}

export function isProductionImageReference(value) {
  const text = String(value ?? '').trim();
  if (!text) return false;
  try {
    const parsed = new URL(text);
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    return PRODUCTION_HOSTS.some(domain => host === domain || host.endsWith(`.${domain}`))
      || /(^|\.)r2\.dev$/i.test(host);
  } catch {
    return false;
  }
}

export function assertManageableImageReference(value) {
  const text = String(value ?? '').trim();
  if (!text || text.length > 4096 || /[\u0000-\u001f\u007f]/.test(text)) {
    throw new ProductGalleryAdminError('La referencia de imagen está vacía o no es segura para editar.', 'INVALID_IMAGE_REFERENCE');
  }
  if (isProductionImageReference(text)) {
    throw new ProductGalleryAdminError('Referencia de Production bloqueada. Esta herramienta solo puede cambiar referencias del Sandbox y no modifica URLs ni archivos de Production.', 'PRODUCTION_IMAGE_REFERENCE');
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(text)) {
    let parsed;
    try { parsed = new URL(text); } catch {
      throw new ProductGalleryAdminError('La referencia de imagen no es válida.', 'INVALID_IMAGE_REFERENCE');
    }
    if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) {
      throw new ProductGalleryAdminError('Solo se admiten rutas existentes o URLs HTTPS sin credenciales.', 'INVALID_IMAGE_REFERENCE');
    }
  } else if (text.startsWith('//') || text.split('/').some(part => part === '..')) {
    throw new ProductGalleryAdminError('La ruta relativa de imagen no es segura.', 'INVALID_IMAGE_REFERENCE');
  }
  return text;
}

function galleryOrder(row, fallback = Number.MAX_SAFE_INTEGER) {
  const n = Number(row?.sort_order);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

export function normalizeProductGallery(product, galleryRows) {
  const primaryPath = String(product?.image_url ?? '').trim();
  const rows = (Array.isArray(galleryRows) ? galleryRows : []).map((row, index) => ({
    ...row,
    image_path: String(row?.image_path ?? '').trim(),
    sort_order: galleryOrder(row, Number.MAX_SAFE_INTEGER - (Array.isArray(galleryRows) ? galleryRows.length - index : 0))
  })).filter(row => row.image_path)
    .sort((a, b) => a.sort_order - b.sort_order || String(a.id || '').localeCompare(String(b.id || '')));

  const seen = new Set();
  for (const row of rows) {
    if (seen.has(row.image_path)) {
      throw new ProductGalleryAdminError('La galería tiene referencias repetidas; se bloquearon las acciones para no actualizar una fila ambigua.', 'DUPLICATE_GALLERY_REFERENCE');
    }
    seen.add(row.image_path);
  }
  const primaryRow = rows.find(row => row.image_path === primaryPath);
  const gallery = rows.map(row => ({ ...row, isPrimary: row.image_path === primaryPath, inGallery: true }));
  if (primaryPath && !primaryRow) gallery.unshift({
    id: null,
    product_id: product?.id ?? null,
    user_id: product?.user_id ?? null,
    image_path: primaryPath,
    sort_order: null,
    isPrimary: true,
    inGallery: false
  });
  return gallery.sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    return galleryOrder(a) - galleryOrder(b) || String(a.id || '').localeCompare(String(b.id || ''));
  });
}

function copySnapshot(snapshot) {
  return {
    product: { ...snapshot.product },
    gallery: snapshot.gallery.map(row => ({ ...row }))
  };
}

function validateSnapshot(productId, userId, snapshot) {
  if (!snapshot?.product || String(snapshot.product.id) !== productId || String(snapshot.product.user_id) !== userId) {
    throw new ProductGalleryAdminError('La lectura del producto no coincide con la sesión y el filtro RLS esperado.', 'PRODUCT_READBACK_MISMATCH');
  }
  if (!Array.isArray(snapshot.gallery)) {
    throw new ProductGalleryAdminError('No se pudo leer completa la tabla product_images; las acciones están bloqueadas.', 'GALLERY_READ_BLOCKED');
  }
  const ids = new Set();
  for (const row of snapshot.gallery) {
    if (!PRODUCT_ID_RE.test(String(row?.id || ''))
      || String(row.product_id) !== productId
      || String(row.user_id) !== userId
      || !String(row.image_path || '').trim()
      || !Number.isInteger(Number(row.sort_order))
      || Number(row.sort_order) < 0) {
      throw new ProductGalleryAdminError('La galería devolvió una fila fuera del producto, propietario u orden esperado; no se modificó.', 'GALLERY_READBACK_MISMATCH');
    }
    if (ids.has(String(row.id))) throw new ProductGalleryAdminError('product_images devolvió identificadores de fila repetidos; edición bloqueada.', 'DUPLICATE_GALLERY_ROW');
    ids.add(String(row.id));
  }
  normalizeProductGallery(snapshot.product, snapshot.gallery);
  return copySnapshot(snapshot);
}

function contextFrom(getContext, { productId = null, requireAuthorized = true } = {}) {
  const current = getContext?.() || {};
  const userId = requireUuid(current.userId, 'La sesión');
  if (current.authenticated !== true || typeof current.accessToken !== 'string' || !current.accessToken) {
    throw new ProductGalleryAdminError('No hay una sesión autenticada activa de Sandbox.', 'SESSION_REQUIRED');
  }
  if (requireAuthorized && current.authorized !== true) {
    throw new ProductGalleryAdminError('La sesión aún no superó admin_get_homepage_config; las acciones siguen bloqueadas.', 'ADMIN_NOT_AUTHORIZED');
  }
  const selectedProductId = productId ? requireUuid(productId, 'El producto') : '';
  if (selectedProductId && String(current.selectedProductId || '') !== selectedProductId) {
    throw new ProductGalleryAdminError('Cambió el producto seleccionado; se descartó la operación anterior.', 'STALE_EDITOR');
  }
  if (!Number.isInteger(Number(current.sessionEpoch)) || !Number.isInteger(Number(current.editorEpoch))) {
    throw new ProductGalleryAdminError('La sesión o el editor no tienen una generación válida.', 'STALE_EDITOR');
  }
  return {
    userId,
    accessToken: current.accessToken,
    sessionEpoch: Number(current.sessionEpoch),
    editorEpoch: Number(current.editorEpoch),
    selectionEpoch: Number(current.selectionEpoch || 0),
    productId: selectedProductId,
    selectedProductId: String(current.selectedProductId || ''),
    authorized: current.authorized === true,
    authenticated: current.authenticated === true
  };
}

function contextStillCurrent(getContext, snapshot, { token, activeToken } = {}) {
  const current = getContext?.() || {};
  if (token !== undefined && activeToken() !== token) return false;
  if (current.authenticated !== true || current.authorized !== true) return false;
  if (String(current.userId || '') !== snapshot.userId
    || Number(current.sessionEpoch) !== snapshot.sessionEpoch
    || Number(current.editorEpoch) !== snapshot.editorEpoch) return false;
  if (snapshot.productId && (String(current.selectedProductId || '') !== snapshot.productId
    || Number(current.selectionEpoch || 0) !== snapshot.selectionEpoch)) return false;
  return true;
}

function throwIfStale(getContext, snapshot, options) {
  if (!contextStillCurrent(getContext, snapshot, options)) {
    throw new ProductGalleryAdminError('La sesión, el editor o el producto cambiaron durante la operación; no se mostrará éxito.', 'STALE_EDITOR');
  }
}

function orderedRows(snapshot) {
  return [...snapshot.gallery].sort((a, b) => Number(a.sort_order) - Number(b.sort_order) || String(a.id).localeCompare(String(b.id)));
}

function sameOrders(left, right) {
  const a = [...left].sort((x, y) => String(x.id).localeCompare(String(y.id)));
  const b = [...right].sort((x, y) => String(x.id).localeCompare(String(y.id)));
  return a.length === b.length && a.every((row, index) => String(row.id) === String(b[index].id)
    && String(row.product_id) === String(b[index].product_id)
    && String(row.user_id) === String(b[index].user_id)
    && String(row.image_path) === String(b[index].image_path)
    && Number(row.sort_order) === Number(b[index].sort_order));
}

function productPrimaryValue(product) {
  return product?.image_url === undefined ? null : product.image_url;
}

function samePrimary(actual, expected) {
  return (actual ?? null) === (expected ?? null);
}

export function createProductGalleryOperations(adapter, getContext) {
  if (!adapter || typeof adapter !== 'object' || typeof getContext !== 'function') {
    throw new TypeError('createProductGalleryOperations requiere un adapter y un proveedor de contexto.');
  }
  let busyToken = 0;
  let activeOperation = false;

  function selectedContext(productId) {
    return contextFrom(getContext, { productId });
  }

  async function verify(snapshot) {
    throwIfStale(getContext, snapshot);
    if (typeof adapter.authorize !== 'function') throw new ProductGalleryAdminError('Falta la verificación administrativa del adapter.', 'ADMIN_CHECK_UNAVAILABLE');
    await adapter.authorize(snapshot);
    throwIfStale(getContext, snapshot);
  }

  async function readValidated(snapshot) {
    const raw = await adapter.readProduct(snapshot.productId, snapshot.userId);
    throwIfStale(getContext, snapshot);
    return validateSnapshot(snapshot.productId, snapshot.userId, raw);
  }

  async function authorize() {
    const snapshot = contextFrom(getContext, { requireAuthorized: false });
    if (typeof adapter.authorize !== 'function') throw new ProductGalleryAdminError('No se puede comprobar admin_get_homepage_config.', 'ADMIN_CHECK_UNAVAILABLE');
    await adapter.authorize(snapshot);
    const current = getContext?.() || {};
    if (current.authenticated !== true || String(current.userId || '') !== snapshot.userId
      || Number(current.sessionEpoch) !== snapshot.sessionEpoch || Number(current.editorEpoch) !== snapshot.editorEpoch) {
      throw new ProductGalleryAdminError('La sesión cambió durante la verificación administrativa.', 'STALE_EDITOR');
    }
    return true;
  }

  async function listProducts() {
    const snapshot = contextFrom(getContext);
    const rows = await adapter.listProducts(snapshot.userId);
    throwIfStale(getContext, snapshot);
    if (!Array.isArray(rows)) throw new ProductGalleryAdminError('El catálogo RLS no devolvió una lista.', 'PRODUCT_LIST_BLOCKED');
    const seen = new Set();
    return rows.map(row => {
      if (!row || String(row.user_id) !== snapshot.userId || !PRODUCT_ID_RE.test(String(row.id || ''))
        || typeof row.name !== 'string') {
        throw new ProductGalleryAdminError('El catálogo devolvió un producto fuera del usuario autenticado; lista bloqueada.', 'PRODUCT_LIST_MISMATCH');
      }
      if (seen.has(String(row.id))) throw new ProductGalleryAdminError('El catálogo devolvió productos repetidos.', 'DUPLICATE_PRODUCT');
      seen.add(String(row.id));
      return { id: String(row.id), user_id: snapshot.userId, name: row.name, code: String(row.code || ''), image_url: row.image_url ?? null };
    });
  }

  async function loadProduct(productId) {
    const snapshot = selectedContext(productId);
    await verify(snapshot);
    return readValidated(snapshot);
  }

  async function runMutation(productId, work) {
    if (activeOperation) throw new ProductGalleryAdminError('Ya hay una operación de galería en curso.', 'OPERATION_BUSY');
    const snapshot = selectedContext(productId);
    activeOperation = true;
    const token = ++busyToken;
    const guard = () => throwIfStale(getContext, snapshot, { token, activeToken: () => busyToken });
    const isCurrent = () => contextStillCurrent(getContext, snapshot, { token, activeToken: () => busyToken });
    try {
      await verify(snapshot);
      guard();
      const baseline = await readValidated(snapshot);
      guard();
      return await work({ snapshot, baseline, guard, isCurrent });
    } finally {
      if (busyToken === token) activeOperation = false;
    }
  }

  async function moveImage(productId, rowId, direction) {
    return runMutation(productId, async ({ snapshot, baseline, guard, isCurrent }) => {
      if (direction !== -1 && direction !== 1) throw new ProductGalleryAdminError('El movimiento solo admite subir o bajar una posición.', 'INVALID_DIRECTION');
      const rows = orderedRows(baseline);
      const primaryPath = String(baseline.product.image_url ?? '').trim();
      const primaryRow = rows.find(row => row.image_path === primaryPath);
      const movable = rows.filter(row => row.image_path !== primaryPath);
      const from = movable.findIndex(row => String(row.id) === String(rowId));
      if (from < 0) throw new ProductGalleryAdminError('La foto ya no pertenece a la galería activa.', 'PHOTO_NOT_FOUND');
      const to = from + direction;
      if (to < 0 || to >= movable.length) throw new ProductGalleryAdminError('La foto ya está en ese extremo de la galería.', 'MOVE_OUT_OF_RANGE');
      const affected = [...(primaryRow ? [primaryRow] : []), ...movable];
      for (const row of affected) assertManageableImageReference(row.image_path);
      const moved = movable.splice(from, 1)[0];
      movable.splice(to, 0, moved);
      const desired = [...(primaryRow ? [primaryRow] : []), ...movable];
      const originalOrders = baseline.gallery.map(row => ({ ...row }));
      const changed = [];
      try {
        for (let index = 0; index < desired.length; index += 1) {
          const row = desired[index];
          const previous = Number(row.sort_order);
          if (previous === index) continue;
          guard();
          await adapter.updateGalleryOrder({ row, productId, userId: snapshot.userId, expectedOrder: previous, sortOrder: index });
          changed.push({ ...row, originalOrder: previous, currentOrder: index });
          guard();
        }
        const verified = await readValidated(snapshot);
        guard();
        const expected = desired.map((row, index) => ({ ...row, sort_order: index }));
        if (!sameOrders(expected, verified.gallery)) throw new ProductGalleryAdminError('La lectura posterior no coincide con el orden solicitado.', 'GALLERY_READBACK_MISMATCH');
        return verified;
      } catch (error) {
        let rollbackConfirmed = false;
        if (isCurrent()) {
          let rollbackRequestsSucceeded = true;
          for (const row of changed.reverse()) {
            try {
              await adapter.updateGalleryOrder({ row, productId, userId: snapshot.userId, expectedOrder: row.currentOrder, sortOrder: row.originalOrder });
            } catch {
              rollbackRequestsSucceeded = false;
            }
          }
          try {
            const readback = await adapter.readProduct(productId, snapshot.userId);
            if (readback?.product && Array.isArray(readback.gallery)
              && String(readback.product.id) === productId
              && String(readback.product.user_id) === snapshot.userId) {
              rollbackConfirmed = rollbackRequestsSucceeded && sameOrders(originalOrders, readback.gallery);
            }
          } catch { /* An unverified rollback is reported as partial. */ }
        }
        const detail = error?.message || String(error);
        throw new ProductGalleryAdminError(
          `No se confirmó el nuevo orden.${rollbackConfirmed ? ' Los órdenes anteriores se releyeron y quedaron restaurados.' : ' La reversión completa no se pudo confirmar; vuelve a cargar la galería antes de reintentar.'} Detalle: ${detail}`,
          rollbackConfirmed ? 'GALLERY_UPDATE_ROLLED_BACK' : 'GALLERY_UPDATE_PARTIAL'
        );
      }
    });
  }

  async function setPrimaryImage(productId, rowId) {
    return runMutation(productId, async ({ snapshot, baseline, guard, isCurrent }) => {
      const target = baseline.gallery.find(row => String(row.id) === String(rowId));
      if (!target) throw new ProductGalleryAdminError('La foto ya no pertenece a la galería activa.', 'PHOTO_NOT_FOUND');
      const targetPath = assertManageableImageReference(target.image_path);
      const oldValue = productPrimaryValue(baseline.product);
      const oldPath = String(oldValue ?? '').trim();
      if (oldPath === targetPath) throw new ProductGalleryAdminError('La foto seleccionada ya es la principal.', 'ALREADY_PRIMARY');
      if (oldPath) assertManageableImageReference(oldPath);

      const existingOldRow = oldPath ? baseline.gallery.find(row => row.image_path === oldPath) : null;
      let insertedOldRow = null;
      let primaryWriteConfirmed = false;
      try {
        if (oldPath && !existingOldRow) {
          const maxOrder = baseline.gallery.reduce((max, row) => Math.max(max, Number(row.sort_order)), -1);
          guard();
          insertedOldRow = await adapter.insertGallery({
            productId,
            userId: snapshot.userId,
            imagePath: oldPath,
            sortOrder: maxOrder + 1
          });
          if (!insertedOldRow?.id || insertedOldRow.image_path !== oldPath) {
            throw new ProductGalleryAdminError('Supabase no confirmó la referencia de la foto principal anterior en product_images.', 'GALLERY_INSERT_UNCONFIRMED');
          }
          guard();
        }

        await adapter.updatePrimary({
          productId,
          userId: snapshot.userId,
          expectedImageUrl: oldValue,
          imageUrl: targetPath
        });
        primaryWriteConfirmed = true;
        guard();

        const verified = await readValidated(snapshot);
        guard();
        const preserved = !oldPath || verified.gallery.some(row => row.image_path === oldPath);
        const targetPresent = verified.gallery.some(row => row.image_path === targetPath);
        if (String(verified.product.image_url ?? '').trim() !== targetPath || !preserved || !targetPresent) {
          throw new ProductGalleryAdminError('La lectura posterior no confirma la nueva foto principal y la conservación de la anterior.', 'PRIMARY_READBACK_MISMATCH');
        }
        return verified;
      } catch (error) {
        let productRestored = !primaryWriteConfirmed;
        let referenceRestored = !insertedOldRow;
        if (isCurrent()) {
          let current = null;
          try { current = await adapter.readProduct(productId, snapshot.userId); } catch { /* The readback remains unverified. */ }
          if (current?.product && String(current.product.image_url ?? '').trim() === targetPath) {
            try {
              await adapter.updatePrimary({
                productId,
                userId: snapshot.userId,
                expectedImageUrl: targetPath,
                imageUrl: oldValue
              });
            } catch { productRestored = false; }
          }
          try {
            const check = await adapter.readProduct(productId, snapshot.userId);
            productRestored = !!check?.product && samePrimary(productPrimaryValue(check.product), oldValue);
            if (insertedOldRow) {
              if (productRestored) {
                await adapter.deleteInsertedGalleryRow({ row: insertedOldRow, productId, userId: snapshot.userId });
                const afterDelete = await adapter.readProduct(productId, snapshot.userId);
                referenceRestored = !!afterDelete?.gallery?.every(row => String(row.id) !== String(insertedOldRow.id));
              } else {
                referenceRestored = false;
              }
            }
          } catch { referenceRestored = !insertedOldRow && referenceRestored; }
        } else if (insertedOldRow || primaryWriteConfirmed) {
          productRestored = false;
          referenceRestored = false;
        }
        const restored = productRestored && referenceRestored;
        throw new ProductGalleryAdminError(
          `No se confirmó el cambio de foto principal.${restored ? ' La referencia anterior se releyó y quedó restaurada.' : ' La reversión no se pudo confirmar por completo; vuelve a cargar antes de reintentar.'} Detalle: ${error?.message || String(error)}`,
          restored ? 'PRIMARY_UPDATE_ROLLED_BACK' : 'PRIMARY_UPDATE_PARTIAL'
        );
      }
    });
  }

  return Object.freeze({ authorize, listProducts, loadProduct, moveImage, setPrimaryImage });
}

function isMissingGalleryTable(error) {
  const code = String(error?.code || '');
  const message = String(error?.message || error || '').toLowerCase();
  return code === '42P01' || code === 'PGRST205'
    || (message.includes('product_images') && (message.includes('does not exist')
      || message.includes('could not find the table') || message.includes('schema cache')));
}

function mapSupabaseError(error, action) {
  if (isMissingGalleryTable(error)) {
    return new ProductGalleryAdminError('No existe la tabla product_images en el esquema disponible. Se bloquearon todas las acciones: requiere el esquema y permisos RLS existentes; esta herramienta no aplica migraciones.', 'MISSING_GALLERY_TABLE');
  }
  const text = String(error?.message || error || 'error sin detalle');
  return new ProductGalleryAdminError(`${action}: ${text}`, 'SUPABASE_ERROR');
}

function checkedClient(client) {
  let origin = '';
  try { origin = new URL(client?.supabaseUrl || '').origin; } catch { /* Rejected below. */ }
  if (!client || origin !== SANDBOX_SUPABASE_URL || typeof client.rpc !== 'function' || typeof client.from !== 'function') {
    throw new ProductGalleryAdminError(`Cliente bloqueado: la herramienta solo admite ${SANDBOX_SUPABASE_URL}.`, 'WRONG_SUPABASE_PROJECT');
  }
}

export function createSupabaseProductGalleryAdapter(client) {
  checkedClient(client);

  async function getCurrentSession(userId) {
    checkedClient(client);
    const result = await client.auth.getSession();
    if (result?.error) throw mapSupabaseError(result.error, 'No se pudo comprobar la sesión Sandbox');
    const session = result?.data?.session;
    if (!session?.access_token || !session?.user?.id || String(session.user.id) !== String(userId)) {
      throw new ProductGalleryAdminError('La sesión activa no coincide con el usuario del editor.', 'SESSION_MISMATCH');
    }
    return session;
  }

  async function authorize(context) {
    checkedClient(client);
    await getCurrentSession(context.userId);
    const result = await client.rpc('admin_get_homepage_config');
    checkedClient(client);
    if (result?.error) throw mapSupabaseError(result.error, 'admin_get_homepage_config no autorizó esta sesión');
    const config = result?.data;
    if (!config || typeof config !== 'object' || Array.isArray(config) || Number(config.version) !== 1
      || !Array.isArray(config.banners) || !Array.isArray(config.categories) || !Array.isArray(config.sections)) {
      throw new ProductGalleryAdminError('admin_get_homepage_config no devolvió una configuración administrativa válida; no se habilitó el panel.', 'ADMIN_NOT_AUTHORIZED');
    }
    await getCurrentSession(context.userId);
    return true;
  }

  async function listProducts(userId) {
    checkedClient(client);
    requireUuid(userId, 'El usuario');
    const result = await client.from('products')
      .select('id,user_id,name,code,image_url')
      .eq('user_id', userId)
      .order('name', { ascending: true })
      .limit(PRODUCT_LIMIT);
    checkedClient(client);
    if (result?.error) throw mapSupabaseError(result.error, 'No se pudo leer el catálogo bajo RLS');
    if (!Array.isArray(result?.data)) throw new ProductGalleryAdminError('El catálogo RLS no devolvió una lista.', 'PRODUCT_LIST_BLOCKED');
    if (result.data.length >= PRODUCT_LIMIT) throw new ProductGalleryAdminError(`El catálogo alcanzó el límite de lectura ${PRODUCT_LIMIT}; lista bloqueada para evitar mostrar productos truncados como completos.`, 'PRODUCT_LIMIT');
    return result.data;
  }

  async function readProduct(productId, userId) {
    checkedClient(client);
    requireUuid(productId, 'El producto');
    requireUuid(userId, 'El usuario');
    const productResult = await client.from('products')
      .select('id,user_id,name,code,image_url')
      .eq('id', productId)
      .eq('user_id', userId)
      .limit(2);
    checkedClient(client);
    if (productResult?.error) throw mapSupabaseError(productResult.error, 'No se pudo leer el producto bajo RLS');
    if (!Array.isArray(productResult?.data) || productResult.data.length !== 1) {
      throw new ProductGalleryAdminError('No se confirmó un único producto propio bajo RLS; no se habilitó su galería.', 'PRODUCT_READ_BLOCKED');
    }
    const galleryResult = await client.from('product_images')
      .select('id,product_id,user_id,image_path,sort_order')
      .eq('product_id', productId)
      .eq('user_id', userId)
      .order('sort_order', { ascending: true })
      .limit(GALLERY_LIMIT);
    checkedClient(client);
    if (galleryResult?.error) {
      if (isMissingGalleryTable(galleryResult.error)) throw mapSupabaseError(galleryResult.error, 'product_images no disponible');
      throw new ProductGalleryAdminError(`No se pudo leer product_images bajo RLS; las acciones están bloqueadas. Revisa el esquema y los permisos existentes. Detalle: ${String(galleryResult.error.message || galleryResult.error)}`, 'GALLERY_READ_BLOCKED');
    }
    if (!Array.isArray(galleryResult?.data)) throw new ProductGalleryAdminError('product_images no devolvió la galería completa; acciones bloqueadas.', 'GALLERY_READ_BLOCKED');
    if (galleryResult.data.length >= GALLERY_LIMIT) throw new ProductGalleryAdminError(`La galería alcanzó el límite de lectura ${GALLERY_LIMIT}; vuelve a consultar con esquema y permisos adecuados.`, 'GALLERY_LIMIT');
    return { product: productResult.data[0], gallery: galleryResult.data };
  }

  async function updateGalleryOrder({ row, productId, userId, expectedOrder, sortOrder }) {
    checkedClient(client);
    const result = await client.from('product_images')
      .update({ sort_order: sortOrder })
      .eq('id', row.id)
      .eq('product_id', productId)
      .eq('user_id', userId)
      .eq('sort_order', expectedOrder)
      .select('id,product_id,user_id,image_path,sort_order')
      .limit(2);
    checkedClient(client);
    if (result?.error) throw mapSupabaseError(result.error, 'Falló una actualización precisa del orden');
    if (!Array.isArray(result?.data) || result.data.length !== 1
      || String(result.data[0].id) !== String(row.id)
      || String(result.data[0].product_id) !== productId
      || String(result.data[0].user_id) !== userId
      || String(result.data[0].image_path) !== String(row.image_path)
      || Number(result.data[0].sort_order) !== Number(sortOrder)) {
      throw new ProductGalleryAdminError('Supabase no devolvió exactamente la fila y el orden solicitados.', 'GALLERY_UPDATE_UNCONFIRMED');
    }
    return result.data[0];
  }

  async function insertGallery({ productId, userId, imagePath, sortOrder }) {
    checkedClient(client);
    const result = await client.from('product_images')
      .insert({ product_id: productId, user_id: userId, image_path: imagePath, sort_order: sortOrder })
      .select('id,product_id,user_id,image_path,sort_order')
      .limit(2);
    checkedClient(client);
    if (result?.error) throw mapSupabaseError(result.error, 'No se pudo conservar la foto principal anterior en la galería');
    if (!Array.isArray(result?.data) || result.data.length !== 1
      || String(result.data[0].product_id) !== productId
      || String(result.data[0].user_id) !== userId
      || String(result.data[0].image_path) !== imagePath
      || Number(result.data[0].sort_order) !== Number(sortOrder)
      || !PRODUCT_ID_RE.test(String(result.data[0].id || ''))) {
      throw new ProductGalleryAdminError('Supabase no confirmó la única referencia insertada en product_images.', 'GALLERY_INSERT_UNCONFIRMED');
    }
    return result.data[0];
  }

  async function deleteInsertedGalleryRow({ row, productId, userId }) {
    checkedClient(client);
    const result = await client.from('product_images')
      .delete()
      .eq('id', row.id)
      .eq('product_id', productId)
      .eq('user_id', userId)
      .eq('image_path', row.image_path)
      .eq('sort_order', row.sort_order)
      .select('id')
      .limit(2);
    checkedClient(client);
    if (result?.error) throw mapSupabaseError(result.error, 'No se pudo revertir la referencia añadida durante la operación');
    if (!Array.isArray(result?.data) || result.data.length !== 1 || String(result.data[0].id) !== String(row.id)) {
      throw new ProductGalleryAdminError('La reversión no confirmó exactamente la referencia temporal insertada.', 'ROLLBACK_UNCONFIRMED');
    }
    return true;
  }

  async function updatePrimary({ productId, userId, expectedImageUrl, imageUrl }) {
    checkedClient(client);
    let query = client.from('products').update({ image_url: imageUrl })
      .eq('id', productId)
      .eq('user_id', userId);
    if (expectedImageUrl === null || expectedImageUrl === undefined) query = query.is('image_url', null);
    else query = query.eq('image_url', expectedImageUrl);
    const result = await query.select('id,user_id,image_url').limit(2);
    checkedClient(client);
    if (result?.error) throw mapSupabaseError(result.error, 'No se pudo actualizar products.image_url bajo RLS');
    if (!Array.isArray(result?.data) || result.data.length !== 1
      || String(result.data[0].id) !== productId
      || String(result.data[0].user_id) !== userId
      || String(result.data[0].image_url ?? '').trim() !== String(imageUrl ?? '').trim()) {
      throw new ProductGalleryAdminError('Supabase no confirmó products.image_url para el producto y valor esperados.', 'PRIMARY_UPDATE_UNCONFIRMED');
    }
    return result.data[0];
  }

  return Object.freeze({ authorize, listProducts, readProduct, updateGalleryOrder, insertGallery, deleteInsertedGalleryRow, updatePrimary });
}

function publicImageUrl(reference) {
  const value = String(reference ?? '').trim();
  if (!value) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:' && parsed.hostname && !parsed.username && !parsed.password) return parsed.href;
    return '';
  } catch { /* A storage key is displayed through the existing public image worker. */ }
  if (value.startsWith('//') || value.split('/').some(part => part === '..') || /^[a-z][a-z\d+.-]*:/i.test(value)) return '';
  const path = value.replace(/^\/+/, '').split('/').map(part => encodeURIComponent(part)).join('/');
  return path ? `https://${IMAGE_WORKER_HOST}/${path}` : '';
}

function productGalleryUI() {
  const byId = id => document.getElementById(id);
  const panel = byId('product-gallery-panel');
  const statusNode = byId('product-gallery-status');
  const selector = byId('product-gallery-product');
  const refreshButton = byId('product-gallery-refresh');
  const listNode = byId('product-gallery-list');
  const blockerNode = byId('product-gallery-blocker');
  const editorPanel = byId('editor-panel');
  if (!panel || !statusNode || !selector || !refreshButton || !listNode || !blockerNode || !editorPanel) return;

  const meta = name => document.querySelector(`meta[name="${name}"]`)?.content || '';
  const localPreview = new URLSearchParams(window.location.search).get('preview') === 'local';
  const buildMarked = meta('sirevya-build-target') === 'preview-local'
    && meta('sirevya-preview-build') === 'true'
    && meta('sirevya-environment') === 'sandbox';
  const pageUrl = meta('sirevya-supabase-url');
  const anonKey = meta('sirevya-supabase-anon-key');
  const state = {
    client: null,
    operations: null,
    authenticated: false,
    authorized: false,
    userId: '',
    accessToken: '',
    sessionEpoch: 0,
    editorEpoch: 0,
    selectedProductId: '',
    selectionEpoch: 0,
    products: [],
    snapshot: null,
    busy: false,
    authAttempt: 0,
    catalogAttempt: 0
  };

  function setStatus(message, tone = '') {
    statusNode.textContent = String(message || '');
    if (tone) statusNode.dataset.tone = tone;
    else delete statusNode.dataset.tone;
  }

  function setBlocked(message, code = '') {
    blockerNode.hidden = !message;
    blockerNode.textContent = String(message || '');
    blockerNode.dataset.code = code;
  }

  function context() {
    return {
      authenticated: state.authenticated,
      authorized: state.authorized,
      userId: state.userId,
      accessToken: state.accessToken,
      sessionEpoch: state.sessionEpoch,
      editorEpoch: state.editorEpoch,
      selectedProductId: state.selectedProductId,
      selectionEpoch: state.selectionEpoch
    };
  }

  function clientIsSandbox() {
    if (!state.client) return false;
    try { return new URL(state.client.supabaseUrl).origin === SANDBOX_SUPABASE_URL; }
    catch { return false; }
  }

  function dropOwnClient() {
    const previous = state.client;
    state.client = null;
    state.operations = null;
    try { previous?.auth?.dispose?.(); } catch { /* Solo se libera el cliente secundario del panel. */ }
  }

  function resetEditor(message = 'El catálogo requiere una sesión autenticada y autorización administrativa de Sandbox.') {
    state.authenticated = false;
    state.authorized = false;
    state.userId = '';
    state.accessToken = '';
    state.sessionEpoch += 1;
    state.editorEpoch += 1;
    state.selectedProductId = '';
    state.selectionEpoch += 1;
    state.products = [];
    state.snapshot = null;
    state.busy = false;
    selector.replaceChildren(new Option('Inicia sesión en el editor de Sandbox', ''));
    selector.disabled = true;
    refreshButton.disabled = true;
    listNode.replaceChildren();
    setBlocked('Sin sesión administrativa confirmada. La herramienta no consulta ni modifica productos.', 'SESSION_REQUIRED');
    setStatus(message, 'working');
  }

  function invalidateForLogout() {
    resetEditor('Sesión cerrándose. Las acciones de fotografías quedaron bloqueadas.');
    dropOwnClient();
  }

  function ensureClient() {
    if (state.client) return state.client;
    if (pageUrl !== SANDBOX_SUPABASE_URL || !anonKey || !buildMarked || localPreview) {
      throw new ProductGalleryAdminError(`Conexión bloqueada: esta herramienta solo opera en Sandbox (${SANDBOX_SUPABASE_URL}) y no funciona en preview-local.`, 'WRONG_SUPABASE_PROJECT');
    }
    if (!window.supabase?.createClient) throw new ProductGalleryAdminError('No se cargó el SDK Supabase existente; no se inició una conexión.', 'SDK_UNAVAILABLE');
    state.client = window.supabase.createClient(pageUrl, anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: AUTH_STORAGE_KEY }
    });
    if (!clientIsSandbox()) throw new ProductGalleryAdminError('El cliente Supabase creado no apunta exactamente a Sandbox.', 'WRONG_SUPABASE_PROJECT');
    state.operations = createProductGalleryOperations(createSupabaseProductGalleryAdapter(state.client), context);
    const client = state.client;
    client.auth.onAuthStateChange((event, session) => {
      if (state.client !== client) return;
      if (event === 'SIGNED_OUT') {
        invalidateForLogout();
        return;
      }
      window.setTimeout(() => {
        if (state.client === client) void syncSession(session).catch(error => setStatus(error?.message || error, 'error'));
      }, 0);
    });
    return state.client;
  }

  function sameAccount(session) {
    return state.authenticated && state.userId === String(session?.user?.id || '')
      && state.accessToken === String(session?.access_token || '');
  }

  async function syncSession(eventSession) {
    const client = ensureClient();
    const { data, error } = await client.auth.getSession();
    if (error) throw mapSupabaseError(error, 'No se pudo reutilizar la sesión del editor Sandbox');
    const session = data?.session || eventSession || null;
    if (!session?.user?.id || !session.access_token) {
      resetEditor('Inicia sesión con la cuenta administrativa en el editor de Sandbox; luego se verificará de nuevo el acceso.');
      dropOwnClient();
      return;
    }
    const userId = String(session.user.id);
    requireUuid(userId, 'El usuario autenticado');
    if (sameAccount(session)) return;
    state.authenticated = true;
    state.authorized = false;
    state.userId = userId;
    state.accessToken = String(session.access_token);
    state.sessionEpoch += 1;
    state.editorEpoch += 1;
    state.selectedProductId = '';
    state.selectionEpoch += 1;
    state.products = [];
    state.snapshot = null;
    setBlocked('Comprobando admin_get_homepage_config antes de habilitar el catálogo…', 'ADMIN_CHECK');
    await authorizeAndLoadCatalog();
  }

  async function authorizeAndLoadCatalog() {
    const attempt = ++state.authAttempt;
    const expectedUser = state.userId;
    const expectedEpoch = state.sessionEpoch;
    state.authorized = false;
    selector.disabled = true;
    refreshButton.disabled = true;
    setBlocked('Acceso administrativo pendiente: se requiere una respuesta válida de admin_get_homepage_config.', 'ADMIN_CHECK');
    setStatus('Verificando la sesión real de Sandbox mediante admin_get_homepage_config…', 'working');
    try {
      await state.operations.authorize();
      if (attempt !== state.authAttempt || expectedUser !== state.userId || expectedEpoch !== state.sessionEpoch) return;
      state.authorized = true;
      await loadProducts();
    } catch (error) {
      if (attempt !== state.authAttempt || expectedUser !== state.userId || expectedEpoch !== state.sessionEpoch) return;
      state.authorized = false;
      state.products = [];
      selector.replaceChildren(new Option('Acceso administrativo no autorizado', ''));
      selector.disabled = true;
      refreshButton.disabled = !state.authenticated;
      setBlocked(`Panel bloqueado: admin_get_homepage_config no autorizó la sesión. ${String(error?.message || error)}`, error?.code || 'ADMIN_NOT_AUTHORIZED');
      setStatus('No se habilitó la gestión de fotografías.', 'error');
    }
  }

  async function loadProducts() {
    const attempt = ++state.catalogAttempt;
    const expectedUser = state.userId;
    const expectedEpoch = state.sessionEpoch;
    state.selectedProductId = '';
    state.selectionEpoch += 1;
    state.snapshot = null;
    listNode.replaceChildren();
    selector.disabled = true;
    refreshButton.disabled = true;
    setStatus('Leyendo el catálogo existente de productos con RLS…', 'working');
    try {
      const products = await state.operations.listProducts();
      if (attempt !== state.catalogAttempt || expectedUser !== state.userId || expectedEpoch !== state.sessionEpoch || !state.authorized) return;
      state.products = products;
      const options = [new Option('Selecciona un producto…', '')];
      for (const product of products) options.push(new Option(`${product.name}${product.code ? ` · ${product.code}` : ''}`, product.id));
      selector.replaceChildren(...options);
      selector.disabled = !products.length || state.busy;
      refreshButton.disabled = false;
      setBlocked(products.length ? '' : 'El catálogo RLS no devolvió productos administrables.', products.length ? '' : 'EMPTY_CATALOG');
      setStatus(`${products.length} producto${products.length === 1 ? '' : 's'} leídos desde products con RLS. No se consultaron tablas inventadas.`, '');
    } catch (error) {
      if (attempt !== state.catalogAttempt || expectedUser !== state.userId || expectedEpoch !== state.sessionEpoch) return;
      state.products = [];
      selector.replaceChildren(new Option('Catálogo no disponible', ''));
      selector.disabled = true;
      refreshButton.disabled = true;
      setBlocked(`No se pudo leer el catálogo existente bajo RLS. ${String(error?.message || error)}`, error?.code || 'PRODUCT_LIST_BLOCKED');
      setStatus('Catálogo bloqueado; no se habilitaron acciones.', 'error');
    }
  }

  function makeButton(text, action, disabled, label) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = action === 'primary' ? 'button primary' : 'button secondary';
    button.dataset.galleryAction = action;
    button.textContent = text;
    if (label) button.setAttribute('aria-label', label);
    button.disabled = !!disabled;
    return button;
  }

  function makePhotoTile(photo, index, extras) {
    const card = document.createElement('article');
    card.className = 'product-gallery-photo';
    const preview = document.createElement('img');
    preview.loading = 'lazy';
    preview.decoding = 'async';
    preview.alt = photo.isPrimary ? 'Foto principal del producto' : `Foto de galería ${index + 1}`;
    preview.src = publicImageUrl(photo.image_path);
    preview.addEventListener('error', () => { preview.hidden = true; });
    if (!preview.src) preview.hidden = true;
    card.append(preview);

    const caption = document.createElement('div');
    caption.className = 'product-gallery-photo-caption';
    const title = document.createElement('strong');
    title.textContent = photo.isPrimary ? 'Foto principal actual' : `Galería · orden ${index + 1}`;
    const path = document.createElement('code');
    path.textContent = photo.image_path;
    caption.append(title, path);
    card.append(caption);

    const productionRef = isProductionImageReference(photo.image_path);
    const controls = document.createElement('div');
    controls.className = 'product-gallery-photo-actions';
    const disabled = state.busy || !state.authorized || !photo.inGallery || productionRef;
    const position = extras.findIndex(row => String(row.id) === String(photo.id));
    const canMove = photo.inGallery && !photo.isPrimary && position >= 0;
    if (canMove) {
      controls.append(makeButton('↑ Subir', 'up', disabled || position === 0, `Subir foto ${index + 1}`));
      controls.append(makeButton('↓ Bajar', 'down', disabled || position === extras.length - 1, `Bajar foto ${index + 1}`));
      controls.lastElementChild.dataset.galleryAction = 'down';
      controls.lastElementChild.className = 'button secondary';
      const primary = makeButton('Usar como principal', 'primary', disabled || photo.isPrimary, 'Usar esta foto como principal');
      controls.append(primary);
    } else if (!photo.isPrimary && productionRef) {
      const note = document.createElement('small');
      note.textContent = 'Referencia de Production: bloqueada para cambios.';
      controls.append(note);
    } else if (!photo.inGallery && photo.isPrimary) {
      const note = document.createElement('small');
      note.textContent = 'La foto principal actual no tiene fila en product_images; se conservará allí al elegir otra.';
      controls.append(note);
    }
    card.append(controls);
    return card;
  }

  function renderGallery() {
    listNode.replaceChildren();
    const snapshot = state.snapshot;
    if (!snapshot) return;
    const galleryRows = [...snapshot.gallery].sort((a, b) => Number(a.sort_order) - Number(b.sort_order) || String(a.id).localeCompare(String(b.id)));
    const primaryPath = String(snapshot.product.image_url ?? '').trim();
    const normalized = normalizeProductGallery(snapshot.product, galleryRows);
    const primary = normalized.find(photo => photo.isPrimary);
    const extras = galleryRows.filter(row => row.image_path !== primaryPath);
    const productTitle = document.createElement('p');
    productTitle.className = 'product-gallery-selected-product';
    productTitle.textContent = `${snapshot.product.name}${snapshot.product.code ? ` · ${snapshot.product.code}` : ''}`;
    listNode.append(productTitle);

    const cards = document.createElement('div');
    cards.className = 'product-gallery-grid';
    if (primary) cards.append(makePhotoTile(primary, 0, extras));
    extras.forEach((row, index) => cards.append(makePhotoTile({ ...row, isPrimary: false, inGallery: true }, index, extras)));
    if (!primary && !extras.length) {
      const empty = document.createElement('p');
      empty.className = 'empty-state';
      empty.textContent = 'Este producto aún no tiene fotos guardadas disponibles.';
      cards.append(empty);
    }
    listNode.append(cards);
    const productionRows = galleryRows.filter(row => isProductionImageReference(row.image_path));
    if (productionRows.length) {
      setBlocked('Una o más referencias de la galería apuntan a Production (dominio sirevya.com.co, worker de imágenes o r2.dev). Esas referencias y cualquier reordenamiento que las afecte quedan bloqueados.', 'PRODUCTION_IMAGE_REFERENCE');
    } else if (state.authorized) {
      setBlocked('Solo se pueden reordenar fotos existentes y elegir la principal. Subir/reemplazar/borrar fotos y borrar archivos siguen pendientes; aquí no se usa Storage ni R2.', 'PHOTO_UPLOAD_DELETE_PENDING');
    }
  }

  async function loadSelectedProduct(productId) {
    state.selectedProductId = productId;
    state.selectionEpoch += 1;
    state.snapshot = null;
    listNode.replaceChildren();
    if (!productId) {
      setBlocked('', '');
      setStatus('Selecciona un producto para consultar su imagen principal y galería.', '');
      return;
    }
    const attempt = state.selectionEpoch;
    setBlocked('Leyendo products.image_url y product_images bajo RLS. Si product_images falta o no autoriza lectura, todas las acciones se bloquearán.', 'GALLERY_READ_PENDING');
    setStatus('Consultando la foto principal y la galería ordenada…', 'working');
    try {
      const snapshot = await state.operations.loadProduct(productId);
      if (attempt !== state.selectionEpoch || productId !== state.selectedProductId) return;
      state.snapshot = snapshot;
      renderGallery();
      setStatus(`${snapshot.gallery.length} foto${snapshot.gallery.length === 1 ? '' : 's'} adicionales leídas; principal leída desde products.image_url.`, '');
    } catch (error) {
      if (attempt !== state.selectionEpoch || productId !== state.selectedProductId) return;
      state.snapshot = null;
      listNode.replaceChildren();
      const missing = error?.code === 'MISSING_GALLERY_TABLE';
      setBlocked(missing
        ? 'Bloqueo: falta la tabla product_images en el esquema Sandbox. Se requiere que el esquema y permisos RLS existentes estén instalados; no se ejecutan migraciones ni se habilitan acciones.'
        : `Galería bloqueada: no se pudo comprobar product_images bajo RLS. Revisa esquema y permisos existentes; no se habilitaron acciones. ${String(error?.message || error)}`,
      error?.code || 'GALLERY_READ_BLOCKED');
      setStatus('No se confirmó una lectura completa; no se permite editar fotos.', 'error');
    }
  }

  async function performAction(button) {
    const action = button.dataset.galleryAction;
    const card = button.closest('.product-gallery-photo');
    const path = card?.querySelector('code')?.textContent || '';
    const row = state.snapshot?.gallery.find(item => item.image_path === path);
    if (!row || !state.selectedProductId || state.busy) return;
    state.busy = true;
    selector.disabled = true;
    refreshButton.disabled = true;
    renderGallery();
    setStatus('Guardando en Sandbox y verificando readback…', 'working');
    try {
      const updated = action === 'primary'
        ? await state.operations.setPrimaryImage(state.selectedProductId, row.id)
        : await state.operations.moveImage(state.selectedProductId, row.id, action === 'up' ? -1 : 1);
      if (state.selectedProductId !== String(updated.product.id)) return;
      state.snapshot = updated;
      renderGallery();
      setStatus(action === 'primary'
        ? 'Foto principal guardada y verificada. La principal anterior se conservó en product_images.'
        : 'Orden guardado y verificado mediante lectura posterior de product_images.', '');
    } catch (error) {
      const code = error?.code || '';
      const isMissing = code === 'MISSING_GALLERY_TABLE';
      setBlocked(isMissing
        ? 'Bloqueo: falta product_images. Se necesita el esquema y los permisos RLS existentes; no se aplican migraciones.'
        : String(error?.message || error), code || 'GALLERY_MUTATION_FAILED');
      setStatus(`No se confirmó la operación: ${String(error?.message || error)}.`, 'error');
      try {
        if (state.selectedProductId) state.snapshot = await state.operations.loadProduct(state.selectedProductId);
      } catch { state.snapshot = null; }
      renderGallery();
    } finally {
      state.busy = false;
      selector.disabled = !state.authorized || !state.products.length;
      refreshButton.disabled = !state.authorized;
      renderGallery();
    }
  }

  selector.addEventListener('change', () => { void loadSelectedProduct(selector.value); });
  refreshButton.addEventListener('click', () => {
    if (!state.authenticated) return;
    if (!state.authorized) {
      void authorizeAndLoadCatalog();
      return;
    }
    if (state.selectedProductId) void loadSelectedProduct(state.selectedProductId);
    else void loadProducts();
  });
  listNode.addEventListener('click', event => {
    const button = event.target.closest('button[data-gallery-action]');
    if (button && !button.disabled) void performAction(button);
  });
  document.getElementById('logout-button')?.addEventListener('click', invalidateForLogout, { capture: true });
  document.getElementById('login-form')?.addEventListener('submit', () => {
    state.authAttempt += 1;
    resetEditor('Inicio de sesión en curso; el acceso se volverá a comprobar con el SDK de Sandbox.');
    dropOwnClient();
    window.setTimeout(() => {
      if (!editorPanel.hidden) void syncSession().catch(error => setStatus(error?.message || error, 'error'));
    }, 700);
  }, { capture: true });

  const observer = new MutationObserver(() => {
    if (editorPanel.hidden) {
      if (state.authenticated || state.authorized) invalidateForLogout();
      return;
    }
    if (!state.client) void syncSession().catch(error => setStatus(error?.message || error, 'error'));
  });
  observer.observe(editorPanel, { attributes: true, attributeFilter: ['hidden'] });

  if (localPreview) {
    setBlocked('Herramienta deshabilitada en preview-local: no crea cliente, no consulta Supabase y no habilita acciones.', 'LOCAL_PREVIEW');
    setStatus('Preview-local es de solo lectura para fotos; cambia al editor conectado de Sandbox.', 'working');
    selector.disabled = true;
    refreshButton.disabled = true;
    return;
  }
  if (pageUrl !== SANDBOX_SUPABASE_URL || !anonKey || !buildMarked) {
    setBlocked(`Conexión bloqueada: entorno o URL no corresponde exactamente a ${SANDBOX_SUPABASE_URL}.`, 'WRONG_SUPABASE_PROJECT');
    setStatus('No se creó un cliente Supabase para este entorno.', 'error');
    selector.disabled = true;
    refreshButton.disabled = true;
    return;
  }
  setBlocked('La herramienta espera la sesión del editor existente y verificará admin_get_homepage_config antes de cargar productos.', 'SESSION_REQUIRED');
  setStatus(editorPanel.hidden
    ? 'Inicia sesión en el editor de Sandbox para habilitar la comprobación administrativa de fotografías.'
    : 'Reutilizando la sesión autenticada persistida del editor Sandbox…', 'working');
  selector.disabled = true;
  refreshButton.disabled = true;
  if (!editorPanel.hidden) void syncSession().catch(error => setStatus(error?.message || error, 'error'));
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') productGalleryUI();
