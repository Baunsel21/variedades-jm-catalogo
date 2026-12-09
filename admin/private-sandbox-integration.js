(function attachPrivateSandboxAdmin(global) {
  'use strict';

  if (!global || global.__sirevyaPrivateSandboxAdmin) return;

  const document = global.document;
  const PROJECT_REF = 'xfrxvpzmderenmudegqt';
  const ALLOWED_ORIGINS = new Set([
    'http://localhost:4180',
    'http://127.0.0.1:4180'
  ]);
  const IMAGE_TIMEOUT_MS = 12000;
  const imageProbeCache = new Map();
  const contextRef = { key: '' };
  let recoveryNav = null;
  let wrappedRenderProducts = null;
  let originalRenderProducts = null;
  let wrappedStartApp = null;
  let originalStartApp = null;
  let wrappedLogin = null;
  let originalLogin = null;
  let wrappedLock = null;
  let originalLock = null;
  let appObserver = null;
  let scanToken = 0;
  let imageCheckRoot = null;

  function isPrivateSandboxOrigin(value = global.location?.origin || '') {
    return ALLOWED_ORIGINS.has(String(value));
  }

  function isExpectedProject() {
    try {
      const projectUrl = new URL(typeof SUPABASE_URL !== 'undefined' ? SUPABASE_URL : '');
      return projectUrl.protocol === 'https:'
        && projectUrl.hostname === PROJECT_REF + '.supabase.co';
    } catch (_) {
      return false;
    }
  }

  function currentAuthorizedContext() {
    try {
      const userId = String(typeof adminSessionUserId !== 'undefined' ? adminSessionUserId : '').trim();
      const authEpoch = Number(typeof adminAuthEpoch !== 'undefined' ? adminAuthEpoch : NaN);
      const authorized = typeof adminSessionAuthorized !== 'undefined' && adminSessionAuthorized === true;
      if (!isPrivateSandboxOrigin() || !isExpectedProject() || !authorized || !userId
          || !Number.isSafeInteger(authEpoch)
          || typeof adminAuthOperationStillCurrent !== 'function'
          || !adminAuthOperationStillCurrent(userId, authEpoch)) return null;
      return { userId, authEpoch, key: userId + ':' + authEpoch };
    } catch (_) {
      return null;
    }
  }

  function showBlockedMessage(message) {
    const loginMessage = document?.getElementById('loginMsg');
    if (loginMessage) {
      loginMessage.textContent = String(message);
      loginMessage.className = 'err';
    }
    const app = document?.getElementById('app');
    app?.classList?.add('hidden');
    const loginScreen = document?.getElementById('loginScreen');
    loginScreen?.classList?.remove('hidden');
  }

  function createRecoveryNavigation() {
    if (!document || !currentAuthorizedContext()) return removeRecoveryNavigation();
    const nav = document.querySelector('#app .sidebarNav');
    if (!nav) return;
    if (recoveryNav?.button?.isConnected && recoveryNav?.heading?.isConnected) return;
    const heading = document.createElement('div');
    heading.className = 'navtitle';
    heading.textContent = 'Herramientas privadas';
    heading.dataset.privateSandboxRecoveryHeading = 'true';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'navbtn';
    button.dataset.privateSandboxRecovery = 'true';
    button.textContent = '🔒 Recovery Wompi Sandbox';
    button.addEventListener('click', () => {
      if (!currentAuthorizedContext()) {
        removeRecoveryNavigation();
        return;
      }
      const destination = new URL('./recovery/admin-wompi-recovery.html', global.location.href);
      if (!isPrivateSandboxOrigin(destination.origin) || !destination.pathname.endsWith('/recovery/admin-wompi-recovery.html')) {
        showBlockedMessage('La navegación Recovery sólo está disponible dentro de la copia privada Sandbox local.');
        return;
      }
      global.open(destination.href, '_blank', 'noopener,noreferrer');
    });
    nav.append(heading, button);
    recoveryNav = { heading, button };
  }

  function removeRecoveryNavigation() {
    recoveryNav?.heading?.remove();
    recoveryNav?.button?.remove();
    recoveryNav = null;
  }

  function applyAuthenticatedReferenceStyle() {
    const body = document?.body;
    if (!body) return;
    if (currentAuthorizedContext()) body.classList.add('sirevya-admin-reference-legacy');
    else body.classList.remove('sirevya-admin-reference-legacy');
  }

  function syncPrivateUi() {
    const isCorrectOrigin = isPrivateSandboxOrigin();
    const isCorrectProject = isExpectedProject();
    if (!isCorrectOrigin || !isCorrectProject) {
      removeRecoveryNavigation();
      applyAuthenticatedReferenceStyle();
      showBlockedMessage('Panel bloqueado: abre únicamente http://localhost:4180 o http://127.0.0.1:4180 con el proyecto Supabase Sandbox autorizado.');
      return;
    }
    applyAuthenticatedReferenceStyle();
    if (currentAuthorizedContext()) {
      contextRef.key = currentAuthorizedContext().key;
      createRecoveryNavigation();
      return;
    }
    contextRef.key = '';
    removeRecoveryNavigation();
    if (imageCheckRoot?.isConnected) imageCheckRoot.remove();
    imageCheckRoot = null;
  }

  function rejectBeforeAuth(operation) {
    if (isPrivateSandboxOrigin() && isExpectedProject()) return false;
    showBlockedMessage('Operación bloqueada fuera del origen privado local y del proyecto Supabase Sandbox esperado.');
    return true;
  }

  function wrapAuthEntrypoints() {
    if (typeof global.startApp === 'function' && !global.startApp.__sirevyaPrivateGuard) {
      originalStartApp = global.startApp;
      wrappedStartApp = async function privateSandboxStartApp(...args) {
        if (rejectBeforeAuth('startApp')) return false;
        try { return await originalStartApp.apply(this, args); }
        finally { syncPrivateUi(); }
      };
      wrappedStartApp.__sirevyaPrivateGuard = true;
      global.startApp = wrappedStartApp;
    }
    if (typeof global.login === 'function' && !global.login.__sirevyaPrivateGuard) {
      originalLogin = global.login;
      wrappedLogin = function privateSandboxLogin(...args) {
        if (rejectBeforeAuth('login')) return false;
        return originalLogin.apply(this, args);
      };
      wrappedLogin.__sirevyaPrivateGuard = true;
      global.login = wrappedLogin;
    }
    if (typeof global.lockAdminPanel === 'function' && !global.lockAdminPanel.__sirevyaPrivateCleanup) {
      originalLock = global.lockAdminPanel;
      wrappedLock = function privateSandboxLock(...args) {
        contextRef.key = '';
        removeRecoveryNavigation();
        if (imageCheckRoot?.isConnected) imageCheckRoot.remove();
        imageCheckRoot = null;
        document?.body?.classList?.remove('sirevya-admin-reference-legacy');
        const result = originalLock.apply(this, args);
        syncPrivateUi();
        return result;
      };
      wrappedLock.__sirevyaPrivateCleanup = true;
      global.lockAdminPanel = wrappedLock;
    }
  }

  function flattenImageReferences(value, result = []) {
    if (typeof value === 'string') {
      const text = value.trim();
      if (!text) return result;
      if ((text.startsWith('[') || text.startsWith('{')) && text.length < 200000) {
        try { flattenImageReferences(JSON.parse(text), result); return result; } catch (_) {}
      }
      result.push(text);
      return result;
    }
    if (Array.isArray(value)) {
      value.forEach(item => flattenImageReferences(item, result));
      return result;
    }
    if (value && typeof value === 'object') {
      flattenImageReferences(value.url ?? value.image_url ?? value.image_path ?? value.path ?? value.src, result);
    }
    return result;
  }

  function mainImageReference(product) {
    const values = flattenImageReferences([
      product?.image_url,
      product?.image_path,
      product?.main_image,
      product?.photo_url,
      product?.cover_image,
      product?.images,
      product?.gallery,
      product?.image_paths
    ]);
    const raw = values[0] || '';
    if (!raw) return '';
    try {
      const mapped = typeof global.getImageUrl === 'function' ? global.getImageUrl(raw) : raw;
      const value = String(mapped || '').trim();
      if (!value || /[\u0000-\u001f\u007f]/.test(value)) return '';
      const parsed = new URL(value, global.location.href);
      if (!['https:', 'http:', 'data:'].includes(parsed.protocol) || parsed.username || parsed.password) return '';
      if (parsed.protocol === 'http:' && !isPrivateSandboxOrigin(parsed.origin)) return '';
      if (parsed.protocol === 'data:' && !/^data:image\/(?:png|jpeg|webp|avif|gif);base64,/i.test(value)) return '';
      return parsed.href;
    } catch (_) {
      return '';
    }
  }

  function cachedProducts() {
    try { return typeof productos !== 'undefined' && Array.isArray(productos) ? productos : []; }
    catch (_) { return []; }
  }

  function probeImage(url) {
    const cached = imageProbeCache.get(url);
    if (cached) return cached;
    const pending = new Promise(resolve => {
      if (typeof global.Image !== 'function') {
        resolve({ url, loaded: null, reason: 'image-api-unavailable' });
        return;
      }
      const image = new global.Image();
      let settled = false;
      const finish = loaded => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        image.onload = null;
        image.onerror = null;
        resolve({ url, loaded, reason: loaded ? '' : 'load-failed' });
      };
      const timer = setTimeout(() => finish(false), IMAGE_TIMEOUT_MS);
      image.onload = () => finish(true);
      image.onerror = () => finish(false);
      try { image.src = url; } catch (_) { finish(false); }
    });
    imageProbeCache.set(url, pending);
    if (imageProbeCache.size > 500) imageProbeCache.delete(imageProbeCache.keys().next().value);
    return pending;
  }

  function ensureImageCheckRoot(panel) {
    if (!panel) return null;
    let root = panel.querySelector('[data-sirevya-private-image-checks]');
    if (!root) {
      root = document.createElement('section');
      root.className = 'sirevya-private-image-checks';
      root.dataset.sirevyaPrivateImageChecks = 'true';
      root.setAttribute('aria-live', 'polite');
      const heading = document.createElement('h3');
      heading.textContent = 'Disponibilidad de fotografías';
      const status = document.createElement('p');
      status.dataset.imageCheckStatus = 'true';
      status.textContent = 'La revisión consulta sólo URLs de imagen; usa la misma caché de productos del panel.';
      const list = document.createElement('ul');
      list.dataset.imageCheckList = 'true';
      root.append(heading, status, list);
      panel.append(root);
    }
    imageCheckRoot = root;
    return root;
  }

  async function scanCachedProductImages() {
    const context = currentAuthorizedContext();
    const panel = document.getElementById('sirevyaCatalogHealthPanel');
    if (!context || !panel) return;
    if (contextRef.key && contextRef.key !== context.key) imageProbeCache.clear();
    contextRef.key = context.key;
    const rows = cachedProducts().map(product => ({ product, url: mainImageReference(product) }))
      .filter(item => item.url);
    const distinctUrls = [...new Set(rows.map(item => item.url))];
    const token = ++scanToken;
    const root = ensureImageCheckRoot(panel);
    const status = root?.querySelector('[data-image-check-status]');
    const list = root?.querySelector('[data-image-check-list]');
    if (!status || !list) return;
    list.replaceChildren();
    status.textContent = distinctUrls.length
      ? `Comprobando ${distinctUrls.length} URL(s) de fotografía desde la caché local de productos…`
      : 'No hay fotografías principales para comprobar. El panel superior señala los registros sin imagen.';
    if (!distinctUrls.length) return;

    let cursor = 0;
    const results = new Map();
    const workers = Array.from({ length: Math.min(4, distinctUrls.length) }, async () => {
      while (cursor < distinctUrls.length) {
        const url = distinctUrls[cursor++];
        results.set(url, await probeImage(url));
      }
    });
    await Promise.all(workers);
    if (token !== scanToken || !currentAuthorizedContext()
        || currentAuthorizedContext().key !== context.key
        || !root.isConnected) return;

    const broken = rows.filter(item => results.get(item.url)?.loaded === false);
    const availableUrls = distinctUrls.filter(url => results.get(url)?.loaded === true).length;
    const skippedUrls = distinctUrls.filter(url => results.get(url)?.loaded === null).length;
    const brokenSummary = `${broken.length} producto${broken.length === 1 ? '' : 's'} con fotografía${broken.length === 1 ? '' : 's'} que no carga${broken.length === 1 ? '' : 'n'}`;
    const availableSummary = `${availableUrls} URL${availableUrls === 1 ? '' : 's'} de fotografía disponible${availableUrls === 1 ? '' : 's'}`;
    const skippedSummary = `${skippedUrls} URL${skippedUrls === 1 ? '' : 's'} sin API de comprobación`;
    status.textContent = `${brokenSummary}; ${availableSummary}${skippedUrls ? `; ${skippedSummary}` : ''}. Sin consultas adicionales al catálogo.`;
    for (const item of broken.slice(0, 50)) {
      const row = document.createElement('li');
      const name = String(item.product?.name ?? item.product?.product_name ?? item.product?.title ?? 'Producto sin nombre');
      const code = String(item.product?.code ?? item.product?.sku ?? '');
      const label = document.createElement('span');
      label.textContent = code ? `${name} · ${code}` : name;
      row.append(label);
      if (item.product?.id !== undefined && typeof global.openProduct === 'function') {
        const action = document.createElement('button');
        action.type = 'button';
        action.className = 'softbtn';
        action.textContent = 'Revisar producto';
        action.addEventListener('click', () => {
          if (currentAuthorizedContext()) void global.openProduct(item.product.id);
        });
        row.append(action);
      }
      list.append(row);
    }
    if (!broken.length) {
      const empty = document.createElement('li');
      empty.textContent = 'No se detectaron fotografías principales rotas en los productos revisados.';
      list.append(empty);
    }
  }

  function installImageChecks() {
    const panelStyle = document.createElement('style');
    panelStyle.dataset.sirevyaPrivateImageCheckStyle = 'true';
    panelStyle.textContent = `
      body.sirevya-admin-reference-legacy .sirevya-private-image-checks{margin-top:12px;padding:13px;border:1px solid #ece4e7;border-radius:12px;background:#fff}
      body.sirevya-admin-reference-legacy .sirevya-private-image-checks h3{margin:0 0 7px;color:#26232a;font:700 15px/1.2 Georgia,serif}
      body.sirevya-admin-reference-legacy .sirevya-private-image-checks p{margin:0 0 8px;color:#81767c;font-size:11px;line-height:1.5}
      body.sirevya-admin-reference-legacy .sirevya-private-image-checks ul{display:grid;gap:6px;margin:0;padding:0;list-style:none}
      body.sirevya-admin-reference-legacy .sirevya-private-image-checks li{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px;border:1px solid #f0e8eb;border-radius:8px;color:#51474c;font-size:11px}
      body.sirevya-admin-reference-legacy .sirevya-private-image-checks li button{flex:0 0 auto}
      @media(max-width:600px){body.sirevya-admin-reference-legacy .sirevya-private-image-checks li{align-items:flex-start;flex-direction:column}}
    `;
    document.head?.append(panelStyle);
    if (typeof global.renderProductos === 'function' && !global.renderProductos.__sirevyaPrivateImageHealthWrapped) {
      originalRenderProducts = global.renderProductos;
      wrappedRenderProducts = async function privateSandboxRenderProducts(...args) {
        const result = await originalRenderProducts.apply(this, args);
        if (currentAuthorizedContext()) void scanCachedProductImages().catch(() => {});
        return result;
      };
      wrappedRenderProducts.__sirevyaPrivateImageHealthWrapped = true;
      global.renderProductos = wrappedRenderProducts;
    }
  }

  global.isPrivateSandboxOrigin = isPrivateSandboxOrigin;
  global.__sirevyaPrivateSandboxAdmin = Object.freeze({
    isPrivateSandboxOrigin,
    isExpectedProject,
    currentAuthorizedContext,
    refreshImageHealth: scanCachedProductImages,
    destroy() {
      scanToken += 1;
      removeRecoveryNavigation();
      if (imageCheckRoot?.isConnected) imageCheckRoot.remove();
      imageCheckRoot = null;
      appObserver?.disconnect?.();
      if (wrappedRenderProducts && global.renderProductos === wrappedRenderProducts) global.renderProductos = originalRenderProducts;
      if (wrappedStartApp && global.startApp === wrappedStartApp) global.startApp = originalStartApp;
      if (wrappedLogin && global.login === wrappedLogin) global.login = originalLogin;
      if (wrappedLock && global.lockAdminPanel === wrappedLock) global.lockAdminPanel = originalLock;
      document?.body?.classList?.remove('sirevya-admin-reference-legacy');
      delete global.__sirevyaPrivateSandboxAdmin;
    }
  });

  wrapAuthEntrypoints();
  installImageChecks();
  syncPrivateUi();
  const app = document?.getElementById('app');
  if (typeof global.MutationObserver === 'function' && app) {
    appObserver = new global.MutationObserver(syncPrivateUi);
    appObserver.observe(app, { attributes: true, attributeFilter: ['class'] });
  }
  setTimeout(syncPrivateUi, 0);
})(typeof window !== 'undefined' ? window : null);
