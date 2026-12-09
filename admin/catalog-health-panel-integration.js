(function attachSirevyaCatalogHealthIntegration(global) {
  'use strict';

  if (!global || global.__sirevyaCatalogHealthAdapter) return;

  const document = global.document;
  const environment = document?.querySelector('meta[name="sirevya-environment"]')?.content;
  if (environment !== 'sandbox') return;

  let mounted = null;
  let mountedContextKey = '';
  let host = null;
  let resourcesPromise = null;

  function ensureResources() {
    if (resourcesPromise) return resourcesPromise;
    resourcesPromise = (async () => {
      if (!document.querySelector('link[data-sirevya-catalog-health-style]')) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = './admin/catalog-health-panel.css';
        link.dataset.sirevyaCatalogHealthStyle = 'true';
        document.head?.appendChild(link);
      }
      if (global.SirevyaCatalogHealth) return global.SirevyaCatalogHealth;
      const script = document.createElement('script');
      script.src = './admin/catalog-health-panel.js';
      script.async = true;
      const loaded = new Promise((resolve, reject) => {
        script.onload = () => resolve(global.SirevyaCatalogHealth || null);
        script.onerror = () => {
          script.remove?.();
          reject(new Error('No se pudo cargar el panel de calidad del catálogo.'));
        };
      });
      (document.head || document.body).appendChild(script);
      const api = await loaded;
      if (!api || typeof api.mount !== 'function') {
        script.remove?.();
        throw new Error('El panel de calidad del catálogo no expuso su API.');
      }
      return api;
    })().catch(error => {
      // A failed transient load must not poison all later authenticated refreshes.
      resourcesPromise = null;
      throw error;
    });
    return resourcesPromise;
  }

  function currentAuthorizedContext() {
    try {
      const userId = String(typeof adminSessionUserId !== 'undefined' ? adminSessionUserId : '').trim();
      const authEpoch = Number(typeof adminAuthEpoch !== 'undefined' ? adminAuthEpoch : NaN);
      const authorized = typeof adminSessionAuthorized !== 'undefined' && adminSessionAuthorized === true;
      if (!authorized || !userId || !Number.isSafeInteger(authEpoch)
          || typeof adminAuthOperationStillCurrent !== 'function'
          || !adminAuthOperationStillCurrent(userId, authEpoch)) return null;
      return { userId, authEpoch, key: userId + ':' + authEpoch };
    } catch (_) {
      return null;
    }
  }

  function currentProducts() {
    try {
      return typeof productos !== 'undefined' && Array.isArray(productos) ? productos : [];
    } catch (_) {
      return [];
    }
  }

  function ensureHost() {
    const inventory = document.getElementById('inventario');
    if (!inventory) return null;
    host = document.getElementById('sirevyaCatalogHealthPanel');
    if (host) {
      host.hidden = false;
      return host;
    }
    host = document.createElement('div');
    host.id = 'sirevyaCatalogHealthPanel';
    host.setAttribute('data-sirevya-catalog-health', 'read-only');
    const inventoryCards = document.getElementById('inventoryCards');
    if (inventoryCards && inventoryCards.parentNode === inventory) {
      inventory.insertBefore(host, inventoryCards);
    } else {
      const search = inventory.querySelector?.('.searchbar');
      if (search?.parentNode === inventory) inventory.insertBefore(host, search.nextSibling);
      else inventory.appendChild(host);
    }
    return host;
  }

  function destroyPanel() {
    try { mounted?.destroy?.(); } catch (_) {}
    mounted = null;
    mountedContextKey = '';
    if (host) {
      host.replaceChildren();
      host.hidden = true;
    }
  }

  async function syncPanel() {
    const context = currentAuthorizedContext();
    if (!context) {
      destroyPanel();
      return;
    }
    const root = ensureHost();
    if (!root) return;

    const api = await ensureResources();
    if (!currentAuthorizedContext() || currentAuthorizedContext().key !== context.key) return;

    const products = currentProducts();
    const options = {
      products,
      getName: product => product?.name ?? product?.product_name ?? product?.title,
      getCode: product => product?.code ?? product?.sku ?? product?.reference,
      getPrice: product => product?.sale_price ?? product?.price,
      getCategory: product => product?.category ?? product?.category_name ?? product?.category_id,
      getImageUrls(product) {
        const urls = [];
        const collect = value => {
          if (typeof value === 'string') {
            const text = value.trim();
            if (!text) return;
            if ((text.startsWith('[') || text.startsWith('{')) && text.length < 200000) {
              try { collect(JSON.parse(text)); return; } catch (_) {}
            }
            try {
              const mapped = typeof global.getImageUrl === 'function' ? global.getImageUrl(text) : text;
              urls.push(String(mapped || text).trim());
            } catch (_) { urls.push(text); }
            return;
          }
          if (Array.isArray(value)) {
            value.forEach(collect);
            return;
          }
          if (value && typeof value === 'object') {
            collect(value.url ?? value.image_url ?? value.image_path ?? value.path ?? value.src);
          }
        };
        [product?.image_url, product?.image_path, product?.images, product?.gallery,
          product?.image_paths, product?.product_images].forEach(collect);
        return [...new Set(urls.filter(Boolean))];
      },
      getStock(product) {
        if (typeof global.availableQuantity === 'function') return global.availableQuantity(product);
        if (product?.availableQuantity !== undefined && product?.availableQuantity !== null) return product.availableQuantity;
        if (product?.quantity !== undefined && product?.quantity !== null && product?.quantity !== '') return product.quantity;
        return null;
      },
      onOpenProduct(product) {
        if (typeof global.openProduct === 'function' && product?.id !== undefined) {
          void global.openProduct(product.id);
        }
      }
    };

    if (mounted && mountedContextKey === context.key) {
      mounted.refresh(products);
      return;
    }
    destroyPanel();
    mounted = api.mount(root, options);
    mountedContextKey = mounted ? context.key : '';
  }

  const originalRenderProducts = global.renderProductos;
  if (typeof originalRenderProducts !== 'function') {
    if (global.console && typeof global.console.warn === 'function') {
      global.console.warn('Sirevya catalog-health adapter was not attached: renderProductos is unavailable.');
    }
    return;
  }

  const wrappedRenderProducts = async function sirevyaRenderProductosWithHealth(...args) {
    const result = await originalRenderProducts.apply(this, args);
    try {
      await syncPanel();
    } catch (error) {
      if (global.console && typeof global.console.warn === 'function') {
        global.console.warn('Sirevya catalog health panel could not refresh.', error);
      }
    }
    return result;
  };
  wrappedRenderProducts.__sirevyaCatalogHealthWrapped = true;
  global.renderProductos = wrappedRenderProducts;

  const originalLogout = typeof global.logout === 'function' ? global.logout : null;
  let wrappedLogout = null;
  if (originalLogout) {
    wrappedLogout = function sirevyaLogoutWithHealthCleanup(...args) {
      destroyPanel();
      return originalLogout.apply(this, args);
    };
    global.logout = wrappedLogout;
  }

  global.__sirevyaCatalogHealthAdapter = Object.freeze({
    refresh: syncPanel,
    destroy() {
      destroyPanel();
      if (global.renderProductos === wrappedRenderProducts) {
        global.renderProductos = originalRenderProducts;
      }
      if (wrappedLogout && global.logout === wrappedLogout) global.logout = originalLogout;
      delete global.__sirevyaCatalogHealthAdapter;
    }
  });

  void syncPanel().catch(error => {
    if (global.console && typeof global.console.warn === 'function') {
      global.console.warn('Sirevya catalog health panel was not mounted.', error);
    }
  });
})(typeof window !== 'undefined' ? window : null);
