(function attachSirevyaCatalogHealthAdminIntegration(global) {
  'use strict';

  if (!global || global.__sirevyaCatalogHealthAdminIntegration) return;
  const root = global.document?.getElementById('sirevyaCatalogHealthMount');
  const api = global.SirevyaCatalogHealth;
  if (!root) return;
  if (!api || typeof api.mount !== 'function') {
    root.textContent = 'El módulo de salud del catálogo no está disponible.';
    return;
  }

  const PRODUCT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  function currentProducts() {
    try {
      return typeof productos !== 'undefined' && Array.isArray(productos) ? productos : [];
    } catch (_) {
      return [];
    }
  }
  function currentAuthorized() {
    try {
      return typeof adminSessionAuthorized !== 'undefined' && adminSessionAuthorized === true
        && typeof adminSessionUserId !== 'undefined' && !!adminSessionUserId;
    } catch (_) {
      return false;
    }
  }
  function currentStock(product) {
    try {
      if (typeof availableQuantity === 'function') {
        const available = Number(availableQuantity(product));
        return Number.isSafeInteger(available) && available >= 0 ? available : null;
      }
    } catch (_) {
      return null;
    }
    const raw = product?.quantity;
    const value = Number(raw);
    return raw !== null && raw !== undefined && raw !== ''
      && Number.isSafeInteger(value) && value >= 0 ? value : null;
  }

  const panel = api.mount(root, {
    products: [],
    getName: product => product?.name ?? product?.product_name ?? product?.title,
    getCode: product => product?.code ?? product?.sku ?? product?.reference,
    getPrice: product => product?.sale_price ?? product?.price,
    getCategory: product => product?.category ?? product?.category_name ?? product?.category_id,
    getImageUrls: product => [
      product?.image_url, product?.image_path, product?.main_image, product?.photo_url,
      product?.cover_image, product?.image, product?.images, product?.gallery, product?.product_images
    ].filter(Boolean),
    getStock: currentStock,
    onOpenProduct(product) {
      const id = String(product?.id ?? product?.product_id ?? '').trim();
      if (!PRODUCT_ID_PATTERN.test(id)) return;
      if (typeof editarProducto === 'function') void editarProducto(id);
    }
  });

  function refresh() {
    return panel.refresh(currentAuthorized() ? currentProducts() : []);
  }

  function wrapAfterRefresh(name) {
    const original = global[name];
    if (typeof original !== 'function' || original.__sirevyaCatalogHealthWrapped) return;
    const wrapped = function (...args) {
      let result;
      try {
        result = original.apply(this, args);
      } catch (error) {
        refresh();
        throw error;
      }
      if (result && typeof result.then === 'function') {
        return result.then(value => {
          refresh();
          return value;
        }, error => {
          refresh();
          throw error;
        });
      }
      refresh();
      return result;
    };
    wrapped.__sirevyaCatalogHealthWrapped = true;
    global[name] = wrapped;
  }

  wrapAfterRefresh('renderProductos');
  wrapAfterRefresh('cargarTodo');

  const originalLock = global.lockAdminPanel;
  if (typeof originalLock === 'function' && !originalLock.__sirevyaCatalogHealthWrapped) {
    const wrappedLock = function (...args) {
      panel.refresh([]);
      global.document.body.classList.remove('sirevya-admin-reference-legacy');
      return originalLock.apply(this, args);
    };
    wrappedLock.__sirevyaCatalogHealthWrapped = true;
    global.lockAdminPanel = wrappedLock;
  }

  global.refreshSirevyaCatalogHealth = refresh;
  global.__sirevyaCatalogHealthAdminIntegration = Object.freeze({ panel, refresh });
  refresh();
})(typeof window !== 'undefined' ? window : null);
