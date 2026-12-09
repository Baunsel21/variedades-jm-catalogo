(() => {
  'use strict';

  // Keep the four-key RPC contract for backwards compatibility; only three sections are customer-configurable.
  const RPC_SECTION_KEYS = Object.freeze(['best_sellers', 'promotions', 'favorites', 'special_offers']);
  const VISIBLE_SECTION_KEYS = Object.freeze(['best_sellers', 'promotions', 'special_offers']);
  const NON_COMMERCIAL_PRODUCT_CODES = new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002']);
  const NON_COMMERCIAL_PRODUCT_NAMES = new Set(['producto sandbox a', 'producto sandbox b']);
  const LINK_TYPES = Object.freeze(['none', 'catalog', 'product', 'category', 'section', 'url']);
  const UPLOAD_BUCKET = 'sirevya-sandbox-admin';
  const VIDEO_UPLOAD_BUCKET = 'sirevya-sandbox-homepage-video';
  const EXPECTED_PROJECT_REF = 'xfrxvpzmderenmudegqt';
  const MAX_WEBP_BYTES = 5 * 1024 * 1024;
  const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
  const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const CATEGORY_ID_PATTERN = /^(0|[1-9][0-9]{0,18})$/;
  const MAX_CATEGORY_ID = '9223372036854775807';
  const state = {
    data: null,
    categories: [],
    products: [],
    loaded: false,
    loading: false,
    saving: false,
    migrationReady: false,
    dirty: false,
    preview: false,
    contextKey: '',
    operation: 0,
    revision: 0,
    uploadKeys: new Set(),
    categoryLoadMessage: '',
    productGalleryByProduct: new Map(),
    productGalleryLoadedIds: new Set(),
    productGalleryContextKey: '',
    productGalleryLoadPromise: null,
    productGalleryNote: '',
    message: '',
    messageKind: ''
  };
  let shell = null;

  const SECTION_LABELS = Object.freeze({
    best_sellers: 'Más vendidos',
    promotions: 'Promociones',
    special_offers: 'Ofertas especiales'
  });
  const LINK_LABELS = Object.freeze({
    none: 'Sin enlace',
    catalog: 'Catálogo',
    product: 'Producto',
    category: 'Categoría',
    section: 'Sección',
    url: 'URL HTTPS'
  });
  const SLIDE_INTERVAL_OPTIONS = Object.freeze([5000, 7000, 10000]);

  function sortByConfiguredOrder(left, right) {
    const leftOrder = Number(left?.sort_order);
    const rightOrder = Number(right?.sort_order);
    const orderDelta = (Number.isFinite(leftOrder) ? leftOrder : 0) - (Number.isFinite(rightOrder) ? rightOrder : 0);
    if (orderDelta) return orderDelta;

    const leftKey = String(left?.category_id ?? left?.id ?? '');
    const rightKey = String(right?.category_id ?? right?.id ?? '');
    if (/^\d+$/.test(leftKey) && /^\d+$/.test(rightKey)) {
      const leftId = BigInt(leftKey);
      const rightId = BigInt(rightKey);
      return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
    }
    return leftKey.localeCompare(rightKey);
  }

  function element(tag, text = '') {
    const node = document.createElement(tag);
    if (text !== '') node.textContent = String(text);
    return node;
  }

  function setAttrs(node, attributes = {}) {
    for (const [name, value] of Object.entries(attributes)) {
      if (value === undefined || value === null || value === false) continue;
      if (name === 'className') node.className = String(value);
      else if (name === 'checked' || name === 'disabled' || name === 'hidden' || name === 'multiple') node[name] = Boolean(value);
      else if (name === 'value') node.value = String(value);
      else node.setAttribute(name, String(value));
    }
    return node;
  }

  function button(label, action, extra = {}) {
    const node = element('button', label);
    node.type = 'button';
    node.className = extra.className || 'softbtn';
    node.dataset.action = action;
    if (extra.disabled) node.disabled = true;
    if (extra.title) node.title = extra.title;
    if (extra.field) node.dataset.field = extra.field;
    if (extra.index !== undefined) node.dataset.index = String(extra.index);
    if (extra.collection) node.dataset.collection = extra.collection;
    if (extra.sectionIndex !== undefined) node.dataset.sectionIndex = String(extra.sectionIndex);
    if (extra.itemIndex !== undefined) node.dataset.itemIndex = String(extra.itemIndex);
    return node;
  }

  function addField(parent, labelText, control, helpText = '') {
    const label = element('label');
    label.className = 'homepage-admin-field';
    const caption = element('span', labelText);
    caption.className = 'homepage-admin-label';
    label.append(caption, control);
    if (helpText) {
      const help = element('small', helpText);
      help.className = 'homepage-admin-help';
      label.append(help);
    }
    parent.append(label);
    return control;
  }

  function makeInput(labelText, value, collection, index, field, options = {}) {
    const input = element('input');
    input.type = options.type || 'text';
    input.value = value == null ? '' : String(value);
    if (options.type === 'checkbox') input.checked = Boolean(value);
    if (options.type === 'number') {
      input.min = String(options.min ?? 0);
      input.max = String(options.max ?? 999);
      input.step = '1';
    }
    if (options.placeholder) input.placeholder = options.placeholder;
    if (options.maxLength) input.maxLength = options.maxLength;
    input.dataset.collection = collection;
    input.dataset.index = String(index);
    input.dataset.field = field;
    if (options.type === 'checkbox') input.setAttribute('aria-label', labelText);
    return addField(options.parent, labelText, input, options.help || '');
  }

  function makeSelect(labelText, value, options, collection, index, field, parent) {
    const select = element('select');
    select.dataset.collection = collection;
    select.dataset.index = String(index);
    select.dataset.field = field;
    for (const option of options) {
      const node = element('option', option.label);
      node.value = String(option.value);
      node.selected = String(option.value) === String(value ?? '');
      select.append(node);
    }
    return addField(parent, labelText, select);
  }

  function makeSlideIntervalSelect(value, parent) {
    const select = element('select');
    select.dataset.configField = 'true';
    select.dataset.field = 'slide_interval_ms';
    for (const interval of SLIDE_INTERVAL_OPTIONS) {
      const option = element('option', `${interval / 1000} segundos`);
      option.value = String(interval);
      option.selected = interval === value;
      select.append(option);
    }
    return addField(parent, 'Duración de cada diapositiva', select, 'Valores permitidos: 5, 7 o 10 segundos.');
  }

  function makeFileInput(labelText, kind, index, field) {
    const wrap = element('label');
    wrap.className = 'homepage-admin-field homepage-admin-upload';
    const caption = element('span', labelText);
    caption.className = 'homepage-admin-label';
    const input = element('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.dataset.uploadKind = kind;
    input.dataset.index = String(index);
    input.dataset.field = field;
    const row = state.data?.[kind]?.[index];
    const rowId = kind === 'banners' ? row?.id : row?.category_id;
    const sandboxProject = isSandboxProject();
    const adminContext = currentContext();
    const converterReady = typeof window.prepareProductImageForUpload === 'function';
    input.disabled = !sandboxProject || !adminContext || !converterReady || state.uploadKeys.has(`${kind}:${rowId}:${field}`);
    if (!sandboxProject) input.title = 'Carga deshabilitada fuera del proyecto Sandbox autorizado.';
    else if (!adminContext) input.title = 'Inicia sesión y verifica permisos administrativos para cargar imágenes.';
    else if (!converterReady) input.title = 'Falta el convertidor obligatorio a WebP.';
    wrap.append(caption, input);
    const note = element('small', !sandboxProject
      ? 'Carga disponible únicamente en el proyecto Sandbox autorizado.'
      : !adminContext
        ? 'Inicia sesión como administrador del proyecto Sandbox para habilitar la carga.'
        : !converterReady
          ? 'La carga requiere el convertidor obligatorio a WebP.'
          : 'Se convierte a WebP. La carga queda restringida a administradores Sandbox; las imágenes del catálogo son públicas para poder mostrarlas.');
    note.className = 'homepage-admin-help';
    wrap.append(note);
    return wrap;
  }

  function makeVideoFileInput(index, rowId) {
    const wrap = element('label');
    wrap.className = 'homepage-admin-field homepage-admin-upload';
    const caption = element('span', 'Subir archivo de video MP4/WebM');
    caption.className = 'homepage-admin-label';
    const input = element('input');
    input.type = 'file';
    input.accept = 'video/mp4,video/webm,.mp4,.webm';
    input.dataset.uploadVideo = 'true';
    input.dataset.index = String(index);
    input.disabled = !isSandboxProject() || !currentContext() || state.uploadKeys.has(`banners:${rowId}:video_url`);
    if (!isSandboxProject()) input.title = 'Carga deshabilitada fuera del proyecto Sandbox autorizado.';
    else if (!currentContext()) input.title = 'Inicia sesión y verifica permisos administrativos para cargar videos.';
    wrap.append(caption, input);
    const note = element('small', 'Solo MP4/WebM válidos de hasta 20 MiB. Sube clips optimizados; el video queda en borrador hasta guardar el banner.');
    note.className = 'homepage-admin-help';
    wrap.append(note);
    return wrap;
  }

  function setStatus(message, kind = '') {
    state.message = String(message || '');
    state.messageKind = kind;
    if (!shell) return;
    shell.status.textContent = state.message;
    shell.status.className = `status homepage-admin-status${kind ? ` ${kind}` : ''}`;
    shell.status.hidden = !state.message;
    syncSaveButton();
  }

  function syncSaveButton() {
    if (!shell) return;
    shell.save.disabled = state.saving || state.loading || state.uploadKeys.size > 0 || !state.loaded || !state.migrationReady || !state.data;
    shell.reload.disabled = state.loading || state.saving || state.uploadKeys.size > 0;
    shell.addBanner.disabled = !state.loaded || state.loading || state.saving;
    shell.previewButton.disabled = !state.loaded || state.loading || !state.data;
    shell.addCategory.disabled = !state.loaded || state.loading || state.saving || !availableCategories().length;
  }

  function injectStyles() {
    if (document.getElementById('storefrontHomepageAdminStyles')) return;
    const style = element('style');
    style.id = 'storefrontHomepageAdminStyles';
    style.textContent = `
      #storefrontHomepageAdmin{display:grid;gap:14px;min-width:0}
      .homepage-admin-header,.homepage-admin-toolbar,.homepage-admin-card-head,.homepage-admin-row-actions,.homepage-admin-inline{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
      .homepage-admin-header{justify-content:space-between}.homepage-admin-header h2{margin:0}.homepage-admin-toolbar{padding:12px;background:var(--surface,#fff);border:1px solid var(--border,#e5e7eb);border-radius:14px}
      .homepage-admin-status{margin:0}.homepage-admin-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px}.homepage-admin-card{min-width:0;padding:15px;background:var(--surface,#fff);border:1px solid var(--border,#e5e7eb);border-radius:15px;box-shadow:0 4px 14px #20152b08}
      .homepage-admin-card h3{margin:0;font-size:16px}.homepage-admin-card-head{justify-content:space-between;margin-bottom:12px}.homepage-admin-card-head .homepage-admin-row-actions{margin-left:auto}
      .homepage-admin-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.homepage-admin-field{display:grid;align-content:start;gap:5px;min-width:0;color:var(--muted,#686473);font-size:12px;font-weight:800}.homepage-admin-field input:not([type=checkbox]):not([type=file]),.homepage-admin-field select{box-sizing:border-box;width:100%;min-width:0;min-height:40px;padding:8px 10px;border:1px solid var(--border,#dedde5);border-radius:9px;background:#fff;color:#282531;font:inherit;font-weight:600}.homepage-admin-field input[type=checkbox]{width:20px;height:20px;accent-color:var(--primary,#7b1730)}.homepage-admin-label{display:block}.homepage-admin-help{font-size:11px;line-height:1.4;font-weight:500}.homepage-admin-upload input{width:100%;font-size:12px}.homepage-admin-actions{display:flex;gap:8px;flex-wrap:wrap}.homepage-admin-active{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:800;color:#383440}.homepage-admin-image-preview{display:block;max-width:100%;max-height:140px;object-fit:contain;border:1px solid var(--border,#e5e7eb);border-radius:10px;background:#fafafa;margin:8px 0}.homepage-admin-product-list{display:grid;gap:7px;margin-top:10px}.homepage-admin-product-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 9px;border:1px solid var(--border,#e5e7eb);border-radius:9px;background:#faf9fb}.homepage-admin-product-name{min-width:0;overflow-wrap:anywhere;font-size:12px;font-weight:700}.homepage-admin-empty{padding:11px;border:1px dashed var(--border,#d4d1dc);border-radius:10px;color:var(--muted,#686473);font-size:12px}.homepage-admin-preview{display:grid;gap:12px;padding:15px;border:2px solid #dfd8e8;border-radius:15px;background:#fcfbfd}.homepage-admin-preview[hidden]{display:none!important}.homepage-admin-preview h3{margin:0}.homepage-admin-preview-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:9px}.homepage-admin-preview-item{min-width:0;padding:10px;border:1px solid var(--border,#e5e7eb);border-radius:11px;background:#fff}.homepage-admin-preview-item img{display:block;width:100%;height:115px;object-fit:cover;border-radius:8px;margin-bottom:8px;background:#f4f3f5}.homepage-admin-preview-item p{margin:5px 0;font-size:12px;overflow-wrap:anywhere}.homepage-admin-section-products{margin:7px 0 0;padding-left:19px;font-size:12px}.homepage-admin-preview-note{margin:0;color:var(--muted,#686473);font-size:12px}
      @media(max-width:780px){.homepage-admin-grid,.homepage-admin-fields{grid-template-columns:1fr}.homepage-admin-card{padding:12px}.homepage-admin-header{align-items:flex-start;flex-direction:column}.homepage-admin-toolbar{align-items:stretch}.homepage-admin-toolbar button{flex:1}.homepage-admin-card-head{align-items:flex-start}.homepage-admin-product-row{align-items:flex-start;flex-direction:column}.homepage-admin-product-row .homepage-admin-row-actions{width:100%}.homepage-admin-product-row .homepage-admin-row-actions button{flex:1}}
      /* Sirevya admin visual finish: grouped controls, clearer hierarchy and mobile-friendly editing. */
      #storefrontHomepageAdmin{--homepage-ruby:#7b1730;--homepage-ruby-dark:#5b1024;--homepage-blush:#fff5f7;--homepage-line:#eadde2;gap:18px}
      #storefrontHomepageAdmin .homepage-admin-header{padding:4px 2px 10px;border-bottom:1px solid var(--homepage-line)}
      #storefrontHomepageAdmin .homepage-admin-header h2{color:#29242a;font-family:Georgia,'Times New Roman',serif;font-size:clamp(25px,3vw,34px);font-weight:500;letter-spacing:-.025em}
      #storefrontHomepageAdmin .homepage-admin-header .muted{max-width:70ch;line-height:1.55}
      #storefrontHomepageAdmin .homepage-admin-toolbar{position:sticky;top:8px;z-index:4;gap:9px;padding:12px;border:1px solid var(--homepage-line);border-radius:16px;background:rgba(255,255,255,.96);box-shadow:0 8px 24px rgba(48,24,34,.07);backdrop-filter:blur(12px)}
      #storefrontHomepageAdmin .homepage-admin-toolbar button{min-height:42px;padding:9px 15px;border-radius:11px;font-weight:750}
      #storefrontHomepageAdmin .homepage-admin-toolbar button.primary{background:var(--homepage-ruby);border-color:var(--homepage-ruby);box-shadow:0 5px 13px rgba(123,23,48,.13)}
      #storefrontHomepageAdmin .homepage-admin-toolbar button.primary:hover{background:var(--homepage-ruby-dark)}
      #storefrontHomepageAdmin .homepage-admin-toolbar button.softbtn{border:1px solid var(--homepage-line);background:#fff;color:#51464c}
      #storefrontHomepageAdmin .homepage-admin-toolbar select{min-width:180px;min-height:42px;padding:8px 12px;border:1px solid var(--homepage-line);border-radius:11px;background:#fff;color:#302a30}
      #storefrontHomepageAdmin .homepage-admin-card{padding:17px;border:1px solid var(--homepage-line);border-radius:17px;background:#fff;box-shadow:0 8px 24px rgba(48,24,34,.045)}
      #storefrontHomepageAdmin .homepage-admin-card h3{color:#302830;font-size:16px;font-weight:800}
      #storefrontHomepageAdmin .homepage-admin-fields{gap:12px}
      #storefrontHomepageAdmin .homepage-admin-field{gap:7px;color:#655960;font-size:12px;font-weight:750}
      #storefrontHomepageAdmin .homepage-admin-field input:not([type=checkbox]):not([type=file]),#storefrontHomepageAdmin .homepage-admin-field select{min-height:43px;padding:9px 12px;border:1px solid var(--homepage-line);border-radius:10px;color:#302a30}
      #storefrontHomepageAdmin .homepage-admin-field input:focus,#storefrontHomepageAdmin .homepage-admin-field select:focus,#storefrontHomepageAdmin .homepage-admin-toolbar select:focus{outline:3px solid rgba(123,23,48,.12);border-color:#c58b9b}
      #storefrontHomepageAdmin .homepage-admin-row-actions button,#storefrontHomepageAdmin .homepage-admin-inline button{min-width:38px;min-height:38px;border:1px solid var(--homepage-line);border-radius:10px;background:#fff;color:var(--homepage-ruby);font-weight:800}
      #storefrontHomepageAdmin .homepage-admin-product-row{padding:10px 12px;border:1px solid var(--homepage-line);border-radius:11px;background:#fffafb}
      #storefrontHomepageAdmin .homepage-admin-preview{padding:18px;border:1px solid #e2cbd3;border-radius:17px;background:linear-gradient(145deg,#fff,#fff7f9)}
      #storefrontHomepageAdmin .homepage-admin-preview-item{border:1px solid var(--homepage-line);border-radius:13px;box-shadow:0 4px 14px rgba(48,24,34,.035)}
      #storefrontHomepageAdmin .homepage-admin-image-preview{border-radius:12px;background:#fbf6f7}
      #storefrontHomepageAdmin .homepage-admin-empty{border-color:#d8bac4;background:#fff9fb;line-height:1.5}
      #storefrontHomepageAdmin .homepage-admin-status{padding:10px 13px;border-radius:11px}
      #storefrontHomepageAdmin button:focus-visible,#storefrontHomepageAdmin input:focus-visible,#storefrontHomepageAdmin select:focus-visible{outline:3px solid rgba(123,23,48,.22);outline-offset:2px}
      @media(max-width:780px){#storefrontHomepageAdmin .homepage-admin-toolbar{position:static;padding:10px}#storefrontHomepageAdmin .homepage-admin-card{padding:13px}#storefrontHomepageAdmin .homepage-admin-toolbar select{width:100%}}
    `;
    document.head.append(style);
  }

  function buildShell() {
    const mount = document.getElementById('storefrontHomepageAdmin');
    if (!mount || shell) return;
    injectStyles();
    const header = element('div');
    header.className = 'homepage-admin-header';
    const title = element('h2', 'Página de inicio');
    title.id = 'homepageTitle';
    const intro = element('p', 'Administra banners, categorías destacadas y secciones del catálogo. Los cambios se guardan exclusivamente mediante el RPC administrativo.');
    intro.className = 'muted';
    intro.style.margin = '4px 0 0';
    const headerText = element('div');
    headerText.append(title, intro);
    header.append(headerText);

    const status = element('div');
    status.className = 'status homepage-admin-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.hidden = true;

    const toolbar = element('div');
    toolbar.className = 'homepage-admin-toolbar';
    const addBanner = button('＋ Banner', 'add-banner', { className: 'primary' });
    const addCategory = button('＋ Añadir mosaico', 'add-category', { className: 'softbtn' });
    const categoryPicker = element('select');
    categoryPicker.setAttribute('aria-label', 'Elegir categoría existente');
    categoryPicker.dataset.categoryPicker = 'true';
    const previewButton = button('Vista previa local', 'toggle-preview', { className: 'softbtn' });
    const reload = button('Recargar', 'reload', { className: 'softbtn' });
    const save = button('Guardar cambios', 'save', { className: 'primary' });
    toolbar.append(addBanner, categoryPicker, addCategory, previewButton, reload, save);

    const preview = element('div');
    preview.className = 'homepage-admin-preview';
    preview.hidden = true;
    preview.setAttribute('aria-label', 'Vista previa local de la página de inicio');
    const banners = element('div');
    banners.className = 'homepage-admin-grid';
    const categories = element('div');
    categories.className = 'homepage-admin-grid';
    const sections = element('div');
    sections.className = 'homepage-admin-grid';
    const editors = element('div');
    editors.className = 'homepage-admin-grid';
    mount.replaceChildren(header, status, toolbar, preview, editors);
    shell = { mount, status, toolbar, addBanner, categoryPicker, addCategory, previewButton, reload, save, preview, banners, categories, sections, editors };
    shell.rootEvents = {
      click: onClick,
      input: onInput,
      change: onChange
    };
    mount.addEventListener('click', shell.rootEvents.click);
    mount.addEventListener('input', shell.rootEvents.input);
    mount.addEventListener('change', shell.rootEvents.change);
    setStatus('', '');
    syncSaveButton();
  }

  function isUuid(value) {
    return UUID_PATTERN.test(String(value || ''));
  }

  function isCategoryId(value) {
    const id = String(value ?? '');
    return CATEGORY_ID_PATTERN.test(id) && (id.length < 19 || id <= MAX_CATEGORY_ID);
  }

  function safeHttpsUrl(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    try {
      const url = new URL(text);
      if (url.protocol !== 'https:' || url.username || url.password) return '';
      return url.href;
    } catch {
      return '';
    }
  }

  function safeVideoUrl(value) {
    const safe = safeHttpsUrl(value);
    if (!safe) return '';
    try {
      const url = new URL(safe);
      return !url.search && !url.hash && /\.(mp4|webm)$/i.test(url.pathname) ? url.href : '';
    } catch {
      return '';
    }
  }

  function isSandboxProject() {
    try {
      const host = new URL(SUPABASE_URL).hostname.toLowerCase();
      return host.split('.')[0] === EXPECTED_PROJECT_REF;
    } catch {
      return false;
    }
  }

  function currentContext() {
    const userId = String(adminSessionUserId || '');
    const authEpoch = Number(adminAuthEpoch);
    if (!sb || !userId || !adminSessionAuthorized || typeof adminAuthOperationStillCurrent !== 'function') return null;
    if (!adminAuthOperationStillCurrent(userId, authEpoch)) return null;
    return {
      userId,
      authEpoch,
      key: `${userId}:${authEpoch}`,
      isCurrent: () => adminAuthOperationStillCurrent(userId, authEpoch)
    };
  }

  async function assertAdminContext(context) {
    if (!context || !context.isCurrent()) throw new Error('La sesión administrativa cambió. No se completó la operación.');
    if (typeof assertCurrentAdminAuthorization !== 'function') throw new Error('No está disponible la verificación de autorización administrativa.');
    try {
      await assertCurrentAdminAuthorization(context.userId, context.authEpoch);
    } catch (error) {
      if (!context.isCurrent()) throw new Error('La sesión administrativa cambió. No se completó la operación.');
      if (error?.code === 'ADMIN_AUTH_INVALID') {
        lockAdminPanel('La cuenta ya no tiene autorización administrativa.');
        void sb.auth.signOut({ scope: 'local' }).catch(() => {});
      }
      throw error;
    }
    if (!context.isCurrent()) throw new Error('La sesión administrativa cambió. No se completó la operación.');
  }

  function displayError(error, operation) {
    const message = String(error?.message || error || 'Error inesperado.');
    if (/admin_get_homepage_config|admin_save_homepage_config|schema cache|could not find the function|function .* does not exist|pgrst202/i.test(message) || /PGRST202|42883/.test(String(error?.code || ''))) {
      state.migrationReady = false;
      return `La migración de configuración de inicio no está instalada o sus RPC no están disponibles (${operation}). No se habilitó Guardar cambios. Detalle: ${message}`;
    }
    return `No se pudo ${operation}: ${message}`;
  }

  function unwrapRpcData(data) {
    if (Array.isArray(data) && data.length === 1) return data[0];
    return data;
  }

  function normalizeConfig(raw) {
    const config = unwrapRpcData(raw);
    if (!config || typeof config !== 'object' || Number(config.version) !== 1) throw new Error('La respuesta no cumple la versión 1 del contrato de configuración de inicio.');
    if (!Array.isArray(config.banners) || !Array.isArray(config.categories) || !Array.isArray(config.sections)) throw new Error('La respuesta no incluye las listas requeridas de banners, categorías y secciones.');
    const sectionsByKey = new Map();
    for (const row of config.sections) {
      if (!RPC_SECTION_KEYS.includes(row?.key) || sectionsByKey.has(row.key)) throw new Error('La configuración contiene una sección desconocida o duplicada.');
      if (!Array.isArray(row.product_ids) || row.product_ids.some(id => !isUuid(id))) throw new Error('La configuración contiene identificadores de producto no válidos.');
      sectionsByKey.set(row.key, {
        key: row.key,
        title: String(row.title || ''),
        active: row.key !== 'favorites' && row.active === true,
        product_limit: clampInteger(row.product_limit, 1, 12, 8),
        show_view_more: row.key !== 'favorites' && row.show_view_more === true,
        sort_order: row.key === 'favorites' ? 99 : clampInteger(row.sort_order, 0, 99, 0),
        layout: row.layout === 'grid' ? 'grid' : 'rail',
        product_ids: [...new Set(row.product_ids.map(String))]
      });
    }
    if (RPC_SECTION_KEYS.some(key => !sectionsByKey.has(key))) throw new Error('La configuración interna de inicio está incompleta.');
    const orderedSections = RPC_SECTION_KEYS.map(key => sectionsByKey.get(key)).sort((left, right) =>
      left.sort_order - right.sort_order || RPC_SECTION_KEYS.indexOf(left.key) - RPC_SECTION_KEYS.indexOf(right.key));
    orderedSections.forEach((row, index) => { row.sort_order = index; });
    return {
      version: 1,
      slide_interval_ms: normalizeSlideInterval(config.slide_interval_ms),
      banners: config.banners.map((row, index) => ({
        id: String(row?.id || crypto.randomUUID()),
        title: String(row?.title || ''),
        subtitle: String(row?.subtitle || ''),
        image_url: String(row?.image_url || ''),
        mobile_image_url: String(row?.mobile_image_url || ''),
        media_type: row?.media_type === 'video' ? 'video' : 'image',
        video_url: String(row?.video_url || ''),
        alt_text: String(row?.alt_text || ''),
        button_label: String(row?.button_label || ''),
        link_type: row?.link_type === 'section' && row?.link_section_key === 'favorites' ? 'none' : (LINK_TYPES.includes(row?.link_type) ? row.link_type : 'none'),
        link_product_id: row?.link_product_id == null ? null : String(row.link_product_id),
        link_category_id: row?.link_category_id == null ? null : String(row.link_category_id),
        link_section_key: VISIBLE_SECTION_KEYS.includes(row?.link_section_key) ? row.link_section_key : null,
        external_url: String(row?.external_url || ''),
        sort_order: clampInteger(row?.sort_order, 0, 999, index),
        active: row?.active === true
      })),
      categories: config.categories.map((row, index) => ({
        category_id: String(row?.category_id || ''),
        display_name: String(row?.display_name || ''),
        image_url: String(row?.image_url || ''),
        alt_text: String(row?.alt_text || ''),
        is_featured: row?.is_featured === true,
        sort_order: clampInteger(row?.sort_order, 0, 999, index),
        active: row?.active === true
      })),
      sections: orderedSections
    };
  }

  function clampInteger(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(min, Math.min(max, Math.trunc(number)));
  }

  function normalizeSlideInterval(value) {
    const interval = Number(value);
    return SLIDE_INTERVAL_OPTIONS.includes(interval) ? interval : 7000;
  }

  function saveSlideInterval(value) {
    const interval = Number(value);
    if (!SLIDE_INTERVAL_OPTIONS.includes(interval)) throw new Error('El intervalo de diapositivas debe ser 5, 7 o 10 segundos.');
    return interval;
  }

  function isCommercialHomepageProduct(product) {
    const code = String(product?.code || '').trim().toUpperCase();
    const name = String(product?.name || product?.product_name || product?.title || '').trim().replace(/\s+/g, ' ').toLowerCase();
    return !NON_COMMERCIAL_PRODUCT_CODES.has(code) && !NON_COMMERCIAL_PRODUCT_NAMES.has(name);
  }

  function isNonCommercialHomepageProductId(id) {
    const product = (Array.isArray(productos) ? productos : []).find(row => String(row?.id || '') === String(id || ''));
    return !!product && !isCommercialHomepageProduct(product);
  }

  function productOptions() {
    const source = Array.isArray(productos) ? productos : [];
    return source.filter(row => isUuid(row?.id) && isCommercialHomepageProduct(row)).map(row => ({
      id: String(row.id),
      name: String(row.name || row.product_name || row.title || row.code || 'Producto sin nombre'),
      code: String(row.code || '')
    }));
  }

  function availableCategories() {
    const selected = new Set((state.data?.categories || []).map(row => String(row.category_id)));
    return state.categories.filter(row => isCategoryId(row.id) && !selected.has(String(row.id)));
  }

  function updateCategoryPicker() {
    if (!shell) return;
    const picker = shell.categoryPicker;
    const previous = picker.value;
    picker.replaceChildren();
    const placeholder = element('option', state.categories.length ? 'Elegir categoría existente…' : 'No hay categorías disponibles');
    placeholder.value = '';
    picker.append(placeholder);
    for (const record of availableCategories()) {
      const option = element('option', record.name);
      option.value = String(record.id);
      picker.append(option);
    }
    if ([...picker.options].some(option => option.value === previous)) picker.value = previous;
    else picker.value = '';
    picker.disabled = !availableCategories().length || state.loading || state.saving;
    syncSaveButton();
  }

  function readImagePreview(url, alt) {
    const safe = safeHttpsUrl(url);
    if (!safe) return null;
    const image = element('img');
    image.className = 'homepage-admin-image-preview';
    image.src = safe;
    image.alt = String(alt || 'Vista previa de imagen');
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    return image;
  }

  function readResponsiveImagePreview(desktopUrl, mobileUrl, alt) {
    const desktop = safeHttpsUrl(desktopUrl);
    const mobile = safeHttpsUrl(mobileUrl);
    const fallback = desktop || mobile;
    if (!fallback) return null;
    const image = readImagePreview(fallback, alt);
    if (!image || !mobile || mobile === fallback) return image;

    const source = element('source');
    source.setAttribute('media', '(max-width: 780px)');
    source.setAttribute('srcset', mobile);
    const picture = element('picture');
    picture.className = 'homepage-admin-preview-media';
    picture.append(source, image);
    image.className = 'homepage-admin-preview-responsive-image';
    return picture;
  }

  function readVideoPreview(url, poster, label) {
    const safe = safeVideoUrl(url);
    if (!safe) return null;
    const video = element('video');
    video.className = 'homepage-admin-video-preview';
    video.src = safe;
    video.poster = safeHttpsUrl(poster);
    video.controls = true;
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.style.maxWidth = '100%';
    video.style.maxHeight = '180px';
    video.setAttribute('aria-label', String(label || 'Vista previa del video'));
    return video;
  }

  function makeActiveControl(row, collection, index, label) {
    const wrap = element('label');
    wrap.className = 'homepage-admin-active';
    const input = element('input');
    input.type = 'checkbox';
    input.checked = row.active === true;
    input.dataset.collection = collection;
    input.dataset.index = String(index);
    input.dataset.field = 'active';
    input.setAttribute('aria-label', label);
    wrap.append(input, element('span', 'Activo'));
    return wrap;
  }

  function makeActions(collection, index, count) {
    const wrap = element('div');
    wrap.className = 'homepage-admin-row-actions';
    wrap.append(
      button('↑', 'move-item', { collection, index, itemIndex: 0, title: 'Mover hacia arriba', disabled: index <= 0 }),
      button('↓', 'move-item', { collection, index, itemIndex: 1, title: 'Mover hacia abajo', disabled: index >= count - 1 }),
      button('Quitar', 'remove-item', { collection, index, className: 'dangerbtn' })
    );
    return wrap;
  }

  function renderBanner(row, index, total) {
    const card = element('article');
    card.className = 'homepage-admin-card';
    const head = element('div');
    head.className = 'homepage-admin-card-head';
    head.append(element('h3', `Banner ${index + 1}`), makeActiveControl(row, 'banners', index, `Activar banner ${index + 1}`), makeActions('banners', index, total));
    const fields = element('div');
    fields.className = 'homepage-admin-fields';
    makeInput('Título', row.title, 'banners', index, 'title', { parent: fields, maxLength: 120 });
    makeInput('Subtítulo', row.subtitle, 'banners', index, 'subtitle', { parent: fields, maxLength: 240 });
    makeInput('Texto del botón', row.button_label, 'banners', index, 'button_label', { parent: fields, maxLength: 40 });
    makeInput('Texto alternativo', row.alt_text, 'banners', index, 'alt_text', { parent: fields, maxLength: 200 });
    makeInput('Orden', row.sort_order, 'banners', index, 'sort_order', { parent: fields, type: 'number', min: 0, max: 999 });
    makeInput('URL de imagen principal / poster de respaldo', row.image_url, 'banners', index, 'image_url', { parent: fields, maxLength: 2048, placeholder: 'https://…' });
    makeInput('URL de imagen móvil / poster móvil', row.mobile_image_url, 'banners', index, 'mobile_image_url', { parent: fields, maxLength: 2048, placeholder: 'https://…' });
    makeSelect('Tipo de banner', row.media_type || 'image', [
      { value: 'image', label: 'Imagen' },
      { value: 'video', label: 'Video MP4/WebM' }
    ], 'banners', index, 'media_type', fields);
    if (row.media_type === 'video') {
      makeInput('URL directa del video (HTTPS)', row.video_url, 'banners', index, 'video_url', {
        parent: fields, maxLength: 2048, placeholder: 'https://…/video.mp4',
        help: 'Solo archivos públicos MP4 o WebM, sin credenciales ni parámetros. También puedes subir un clip optimizado de hasta 20 MiB.'
      });
    }
    const targetOptions = LINK_TYPES.map(value => ({ value, label: LINK_LABELS[value] }));
    const target = makeSelect('Destino del botón', row.link_type, targetOptions, 'banners', index, 'link_type', fields);
    target.dataset.linkTypeControl = 'true';
    if (row.link_type === 'product') {
      makeSelect('Producto de destino', row.link_product_id || '', [{ value: '', label: 'Elegir producto…' }, ...state.products.map(item => ({ value: item.id, label: item.code ? `${item.name} · ${item.code}` : item.name }))], 'banners', index, 'link_product_id', fields);
    } else if (row.link_type === 'category') {
      makeSelect('Categoría de destino', row.link_category_id || '', [{ value: '', label: 'Elegir categoría…' }, ...state.categories.map(item => ({ value: item.id, label: item.name }))], 'banners', index, 'link_category_id', fields);
    } else if (row.link_type === 'section') {
      makeSelect('Sección de destino', row.link_section_key || '', [{ value: '', label: 'Elegir sección…' }, ...VISIBLE_SECTION_KEYS.map(key => ({ value: key, label: SECTION_LABELS[key] }))], 'banners', index, 'link_section_key', fields);
    } else if (row.link_type === 'url') {
      makeInput('URL externa (HTTPS)', row.external_url, 'banners', index, 'external_url', { parent: fields, maxLength: 2048, placeholder: 'https://…', help: 'Solo se aceptan direcciones HTTPS seguras.' });
    }
    card.append(head, fields);
    const uploads = element('div');
    uploads.className = 'homepage-admin-inline';
    uploads.append(makeFileInput(row.media_type === 'video' ? 'Subir poster de respaldo' : 'Subir imagen principal', 'banners', index, 'image_url'), makeFileInput('Subir imagen móvil / poster móvil', 'banners', index, 'mobile_image_url'));
    if (row.media_type === 'video') uploads.append(makeVideoFileInput(index, row.id));
    card.append(uploads);
    const preview = row.media_type === 'video'
      ? readVideoPreview(row.video_url, row.image_url, row.alt_text || row.title)
      : readImagePreview(row.image_url, row.alt_text || row.title);
    if (preview) card.append(preview);
    return card;
  }

  function renderCategory(row, index, total) {
    const record = state.categories.find(item => String(item.id) === String(row.category_id));
    const card = element('article');
    card.className = 'homepage-admin-card';
    const head = element('div');
    head.className = 'homepage-admin-card-head';
    head.append(element('h3', record?.name || row.display_name || `Categoría ${index + 1}`), makeActiveControl(row, 'categories', index, `Activar categoría ${index + 1}`));
    const feature = element('label');
    feature.className = 'homepage-admin-active';
    const checkbox = element('input');
    checkbox.type = 'checkbox';
    checkbox.checked = row.is_featured === true;
    checkbox.dataset.collection = 'categories';
    checkbox.dataset.index = String(index);
    checkbox.dataset.field = 'is_featured';
    checkbox.setAttribute('aria-label', `Marcar ${row.display_name || record?.name || 'categoría'} como destacada`);
    feature.append(checkbox, element('span', 'Destacada'));
    head.append(feature, makeActions('categories', index, total));
    const fields = element('div');
    fields.className = 'homepage-admin-fields';
    makeInput('Nombre visible', row.display_name, 'categories', index, 'display_name', { parent: fields, maxLength: 80 });
    makeInput('Texto alternativo', row.alt_text, 'categories', index, 'alt_text', { parent: fields, maxLength: 200 });
    makeInput('URL de imagen', row.image_url, 'categories', index, 'image_url', { parent: fields, maxLength: 2048, placeholder: 'https://…' });
    makeInput('Orden', row.sort_order, 'categories', index, 'sort_order', { parent: fields, type: 'number', min: 0, max: 999 });
    card.append(head, fields, makeFileInput('Subir imagen de categoría', 'categories', index, 'image_url'));
    const preview = readImagePreview(row.image_url, row.alt_text || row.display_name);
    if (preview) card.append(preview);
    return card;
  }

  function productName(id) {
    return state.products.find(item => item.id === String(id))?.name || String(id);
  }

  function isOptionalProductGalleryTableMissing(error) {
    const code = String(error?.code || '');
    const message = String(error?.message || error || '');
    return code === '42P01' || code === 'PGRST205'
      || /relation [^\n]*product_images[^\n]*does not exist|could not find the table [^\n]*product_images/i.test(message);
  }

  async function loadProductGalleryForPreview(context) {
    if (!context || !state.preview || !state.data || !isSandboxProject()) return false;
    if (state.contextKey !== context.key || !context.isCurrent()) return false;
    if (state.productGalleryContextKey !== context.key) {
      state.productGalleryByProduct = new Map();
      state.productGalleryLoadedIds = new Set();
      state.productGalleryNote = '';
      state.productGalleryContextKey = context.key;
    }
    if (state.productGalleryLoadPromise) {
      await state.productGalleryLoadPromise;
      if (state.contextKey !== context.key || !context.isCurrent()) return false;
    }
    const ids = [...new Set(state.data.sections.flatMap(section => section.product_ids || []).map(String).filter(isUuid))];
    const pendingIds = ids.filter(id => !state.productGalleryLoadedIds.has(id));
    if (!pendingIds.length) return true;

    const operation = state.operation;
    const sessionKey = context.key;
    const task = (async () => {
      await assertAdminContext(context);
      for (let start = 0; start < pendingIds.length; start += 100) {
        const batch = pendingIds.slice(start, start + 100);
        let offset = 0;
        let completed = false;
        for (let page = 0; page < 20; page += 1) {
          const response = await sb.from('product_images')
            .select('product_id,image_path,sort_order')
            .in('product_id', batch)
            .order('sort_order', { ascending: true })
            .range(offset, offset + 499);
          if (!context.isCurrent() || state.contextKey !== sessionKey || state.operation !== operation) return false;
          if (response?.error) {
            if (isOptionalProductGalleryTableMissing(response.error)) {
              state.productGalleryNote = 'La galería adicional no está instalada en este esquema; la vista previa usa la foto principal del catálogo.';
              pendingIds.forEach(id => state.productGalleryLoadedIds.add(id));
              completed = true;
              break;
            }
            throw response.error;
          }
          const rows = Array.isArray(response?.data) ? response.data : [];
          for (const row of rows) {
            const id = String(row?.product_id || '');
            const path = String(row?.image_path || '').trim();
            if (!isUuid(id) || !batch.includes(id) || !path) continue;
            const existing = state.productGalleryByProduct.get(id) || [];
            if (!existing.includes(path)) existing.push(path);
            state.productGalleryByProduct.set(id, existing);
          }
          if (rows.length < 500) {
            completed = true;
            break;
          }
          offset += 500;
        }
        if (!completed) throw new Error('La galería de productos supera el límite de lectura segura para la vista previa.');
        if (!context.isCurrent() || state.contextKey !== sessionKey || state.operation !== operation) return false;
      }
      pendingIds.forEach(id => state.productGalleryLoadedIds.add(id));
      state.productGalleryNote = '';
      return true;
    })();
    state.productGalleryLoadPromise = task;
    try {
      return await task;
    } catch (error) {
      if (context.isCurrent() && state.contextKey === sessionKey && state.operation === operation) {
        state.productGalleryNote = 'No se pudo leer la galería completa desde Supabase; se muestran las fotos principales disponibles. ' + String(error?.message || error);
      }
      return false;
    } finally {
      if (state.productGalleryLoadPromise === task) state.productGalleryLoadPromise = null;
    }
  }

  function productPreviewData(id) {
    const product = (Array.isArray(productos) ? productos : []).find(row => String(row?.id) === String(id));
    if (!product) return { name: 'Producto no disponible en el catálogo', imageUrl: '', salePrice: null, promoPrice: null, stock: null };
    if (!isCommercialHomepageProduct(product)) return { name: 'Producto de prueba Sandbox (excluido del contenido comercial)', imageUrl: '', salePrice: null, promoPrice: null, stock: null };
    let imageUrl = '';
    try {
      const galleryImages = typeof productImages === 'function' ? productImages(product) : [];
      const reference = String(product.image_url || '').trim();
      const fallbackImage = reference && typeof getImageUrl === 'function' ? getImageUrl(reference) : reference;
      const cachedPaths = state.productGalleryByProduct.get(String(id)) || [];
      const cachedGallery = cachedPaths.map(path => typeof getImageUrl === 'function' ? getImageUrl(path) : path);
      const inlinePaths = Array.isArray(product.image_paths) ? product.image_paths : [];
      const candidates = [...(Array.isArray(galleryImages) ? galleryImages : []), ...cachedGallery, ...inlinePaths, fallbackImage];
      imageUrl = candidates.map(safeHttpsUrl).find(Boolean) || '';
    } catch { imageUrl = ''; }
    const rawPrice = product.sale_price;
    const numericPrice = Number(rawPrice);
    const hasPrice = rawPrice !== null && rawPrice !== undefined && String(rawPrice).trim() !== '';
    const salePrice = hasPrice && Number.isFinite(numericPrice) && numericPrice >= 0 ? numericPrice : null;
    const rawPromoPrice = typeof productPromotionPrice === 'function' ? productPromotionPrice(product) : null;
    const promoPrice = salePrice !== null && Number.isFinite(rawPromoPrice) && rawPromoPrice > 0 && rawPromoPrice < salePrice
      ? rawPromoPrice
      : null;
    const rawStock = typeof saleAvailableQuantity === 'function'
      ? saleAvailableQuantity(product)
      : typeof productStockTotal === 'function' ? productStockTotal(product) : null;
    const stock = Number.isSafeInteger(rawStock) && rawStock >= 0 ? rawStock : null;
    return {
      name: String(product.name || product.product_name || product.title || product.code || 'Producto sin nombre'),
      imageUrl,
      salePrice,
      promoPrice,
      stock
    };
  }

  function renderSection(row, index) {
    const card = element('article');
    card.className = 'homepage-admin-card';
    const head = element('div');
    head.className = 'homepage-admin-card-head';
    const sectionActions = element('div');
    sectionActions.className = 'homepage-admin-row-actions';
    sectionActions.append(
      button('↑', 'move-item', { collection: 'sections', index, itemIndex: 0, title: 'Mover sección hacia arriba', disabled: index <= 0 }),
      button('↓', 'move-item', { collection: 'sections', index, itemIndex: 1, title: 'Mover sección hacia abajo', disabled: index >= VISIBLE_SECTION_KEYS.length - 1 })
    );
    head.append(element('h3', SECTION_LABELS[row.key] || row.key), makeActiveControl(row, 'sections', index, `Mostrar ${SECTION_LABELS[row.key] || row.key}`), sectionActions);
    const fields = element('div');
    fields.className = 'homepage-admin-fields';
    makeInput('Título visible', row.title, 'sections', index, 'title', { parent: fields, maxLength: 80 });
    makeInput('Límite de productos (1–12)', row.product_limit, 'sections', index, 'product_limit', { parent: fields, type: 'number', min: 1, max: 12 });
    makeSelect('Diseño', row.layout, [{ value: 'rail', label: 'Carrusel horizontal' }, { value: 'grid', label: 'Cuadrícula' }], 'sections', index, 'layout', fields);
    const viewMore = element('label');
    viewMore.className = 'homepage-admin-active';
    const moreInput = element('input');
    moreInput.type = 'checkbox';
    moreInput.checked = row.show_view_more === true;
    moreInput.dataset.collection = 'sections';
    moreInput.dataset.index = String(index);
    moreInput.dataset.field = 'show_view_more';
    moreInput.setAttribute('aria-label', `Mostrar enlace ver más en ${SECTION_LABELS[row.key]}`);
    viewMore.append(moreInput, element('span', 'Mostrar “Ver más”'));
    fields.append(viewMore);
    const productPicker = element('select');
    productPicker.dataset.productPicker = String(index);
    productPicker.setAttribute('aria-label', `Seleccionar producto para ${SECTION_LABELS[row.key]}`);
    const placeholder = element('option', 'Elegir producto…');
    placeholder.value = '';
    productPicker.append(placeholder);
    for (const item of state.products.filter(product => !row.product_ids.includes(product.id))) {
      const option = element('option', item.code ? `${item.name} · ${item.code}` : item.name);
      option.value = item.id;
      productPicker.append(option);
    }
    const productTools = element('div');
    productTools.className = 'homepage-admin-inline';
    productTools.append(productPicker, button('Agregar producto', 'section-add-product', { sectionIndex: index, className: 'softbtn', disabled: productPicker.options.length <= 1 }));
    const list = element('div');
    list.className = 'homepage-admin-product-list';
    if (!row.product_ids.length) {
      const empty = element('p', 'Sin productos seleccionados.');
      empty.className = 'homepage-admin-empty';
      list.append(empty);
    }
    row.product_ids.forEach((id, productIndex) => {
      const line = element('div');
      line.className = 'homepage-admin-product-row';
      const name = element('span', `${productIndex + 1}. ${productName(id)}`);
      name.className = 'homepage-admin-product-name';
      const actions = element('div');
      actions.className = 'homepage-admin-row-actions';
      actions.append(
        button('↑', 'move-product', { sectionIndex: index, itemIndex: productIndex, title: 'Mover producto hacia arriba', disabled: productIndex === 0 }),
        button('↓', 'move-product', { sectionIndex: index, itemIndex: productIndex, title: 'Mover producto hacia abajo', disabled: productIndex === row.product_ids.length - 1 }),
        button('Quitar', 'remove-product', { sectionIndex: index, itemIndex: productIndex, className: 'dangerbtn' })
      );
      line.append(name, actions);
      list.append(line);
    });
    card.append(head, fields, productTools, list);
    return card;
  }

  function renderEditors() {
    if (!shell || !state.data) return;
    state.products = productOptions();
    shell.editors.replaceChildren();
    const settings = element('section');
    settings.className = 'homepage-admin-card';
    const settingsHead = element('div');
    settingsHead.className = 'homepage-admin-card-head';
    settingsHead.append(element('h3', 'Configuración de la portada'));
    const settingsGrid = element('div');
    settingsGrid.className = 'homepage-admin-fields';
    settingsGrid.append(makeSlideIntervalSelect(state.data.slide_interval_ms, settingsGrid));
    settings.append(settingsHead, settingsGrid);

    const banners = element('section');
    banners.className = 'homepage-admin-card';
    const bannersHead = element('div');
    bannersHead.className = 'homepage-admin-card-head';
    bannersHead.append(element('h3', `Banners (${state.data.banners.length})`));
    banners.append(bannersHead);
    const bannerGrid = element('div');
    bannerGrid.className = 'homepage-admin-grid';
    if (!state.data.banners.length) bannerGrid.append(emptyMessage('Aún no hay banners. Usa “＋ Banner” para agregar uno.'));
    state.data.banners.forEach((row, index) => bannerGrid.append(renderBanner(row, index, state.data.banners.length)));
    banners.append(bannerGrid);

    const categories = element('section');
    categories.className = 'homepage-admin-card';
    const categoriesHead = element('div');
    categoriesHead.className = 'homepage-admin-card-head';
    categoriesHead.append(element('h3', `Categorías de inicio (${state.data.categories.length})`));
    categories.append(categoriesHead);
    const categoryGrid = element('div');
    categoryGrid.className = 'homepage-admin-grid';
    if (!state.data.categories.length) categoryGrid.append(emptyMessage('No hay mosaicos seleccionados. Elige una categoría existente para añadirla.'));
    const categoryHelp = element('p', 'Las categorías reales se crean, renombran, ordenan o eliminan en el módulo Categorías del administrador. Aquí eliges cuáles destacar y configuras el nombre visible, la fotografía, el orden y la visibilidad del mosaico.');
    categoryHelp.className = 'homepage-admin-preview-note';
    categories.append(categoryHelp);
    state.data.categories.forEach((row, index) => categoryGrid.append(renderCategory(row, index, state.data.categories.length)));
    categories.append(categoryGrid);

    const sections = element('section');
    sections.className = 'homepage-admin-card';
    const sectionsHead = element('div');
    sectionsHead.className = 'homepage-admin-card-head';
    sectionsHead.append(element('h3', 'Secciones del catálogo'));
    const sectionGrid = element('div');
    sectionGrid.className = 'homepage-admin-grid';
    state.data.sections.filter(row => VISIBLE_SECTION_KEYS.includes(row.key)).forEach((row, index) => sectionGrid.append(renderSection(row, index)));
    sections.append(sectionsHead, sectionsHelp(), sectionGrid);
    shell.editors.append(settings, banners, categories, sections);
    updateCategoryPicker();
    shell.previewButton.textContent = state.preview ? 'Ocultar vista previa' : 'Vista previa local';
    shell.preview.hidden = !state.preview;
    if (state.preview) renderPreview();
    syncSaveButton();
  }

  function sectionsHelp() {
    const note = element('p', 'Configura Más vendidos, Promociones y Ofertas especiales con productos reales del catálogo. Los productos, sus fotos y precios se toman del catálogo real; los SKU de prueba SBX-WOMPI-001 y SBX-WOMPI-002 quedan excluidos. Para crear descuentos y vigencias, abre Configuración y usa “Promociones de un producto con otro” o “Cupones de descuento”; seleccionar productos aquí no crea una oferta con descuento.');
    note.className = 'homepage-admin-preview-note';
    return note;
  }

  function emptyMessage(text) {
    const note = element('p', text);
    note.className = 'homepage-admin-empty';
    return note;
  }

  function injectPreviewStyles() {
    if (document.getElementById('storefrontHomepageAdminPreviewStyles')) return;
    const style = element('style');
    style.id = 'storefrontHomepageAdminPreviewStyles';
    style.textContent = `
      .homepage-admin-preview{gap:16px;padding:16px;border:1px solid #eee6ec;border-radius:18px;background:#fff;color:#2b2830}

      .homepage-admin-layout-map{display:grid;gap:12px;margin:4px 0 18px;padding:14px;border:1px solid #eadde3;border-radius:16px;background:#fff}
      .homepage-admin-layout-map-kicker{color:#7b1730;font-size:10px;font-weight:800;letter-spacing:.13em;text-transform:uppercase}
      .homepage-admin-layout-map-intro{margin:0;color:#716c73;font-size:12px;line-height:1.5}
      .homepage-admin-layout-map-hero{display:grid;min-height:150px;align-content:center;gap:8px;padding:20px;border:1px solid #7b1730;border-radius:14px;background:linear-gradient(112deg,#641126 0%,#7b1730 48%,#a34a65 100%);color:#fff}
      .homepage-admin-layout-map-hero strong{font:600 clamp(22px,3vw,34px)/1.08 Georgia,'Times New Roman',serif}
      .homepage-admin-layout-map-hero span{color:#fff;font-size:12px;line-height:1.45}
      .homepage-admin-layout-map-status{display:inline-flex;width:max-content;max-width:100%;padding:5px 8px;border:1px solid #ead6dd;border-radius:999px;background:#fff;color:#7b1730;font-size:10px;font-weight:750;line-height:1.3}
      .homepage-admin-layout-map-hero .homepage-admin-layout-map-status{border-color:rgba(255,255,255,.65);background:rgba(255,255,255,.94);color:#641126}
      .homepage-admin-layout-map-block{display:grid;gap:9px}
      .homepage-admin-layout-map-block>strong{color:#2b2830;font:600 16px/1.2 Georgia,'Times New Roman',serif}
      .homepage-admin-layout-map-categories{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px}
      .homepage-admin-layout-map-category{display:grid;gap:7px;min-width:0;padding:8px;border:1px solid #eee1e6;border-radius:12px;background:#fff}
      .homepage-admin-layout-map-photo{display:grid;min-height:72px;place-items:center;padding:8px;border:1px dashed #d8b6c2;border-radius:9px;background:linear-gradient(135deg,#fff8fa,#f7edf1);color:#8a6873;font-size:10px;font-weight:700;text-align:center}
      .homepage-admin-layout-map-category span:last-child{color:#2b2830;font:600 12px/1.25 Georgia,'Times New Roman',serif;text-align:center}
      .homepage-admin-layout-map-sections{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}
      .homepage-admin-layout-map-section{display:grid;gap:8px;min-width:0;padding:11px;border:1px solid #eee1e6;border-radius:12px;background:#fff}
      .homepage-admin-layout-map-section strong{color:#2b2830;font:600 14px/1.2 Georgia,'Times New Roman',serif}
      .homepage-admin-layout-map-products{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
      .homepage-admin-layout-map-product{display:grid;min-height:66px;align-content:center;gap:4px;padding:6px;border:1px dashed #e3cbd3;border-radius:8px;background:#fff9fb;color:#8a6873;font-size:9px;line-height:1.25;text-align:center}
      .homepage-admin-layout-map-product b{color:#7b1730;font-size:9px}
      .homepage-admin-layout-map-foot{margin:0;color:#716c73;font-size:11px;line-height:1.45}
      @media(max-width:600px){.homepage-admin-layout-map{padding:10px}.homepage-admin-layout-map-hero{min-height:138px;padding:15px}.homepage-admin-layout-map-categories{gap:6px}.homepage-admin-layout-map-category{padding:6px}.homepage-admin-layout-map-photo{min-height:62px;font-size:9px}.homepage-admin-layout-map-sections{grid-template-columns:1fr}.homepage-admin-layout-map-products{grid-template-columns:repeat(3,minmax(0,1fr))}}
      .homepage-admin-preview h3{color:#2b2830;font:600 20px/1.2 Georgia,'Times New Roman',serif}
      .homepage-admin-preview h4{margin:0 0 9px;color:#7b1730;font:650 15px/1.25 Inter,system-ui,sans-serif}
      .homepage-admin-preview-note{color:#716c73;line-height:1.45}
      .homepage-admin-preview-banner-list{display:grid;gap:10px}
      .homepage-admin-preview-hero{position:relative;min-height:210px;aspect-ratio:2.5/1;overflow:hidden;border:1px solid #eee6ec;border-radius:16px;background:#fbf5f8}
      .homepage-admin-preview-media{position:absolute;inset:0;width:100%;height:100%;max-width:none!important;max-height:none!important;object-fit:cover;border:0;border-radius:0;background:#fbf5f8}
      .homepage-admin-preview-hero picture.homepage-admin-preview-media .homepage-admin-preview-responsive-image{position:absolute;inset:0;width:100%;height:100%;max-width:none!important;max-height:none!important;object-fit:cover;border:0;border-radius:0;background:#fbf5f8}
      .homepage-admin-preview-banner-copy{position:absolute;left:14px;bottom:14px;display:grid;gap:6px;width:min(440px,calc(100% - 28px));padding:13px 15px;border:1px solid rgba(255,255,255,.75);border-radius:13px;background:rgba(255,255,255,.94);color:#2b2830;box-shadow:0 5px 18px rgba(43,40,48,.1);backdrop-filter:blur(8px)}
      .homepage-admin-preview-banner-title{color:#2b2830;font:600 clamp(18px,2.4vw,26px)/1.12 Georgia,'Times New Roman',serif}
      .homepage-admin-preview-banner-copy p{margin:0;color:#716c73;font-size:12px;line-height:1.4}
      .homepage-admin-preview-cta{display:inline-flex;width:max-content;max-width:100%;align-items:center;padding:8px 12px;border:1px solid #7b1730;border-radius:999px;background:#7b1730;color:#fff;font-size:11px;font-weight:700}
      .homepage-admin-preview-destination{color:#716c73;font-size:10px;line-height:1.3}
      .homepage-admin-preview-placeholder{display:grid;min-height:160px;place-items:center;padding:16px;color:#716c73;text-align:center}
      .homepage-admin-preview-category-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}
      .homepage-admin-preview-category{min-width:0;overflow:hidden;border:1px solid #eee6ec;border-radius:13px;background:#fff}
      .homepage-admin-preview-category-media{display:block;width:100%;height:auto;aspect-ratio:1.35/1;object-fit:cover;border:0;border-radius:0;background:#fbf5f8}
      .homepage-admin-preview-category-placeholder{display:grid;place-items:center;padding:12px;color:#716c73;font-size:12px;text-align:center}
      .homepage-admin-preview-category-name{display:block;padding:9px 10px;color:#2b2830;font:600 13px/1.25 Georgia,'Times New Roman',serif}
      .homepage-admin-preview-section-list{display:grid;gap:12px}
      .homepage-admin-preview-section{min-width:0;padding:12px;border:1px solid #eee6ec;border-radius:14px;background:#fff}
      .homepage-admin-preview-section-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:9px}
      .homepage-admin-preview-section-head strong{color:#2b2830;font:600 16px/1.2 Georgia,'Times New Roman',serif}
      .homepage-admin-preview-section-meta{color:#716c73;font-size:10px;text-align:right}
      .homepage-admin-preview-products{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
      .homepage-admin-preview-products.is-rail{display:flex;overflow-x:auto;gap:8px;padding:1px 1px 5px;scroll-snap-type:x mandatory}
      .homepage-admin-preview-product{display:grid;align-content:start;gap:7px;min-width:0;padding:8px;border:1px solid #eee6ec;border-radius:10px;background:#fff;color:#2b2830;font-size:11px;line-height:1.35;overflow-wrap:anywhere}
      .homepage-admin-preview-product img,.homepage-admin-preview-product-image-fallback{display:grid;width:100%;height:112px;place-items:center;object-fit:cover;border:0;border-radius:7px;background:#fbf5f8;color:#716c73;text-align:center}
      .homepage-admin-preview-product-copy{display:grid;gap:4px;min-width:0}
      .homepage-admin-preview-product-name{color:#2b2830;font-weight:700;overflow-wrap:anywhere}
      .homepage-admin-preview-product-price{color:#7b1730;font-size:12px;font-weight:800}
      .homepage-admin-preview-product-price del{margin-right:6px;color:#8a8388;font-size:10px;font-weight:600}.homepage-admin-preview-product-price strong{color:#7b1730}
      .homepage-admin-preview-product-stock{font-size:10px;line-height:1.35;font-weight:700}.homepage-admin-preview-product-stock.is-available{color:#42634d}.homepage-admin-preview-product-stock.is-unavailable{color:#8a4e26}
      .homepage-admin-preview-products.is-rail .homepage-admin-preview-product{flex:0 0 min(150px,42vw);scroll-snap-align:start}
      .homepage-admin-preview-view-more{display:inline-flex;margin-top:9px;color:#7b1730;font-size:11px;font-weight:700}
      @media(max-width:780px){.homepage-admin-preview{padding:12px}.homepage-admin-preview-hero{min-height:190px;aspect-ratio:1.8/1}.homepage-admin-preview-category-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.homepage-admin-preview-products{grid-template-columns:repeat(2,minmax(0,1fr))}}
      @media(max-width:390px){.homepage-admin-preview-hero{min-height:180px;aspect-ratio:1.25/1}.homepage-admin-preview-banner-copy{left:9px;bottom:9px;width:calc(100% - 18px);padding:10px 11px}.homepage-admin-preview-section{padding:9px}.homepage-admin-preview-products.is-rail .homepage-admin-preview-product{flex-basis:138px}}
    `;
    document.head.append(style);
  }

  function renderPreviewLayoutMap(preview) {
    if (!preview || !state.data) return;

    const wrapper = element('section');
    wrapper.className = 'homepage-admin-layout-map';
    const kicker = element('span', 'Mapa visual de la portada · DEMO');
    kicker.className = 'homepage-admin-layout-map-kicker';
    const intro = element('p', 'Esta guía muestra la estructura prevista aunque todavía falten fotografías o productos reales. Los bloques de ejemplo no se publican, no crean datos y no sustituyen el contenido comercial.');
    intro.className = 'homepage-admin-layout-map-intro';
    wrapper.append(kicker, intro);

    const activeBanners = Array.isArray(state.data.banners)
      ? state.data.banners.filter(row => row && row.active === true).length
      : 0;
    const hero = element('article');
    hero.className = 'homepage-admin-layout-map-hero';
    const heroLabel = element('span', 'HERO PRINCIPAL · IMAGEN O VIDEO');
    const heroTitle = element('strong', 'Imagen para escritorio y móvil');
    const heroCopy = element('span', 'Título, subtítulo, texto del botón y destino configurables desde el administrador.');
    const heroStatus = element('small', activeBanners
      ? `${activeBanners} banner(s) activo(s) en el borrador`
      : 'Pendiente: agrega y activa el banner con tus fotografías reales.');
    heroStatus.className = 'homepage-admin-layout-map-status';
    hero.append(heroLabel, heroTitle, heroCopy, heroStatus);
    wrapper.append(hero);

    const categoryBlock = element('section');
    categoryBlock.className = 'homepage-admin-layout-map-block';
    categoryBlock.append(element('strong', 'Categorías destacadas'));
    const categoryGrid = element('div');
    categoryGrid.className = 'homepage-admin-layout-map-categories';
    const activeCategories = Array.isArray(state.data.categories)
      ? state.data.categories.filter(row => row && row.active === true).length
      : 0;
    ['Foto de categoría', 'Foto de categoría', 'Foto de categoría'].forEach((label, index) => {
      const tile = element('article');
      tile.className = 'homepage-admin-layout-map-category';
      const photo = element('span', label);
      photo.className = 'homepage-admin-layout-map-photo';
      tile.append(photo, element('span', `Categoría ${index + 1} · configurar`));
      categoryGrid.append(tile);
    });
    categoryBlock.append(categoryGrid);
    const categoryStatus = element('small', activeCategories
      ? `${activeCategories} categoría(s) activa(s) en el borrador`
      : 'Pendiente: elige categorías existentes y carga sus fotografías.');
    categoryStatus.className = 'homepage-admin-layout-map-foot';
    categoryBlock.append(categoryStatus);
    wrapper.append(categoryBlock);

    const sectionsBlock = element('section');
    sectionsBlock.className = 'homepage-admin-layout-map-block';
    sectionsBlock.append(element('strong', 'Secciones de productos'));
    const sectionGrid = element('div');
    sectionGrid.className = 'homepage-admin-layout-map-sections';
    const sections = Array.isArray(state.data.sections)
      ? [...state.data.sections].sort((left, right) => Number(left?.sort_order || 0) - Number(right?.sort_order || 0))
      : [];
    const fallbackSections = [
      { key: 'best_sellers', title: 'Más vendidos', active: false },
      { key: 'promotions', title: 'Promociones', active: false },
      { key: 'special_offers', title: 'Ofertas especiales', active: false }
    ];
    (sections.length ? sections : fallbackSections).filter(section => VISIBLE_SECTION_KEYS.includes(section.key)).forEach(section => {
      const card = element('article');
      card.className = 'homepage-admin-layout-map-section';
      const title = String(section.title || SECTION_LABELS[section.key] || 'Sección');
      const heading = element('strong', title);
      const products = element('div');
      products.className = 'homepage-admin-layout-map-products';
      ['Foto real', 'Nombre', 'Precio'].forEach(label => {
        const placeholder = element('span');
        placeholder.className = 'homepage-admin-layout-map-product';
        placeholder.append(element('b', 'DEMO'), element('span', label));
        products.append(placeholder);
      });
      const isActive = section.active === true;
      const productCount = Array.isArray(section.product_ids) ? section.product_ids.length : 0;
      const status = element('small', isActive
        ? (productCount ? `Activa · ${productCount} selección(es) en borrador` : 'Activa · faltan productos reales')
        : 'Inactiva · se puede activar desde el editor');
      status.className = 'homepage-admin-layout-map-status';
      card.append(heading, products, status);
      sectionGrid.append(card);
    });
    sectionsBlock.append(sectionGrid);
    const sectionNote = element('p', 'Más vendidos, promociones y ofertas especiales utilizan productos reales del catálogo. Los descuentos y sus vigencias se configuran en el módulo comercial, no al destacar un producto.');
    sectionNote.className = 'homepage-admin-layout-map-foot';
    sectionsBlock.append(sectionNote);
    wrapper.append(sectionsBlock);

    preview.append(wrapper);
  }

  function renderPreview() {
    if (!shell || !state.data) return;
    injectPreviewStyles();
    const preview = shell.preview;
    preview.replaceChildren();
    const heading = element('h3', 'Vista previa local · borrador actual');
    preview.append(heading, element('p', 'Esta simulación se genera en este dispositivo con los cambios no guardados; no modifica la tienda.'));
    if (state.productGalleryNote) {
      const galleryNote = element('small', state.productGalleryNote);
      galleryNote.className = 'homepage-admin-preview-note';
      preview.append(galleryNote);
    }
    renderPreviewLayoutMap(preview);

    const activeBanners = state.data.banners.filter(row => row.active).sort(sortByConfiguredOrder);
    const bannerTitle = element('h4', `Banners activos (${activeBanners.length})`);
    const bannerGrid = element('div');
    bannerGrid.className = 'homepage-admin-preview-banner-list';
    if (!activeBanners.length) bannerGrid.append(emptyMessage('No hay banners activos.'));
    activeBanners.forEach(row => {
      const item = element('article');
      item.className = 'homepage-admin-preview-hero';
      let media = row.media_type === 'video'
        ? readVideoPreview(row.video_url, row.image_url, row.alt_text || row.title)
        : readResponsiveImagePreview(row.image_url, row.mobile_image_url, row.alt_text || row.title);
      if (!media && row.image_url) media = readImagePreview(row.image_url, row.alt_text || row.title);
      if (media) {
        media.className = 'homepage-admin-preview-media';
        media.style.width = '100%';
        media.style.height = '100%';
        media.style.maxWidth = 'none';
        media.style.maxHeight = 'none';
        media.style.objectFit = 'cover';
        item.append(media);
      } else {
        const placeholder = element('div', 'El banner no tiene una imagen o poster válido configurado.');
        placeholder.className = 'homepage-admin-preview-placeholder';
        item.append(placeholder);
      }
      const copy = element('div');
      copy.className = 'homepage-admin-preview-banner-copy';
      const title = element('strong', row.title || 'Banner sin título');
      title.className = 'homepage-admin-preview-banner-title';
      copy.append(title);
      if (row.subtitle) copy.append(element('p', row.subtitle));
      if (row.button_label) {
        const cta = element('span', row.button_label);
        cta.className = 'homepage-admin-preview-cta';
        copy.append(cta);
      }
      const destination = element('small', `Destino: ${LINK_LABELS[row.link_type] || 'Sin enlace'}`);
      destination.className = 'homepage-admin-preview-destination';
      item.append(copy, destination);
      bannerGrid.append(item);
    });
    preview.append(bannerTitle, bannerGrid);

    const activeCategories = state.data.categories
      .filter(row => row.active && row.is_featured === true && String(row.display_name || '').trim())
      .map(row => ({ row, categoryName: String(state.categories?.find(category => String(category.id) === String(row.category_id))?.name || '').trim() }))
      .filter(entry => entry.categoryName)
      .sort((left, right) => sortByConfiguredOrder(left.row, right.row));
    const categoryTitle = element('h4', `Categorías activas (${activeCategories.length})`);
    const categoryGrid = element('div');
    categoryGrid.className = 'homepage-admin-preview-category-grid';
    if (!activeCategories.length) categoryGrid.append(emptyMessage('No hay categorías destacadas activas con origen válido.'));
    activeCategories.forEach(({ row }) => {
      const item = element('article');
      item.className = 'homepage-admin-preview-category';
      const image = readImagePreview(row.image_url, row.alt_text || row.display_name);
      if (image) {
        image.className = 'homepage-admin-preview-category-media';
        item.append(image);
      } else {
        const placeholder = element('div', 'Fotografía pendiente');
        placeholder.className = 'homepage-admin-preview-category-media homepage-admin-preview-category-placeholder';
        placeholder.setAttribute('role', 'img');
        placeholder.setAttribute('aria-label', `Fotografía pendiente: ${row.display_name || 'categoría'}`);
        item.append(placeholder);
      }
      const name = element('strong', row.display_name || 'Categoría sin nombre');
      name.className = 'homepage-admin-preview-category-name';
      item.append(name);
      categoryGrid.append(item);
    });
    preview.append(categoryTitle, categoryGrid);

    const sectionTitle = element('h4', 'Secciones visibles');
    const sectionGrid = element('div');
    sectionGrid.className = 'homepage-admin-preview-section-list';
    const visibleSections = state.data.sections.filter(row => row.active && VISIBLE_SECTION_KEYS.includes(row.key)).sort((a, b) => a.sort_order - b.sort_order);
    if (!visibleSections.length) sectionGrid.append(emptyMessage('No hay secciones visibles.'));
    visibleSections.forEach(row => {
      const item = element('article');
      item.className = 'homepage-admin-preview-section';
      const sectionHead = element('div');
      sectionHead.className = 'homepage-admin-preview-section-head';
      sectionHead.append(element('strong', row.title || SECTION_LABELS[row.key]));
      sectionHead.append(element('small', `${row.layout === 'grid' ? 'Cuadrícula' : 'Carrusel horizontal'} · máximo ${row.product_limit}`));
      sectionHead.lastElementChild.className = 'homepage-admin-preview-section-meta';
      item.append(sectionHead);
      const products = element('div');
      products.className = `homepage-admin-preview-products${row.layout === 'grid' ? '' : ' is-rail'}`;
      row.product_ids.slice(0, row.product_limit).forEach(id => {
        const data = productPreviewData(id);
        const product = element('article');
        product.className = 'homepage-admin-preview-product';
        if (data.imageUrl) {
          const image = element('img');
          image.src = data.imageUrl;
          image.alt = `Foto de ${data.name}`;
          image.loading = 'lazy';
          image.referrerPolicy = 'no-referrer';
          image.addEventListener('error', () => {
            const fallback = element('div', 'No se pudo cargar la foto configurada.');
            fallback.className = 'homepage-admin-preview-product-image-fallback';
            image.replaceWith(fallback);
          }, { once: true });
          product.append(image);
        } else {
          const fallback = element('div', 'Sin fotografía configurada.');
          fallback.className = 'homepage-admin-preview-product-image-fallback';
          product.append(fallback);
        }
        const copy = element('div');
        copy.className = 'homepage-admin-preview-product-copy';
        const name = element('strong', data.name);
        name.className = 'homepage-admin-preview-product-name';
        const price = element('span');
        price.className = 'homepage-admin-preview-product-price';
        if (data.salePrice === null) {
          price.textContent = 'Precio no configurado';
        } else {
          const formatPrice = value => typeof money === 'function' ? money(value) : `COP ${value}`;
          if (data.promoPrice !== null) {
            const regularPrice = element('del', formatPrice(data.salePrice));
            regularPrice.className = 'commercialOldPrice';
            const promotionalPrice = element('strong', formatPrice(data.promoPrice));
            promotionalPrice.className = 'commercialPromoPrice';
            price.append(regularPrice, promotionalPrice);
          } else {
            price.textContent = formatPrice(data.salePrice);
          }
        }
        copy.append(name, price);
        const availability = element('small', data.stock === null
          ? 'Existencias no verificadas: no aparecerá en la portada hasta confirmarlas.'
          : data.stock > 0
            ? 'Disponible para la portada pública.'
            : 'Agotado: no aparecerá en la portada pública.');
        availability.className = `homepage-admin-preview-product-stock${data.stock === null || data.stock === 0 ? ' is-unavailable' : ' is-available'}`;
        product.append(copy, availability);
        products.append(product);
      });
      if (!row.product_ids.length) products.append(emptyMessage('Sin productos seleccionados.'));
      item.append(products);
      if (row.show_view_more) {
        const more = element('span', 'Ver más');
        more.className = 'homepage-admin-preview-view-more';
        item.append(more);
      }
      sectionGrid.append(item);
    });
    preview.append(sectionTitle, sectionGrid);
  }

  function canApplyUploadToField(row, field, startingValue) {
    return !!row && String(row[field] ?? '') === String(startingValue ?? '');
  }

  function markDirty() {
    state.revision += 1;
    state.dirty = true;
    if (!state.loading && !state.saving && state.loaded && state.migrationReady) setStatus('Hay cambios locales pendientes de guardar.', '');
    if (state.preview) renderPreview();
    syncSaveButton();
  }

  function setDataField(target) {
    const field = target.dataset.field;
    if (target.dataset.configField === 'true') {
      if (field !== 'slide_interval_ms') return false;
      const value = Number(target.value);
      if (!SLIDE_INTERVAL_OPTIONS.includes(value)) return false;
      state.data[field] = value;
      markDirty();
      return true;
    }
    const collection = target.dataset.collection;
    const index = Number(target.dataset.index);
    const row = state.data?.[collection]?.[index];
    if (!row || !field) return false;
    if (collection === 'banners' && field === 'media_type' && state.uploadKeys.has(`banners:${row.id}:video_url`)) {
      setStatus('Espera a que termine la carga del video antes de cambiar el tipo de banner.', 'err');
      return false;
    }
    let value;
    if (target.type === 'checkbox') value = target.checked;
    else if (target.type === 'number') value = target.value === '' ? '' : Number(target.value);
    else value = target.value;
    row[field] = value;
    if (collection === 'banners' && field === 'media_type' && value === 'image') row.video_url = '';
    markDirty();
    return true;
  }

  function onInput(event) {
    if (event.target?.dataset?.field && event.target.type !== 'checkbox') setDataField(event.target);
  }

  function onChange(event) {
    const target = event.target;
    if (target?.dataset?.uploadVideo === 'true') {
      const file = target.files?.[0];
      if (file) void uploadVideo(Number(target.dataset.index), file);
      target.value = '';
      return;
    }
    if (target?.dataset?.uploadKind) {
      const file = target.files?.[0];
      if (file) void uploadImage(target.dataset.uploadKind, Number(target.dataset.index), target.dataset.field, file);
      target.value = '';
      return;
    }
    if (target?.dataset?.field) {
      setDataField(target);
      if (target.dataset.field === 'link_type' || target.dataset.field === 'media_type') renderEditors();
      return;
    }
  }

  function reorder(collection, index, direction) {
    const rows = state.data?.[collection];
    if (!Array.isArray(rows)) return;
    const next = index + direction;
    if (index < 0 || index >= rows.length || next < 0 || next >= rows.length) return;
    [rows[index], rows[next]] = [rows[next], rows[index]];
    rows.forEach((row, order) => {
      row.sort_order = collection === 'sections' ? clampInteger(order, 0, 99, order) : order;
    });
    markDirty();
    renderEditors();
  }

  function onClick(event) {
    const control = event.target.closest('button[data-action]');
    if (!control || !shell.mount.contains(control)) return;
    const action = control.dataset.action;
    if (action === 'add-banner') {
      state.data.banners.push({
        id: crypto.randomUUID(), title: '', subtitle: '', image_url: '', mobile_image_url: '', alt_text: '', button_label: '',
        media_type: 'image', video_url: '', link_type: 'none', link_product_id: null, link_category_id: null, link_section_key: null, external_url: '',
        sort_order: state.data.banners.length, active: false
      });
      markDirty();
      renderEditors();
    } else if (action === 'add-category') {
      const id = shell.categoryPicker.value;
      const record = state.categories.find(item => String(item.id) === id);
      if (!record || state.data.categories.some(item => String(item.category_id) === id)) return;
      state.data.categories.push({
        category_id: id,
        display_name: record.name,
        image_url: '',
        alt_text: record.name,
        is_featured: false,
        sort_order: state.data.categories.length,
        active: true
      });
      markDirty();
      renderEditors();
    } else if (action === 'toggle-preview') {
      state.preview = !state.preview;
      shell.preview.hidden = !state.preview;
      shell.previewButton.textContent = state.preview ? 'Ocultar vista previa' : 'Vista previa local';
      if (state.preview) {
        renderPreview();
        const context = currentContext();
        if (context) void loadProductGalleryForPreview(context).then(() => {
          if (state.preview && state.contextKey === context.key && context.isCurrent()) renderPreview();
        });
      }
    } else if (action === 'reload') {
      if (state.dirty && !window.confirm('Descartar los cambios locales y volver a cargar la configuración?')) return;
      void loadConfig(true);
    } else if (action === 'save') {
      void saveConfig();
    } else if (action === 'remove-item') {
      const rows = state.data?.[control.dataset.collection];
      const index = Number(control.dataset.index);
      if (!Array.isArray(rows) || index < 0 || index >= rows.length) return;
      rows.splice(index, 1);
      rows.forEach((row, order) => { if (control.dataset.collection !== 'sections') row.sort_order = order; });
      markDirty();
      renderEditors();
    } else if (action === 'move-item') {
      const direction = Number(control.dataset.itemIndex) === 0 ? -1 : 1;
      reorder(control.dataset.collection, Number(control.dataset.index), direction);
    } else if (action === 'section-add-product') {
      const sectionIndex = Number(control.dataset.sectionIndex);
      const section = state.data?.sections?.[sectionIndex];
      const picker = shell.mount.querySelector(`[data-product-picker="${sectionIndex}"]`);
      const id = String(picker?.value || '');
      if (!section || !isUuid(id) || section.product_ids.includes(id)) return;
      section.product_ids.push(id);
      markDirty();
      renderEditors();
    } else if (action === 'move-product' || action === 'remove-product') {
      const section = state.data?.sections?.[Number(control.dataset.sectionIndex)];
      const index = Number(control.dataset.itemIndex);
      if (!section || index < 0 || index >= section.product_ids.length) return;
      if (action === 'remove-product') section.product_ids.splice(index, 1);
      else {
        const direction = control.textContent.trim() === '↑' ? -1 : 1;
        const next = index + direction;
        if (next < 0 || next >= section.product_ids.length) return;
        [section.product_ids[index], section.product_ids[next]] = [section.product_ids[next], section.product_ids[index]];
      }
      markDirty();
      renderEditors();
    }
  }

  async function loadConfig(force = false) {
    buildShell();
    if (!shell) return;
    if (state.saving) {
      setStatus('Espera a que termine el guardado antes de recargar la configuración.', 'err');
      syncSaveButton();
      return;
    }
    if (state.uploadKeys.size > 0) {
      setStatus('Espera a que terminen las cargas de imágenes o videos antes de recargar la configuración.', 'err');
      syncSaveButton();
      return;
    }
    if (!isSandboxProject()) {
      clearSessionData();
      state.contextKey = '';
      setStatus(`El editor de portada solo puede consultar el proyecto Sandbox autorizado (${EXPECTED_PROJECT_REF}). No se consultó ni modificó Producción.`, 'err');
      syncSaveButton();
      return;
    }
    const context = currentContext();
    if (!context) {
      setStatus('Abre esta sección después de iniciar sesión como administrador.', 'err');
      return;
    }
    if (state.loading) return;
    if (!force && state.loaded && state.contextKey === context.key) {
      try {
        await assertAdminContext(context);
      } catch (error) {
        if (context.isCurrent()) {
          clearSessionData();
          state.contextKey = context.key;
          setStatus(displayError(error, 'verificar acceso a la configuración'), 'err');
        }
        return;
      }
      if (!context.isCurrent()) return;
      renderEditors();
      return;
    }
    if (force && state.dirty && !window.confirm('Descartar los cambios locales y volver a cargar la configuración?')) return;
    if (state.contextKey !== context.key) clearSessionData();
    const operation = ++state.operation;
    state.contextKey = context.key;
    state.loading = true;
    state.loaded = false;
    state.migrationReady = false;
    state.categoryLoadMessage = '';
    setStatus('Verificando la sesión y cargando la configuración de la página de inicio…', '');
    syncSaveButton();
    try {
      await assertAdminContext(context);
      if (typeof adminDashboardLoadIsBusy === 'function' && adminDashboardLoadIsBusy(context.userId, context.authEpoch)) {
        try { await cargarTodo(context.userId, context.authEpoch); } catch { /* Keep the editor bound to the current, guarded session. */ }
      }
      if (!context.isCurrent() || operation !== state.operation) return;
      state.products = productOptions();
      let categoryResult;
      try {
        categoryResult = await sb.from('categories').select('id,name').order('name', { ascending: true });
        if (categoryResult?.error) throw categoryResult.error;
        state.categories = (categoryResult?.data || []).filter(row => isCategoryId(row?.id) && String(row?.name || '').trim()).map(row => ({
          id: String(row.id),
          name: String(row.name).trim()
        }));
      } catch (error) {
        if (!context.isCurrent()) return;
        state.categories = [];
        state.categoryLoadMessage = `No se pudieron cargar las categorías existentes: ${String(error?.message || error)}`;
      }
      if (!context.isCurrent() || operation !== state.operation) return;
      const response = await sb.rpc('admin_get_homepage_config');
      if (!context.isCurrent() || operation !== state.operation) return;
      if (response?.error) throw response.error;
      const nextConfig = normalizeConfig(response?.data);
      await assertAdminContext(context);
      if (!context.isCurrent() || operation !== state.operation) return;
      state.data = nextConfig;
      state.loaded = true;
      state.migrationReady = true;
      state.dirty = false;
      renderEditors();
      if (state.categoryLoadMessage) setStatus(`Configuración cargada. ${state.categoryLoadMessage} No se pudo añadir ninguna categoría nueva.`, 'err');
      else setStatus('Configuración de inicio cargada desde Supabase.', 'ok');
    } catch (error) {
      if (!context.isCurrent() || operation !== state.operation) return;
      state.loaded = false;
      state.migrationReady = false;
      state.data = null;
      renderEditors();
      setStatus(displayError(error, 'cargar la configuración'), 'err');
    } finally {
      if (operation === state.operation) {
        state.loading = false;
        syncSaveButton();
      }
    }
  }

  function clearSessionData() {
    state.operation++;
    state.data = null;
    state.categories = [];
    state.products = [];
    state.loaded = false;
    state.loading = false;
    state.saving = false;
    state.migrationReady = false;
    state.dirty = false;
    state.preview = false;
    state.uploadKeys.clear();
    state.categoryLoadMessage = '';
    state.productGalleryByProduct = new Map();
    state.productGalleryLoadedIds = new Set();
    state.productGalleryContextKey = '';
    state.productGalleryLoadPromise = null;
    state.productGalleryNote = '';
    if (shell) {
      shell.editors.replaceChildren();
      shell.preview.replaceChildren();
      shell.preview.hidden = true;
    }
  }

  function buildPayload() {
    if (!state.data || !state.loaded || !state.migrationReady) throw new Error('No hay una configuración cargada y válida. Guardar permanece deshabilitado.');
    const banners = state.data.banners.map((row, index) => {
      const type = String(row.link_type || 'none');
      if (!LINK_TYPES.includes(type)) throw new Error(`El banner ${index + 1} tiene un destino desconocido.`);
      const external = type === 'url' ? safeHttpsUrl(row.external_url) : '';
      if (type === 'url' && !external) throw new Error(`El banner ${index + 1} requiere una URL HTTPS válida, sin credenciales embebidas.`);
      if (type === 'product' && !isUuid(row.link_product_id)) throw new Error(`Elige un producto válido para el banner ${index + 1}.`);
      if (type === 'product' && isNonCommercialHomepageProductId(row.link_product_id)) throw new Error(`El producto de prueba del banner ${index + 1} no puede aparecer en contenido comercial.`);
      if (type === 'category' && !isCategoryId(row.link_category_id)) throw new Error(`Elige una categoría válida para el banner ${index + 1}.`);
      if (type === 'section' && !VISIBLE_SECTION_KEYS.includes(row.link_section_key)) throw new Error(`Elige una sección válida para el banner ${index + 1}.`);
      const mediaType = row.media_type === 'video' ? 'video' : row.media_type === 'image' ? 'image' : '';
      if (!mediaType) throw new Error(`El tipo de medio del banner ${index + 1} no es válido.`);
      const title = String(row.title || '').trim();
      const subtitle = String(row.subtitle || '').trim();
      const imageUrl = safeHttpsUrl(row.image_url);
      const mobileImageRaw = String(row.mobile_image_url || '').trim();
      const mobileImageUrl = mobileImageRaw ? safeHttpsUrl(mobileImageRaw) : '';
      const altText = String(row.alt_text || '').trim();
      const buttonLabel = String(row.button_label || '').trim();
      if (!title || title.length > 120) throw new Error(`El banner ${index + 1} requiere un título de 1–120 caracteres.`);
      if (subtitle.length > 240) throw new Error(`El subtítulo del banner ${index + 1} no puede superar 240 caracteres.`);
      if (!imageUrl) throw new Error(`La imagen principal o el poster del banner ${index + 1} debe ser una URL HTTPS válida.`);
      if (mobileImageRaw && !mobileImageUrl) throw new Error(`La imagen móvil del banner ${index + 1} debe usar una URL HTTPS válida.`);
      if (!altText || altText.length > 200) throw new Error(`El texto alternativo del banner ${index + 1} debe tener entre 1 y 200 caracteres.`);
      if (buttonLabel.length > 40) throw new Error(`El texto del botón del banner ${index + 1} no puede superar 40 caracteres.`);
      const videoUrl = mediaType === 'video' ? safeVideoUrl(row.video_url) : '';
      if (mediaType === 'video' && !videoUrl) throw new Error(`El banner ${index + 1} requiere una URL HTTPS directa terminada en .mp4 o .webm, sin credenciales ni parámetros.`);
      if (mediaType === 'image' && String(row.video_url || '').trim()) throw new Error(`El banner de imagen ${index + 1} no debe conservar una URL de video.`);
      return {
        id: String(row.id || crypto.randomUUID()),
        title,
        subtitle,
        image_url: imageUrl,
        mobile_image_url: mobileImageUrl,
        media_type: mediaType,
        video_url: videoUrl,
        alt_text: altText,
        button_label: buttonLabel,
        link_type: type,
        link_product_id: type === 'product' ? String(row.link_product_id) : null,
        link_category_id: type === 'category' ? String(row.link_category_id) : null,
        link_section_key: type === 'section' ? String(row.link_section_key) : null,
        external_url: type === 'url' ? external : '',
        sort_order: clampInteger(row.sort_order, 0, 999, index),
        active: row.active === true
      };
    });
    const seenCategories = new Set();
    const categories = state.data.categories.map((row, index) => {
      const id = String(row.category_id || '');
      if (!isCategoryId(id) || seenCategories.has(id)) throw new Error('Cada mosaico debe apuntar a una categoría existente y no puede repetirse.');
      seenCategories.add(id);
      const displayName = String(row.display_name || '').trim();
      const imageUrl = safeHttpsUrl(row.image_url);
      const altText = String(row.alt_text || '').trim();
      if (!displayName || displayName.length > 80) throw new Error(`El nombre visible de la categoría ${index + 1} debe tener entre 1 y 80 caracteres.`);
      if (!imageUrl) throw new Error(`La imagen de la categoría ${index + 1} debe ser una URL HTTPS válida.`);
      if (!altText || altText.length > 200) throw new Error(`El texto alternativo de la categoría ${index + 1} debe tener entre 1 y 200 caracteres.`);
      return {
        category_id: id,
        display_name: displayName,
        image_url: imageUrl,
        alt_text: altText,
        is_featured: row.is_featured === true,
        sort_order: clampInteger(row.sort_order, 0, 999, index),
        active: row.active === true
      };
    });
    const bySection = new Map(state.data.sections.map(section => [section.key, section]));
    if (RPC_SECTION_KEYS.some(key => !bySection.has(key))) throw new Error('La configuración interna de inicio está incompleta.');
    const sections = RPC_SECTION_KEYS.map(key => {
      const row = bySection.get(key);
      const title = String(row.title || '').trim();
      if (key !== 'favorites' && (!title || title.length > 80)) throw new Error(`El título de la sección ${SECTION_LABELS[key] || 'visible'} debe tener entre 1 y 80 caracteres.`);
      const productIds = Array.isArray(row.product_ids) ? row.product_ids.map(String) : [];
      if (productIds.some(id => !isUuid(id) || isNonCommercialHomepageProductId(id)) || new Set(productIds).size !== productIds.length) throw new Error(`La selección de productos en ${SECTION_LABELS[key] || 'la sección interna'} no es válida; los productos Wompi de prueba no pueden formar parte de la portada comercial.`);
      return {
        key,
        title,
        active: key !== 'favorites' && row.active === true,
        product_limit: clampInteger(row.product_limit, 1, 12, 8),
        show_view_more: key !== 'favorites' && row.show_view_more === true,
        sort_order: key === 'favorites' ? 99 : clampInteger(row.sort_order, 0, 99, 0),
        layout: row.layout === 'grid' ? 'grid' : 'rail',
        product_ids: productIds
      };
    });
    return { version: 1, slide_interval_ms: saveSlideInterval(state.data.slide_interval_ms), banners, categories, sections };
  }

  async function saveConfig() {
    if (state.saving) {
      setStatus('Ya hay un guardado en curso. Espera a que termine antes de iniciar otro.', 'err');
      syncSaveButton();
      return;
    }
    if (state.loading) {
      setStatus('Espera a que termine la carga de configuración antes de guardar.', 'err');
      syncSaveButton();
      return;
    }
    if (state.uploadKeys.size > 0) {
      setStatus('Espera a que terminen las cargas de imágenes o videos antes de guardar la configuración.', 'err');
      syncSaveButton();
      return;
    }
    if (!isSandboxProject()) {
      state.loaded = false;
      state.migrationReady = false;
      state.data = null;
      state.dirty = false;
      setStatus(`Guardado bloqueado: el editor de portada solo puede escribir en Sandbox (${EXPECTED_PROJECT_REF}). No se modificó Producción.`, 'err');
      syncSaveButton();
      return;
    }
    const context = currentContext();
    if (!context) {
      setStatus('La sesión ya no es válida. Vuelve a iniciar sesión antes de guardar.', 'err');
      return;
    }
    if (!state.loaded || !state.migrationReady) {
      setStatus('No se habilitó Guardar: primero debe estar instalada la migración y cargarse la configuración mediante admin_get_homepage_config().', 'err');
      syncSaveButton();
      return;
    }
    let payload;
    try { payload = buildPayload(); }
    catch (error) { setStatus(error.message || 'Revisa los campos antes de guardar.', 'err'); return; }
    const startingRevision = state.revision;
    const operation = ++state.operation;
    state.saving = true;
    setStatus('Verificando autorización y guardando la configuración…', '');
    try {
      await assertAdminContext(context);
      if (!context.isCurrent() || operation !== state.operation) return;
      // Client guards are defense in depth. The admin_save_homepage_config RPC must independently enforce server-side admin permission.
      const response = await sb.rpc('admin_save_homepage_config', { p_config: payload });
      if (!context.isCurrent() || operation !== state.operation) return;
      if (response?.error) throw response.error;
      const result = unwrapRpcData(response?.data);
      if (result?.success === false) throw new Error(String(result.message || 'Supabase no confirmó el guardado.'));
      // Verify the committed configuration through the authenticated read RPC before
      // clearing the dirty state or telling the administrator that the save is complete.
      const verification = await sb.rpc('admin_get_homepage_config');
      if (!context.isCurrent() || operation !== state.operation) return;
      if (verification?.error) throw verification.error;
      const persistedConfig = normalizeConfig(verification?.data);
      const submittedConfig = normalizeConfig(payload);
      if (JSON.stringify(persistedConfig) !== JSON.stringify(submittedConfig)) {
        throw new Error('Supabase recibió el guardado, pero la lectura de verificación no coincide. Tus cambios locales se conservaron; vuelve a cargar o intenta guardar nuevamente.');
      }
      await assertAdminContext(context);
      if (!context.isCurrent() || operation !== state.operation) return;
      if (state.revision !== startingRevision || state.uploadKeys.size > 0) {
        // The submitted snapshot is persisted, but edits/uploads made while it was
        // in flight belong to a newer local revision and must never be overwritten.
        state.dirty = true;
        state.migrationReady = true;
        renderEditors();
        setStatus('La versión enviada se guardó. Hay cambios nuevos o cargas todavía pendientes; revísalos y pulsa Guardar nuevamente.', '');
        return;
      }
      state.data = persistedConfig;
      state.dirty = false;
      state.migrationReady = true;
      renderEditors();
      setStatus('Página de inicio guardada correctamente en Supabase.', 'ok');
    } catch (error) {
      if (!context.isCurrent() || operation !== state.operation) return;
      setStatus(displayError(error, 'guardar la configuración'), 'err');
    } finally {
      if (operation === state.operation) {
        state.saving = false;
        syncSaveButton();
      }
    }
  }

  async function uploadImage(kind, index, field, sourceFile) {
    const context = currentContext();
    if (!context) {
      setStatus('La sesión ya no es válida. Inicia sesión nuevamente antes de subir una imagen.', 'err');
      return;
    }
    if (!isSandboxProject()) {
      setStatus(`La carga está deshabilitada: el proyecto Supabase debe ser exactamente ${EXPECTED_PROJECT_REF}.`, 'err');
      renderEditors();
      return;
    }
    if (typeof window.prepareProductImageForUpload !== 'function') {
      setStatus('No se subió ningún archivo: falta prepareProductImageForUpload(), el convertidor obligatorio a WebP.', 'err');
      return;
    }
    if (!crypto?.randomUUID) {
      setStatus('No se subió ningún archivo: este navegador no ofrece crypto.randomUUID() para una ruta segura.', 'err');
      return;
    }
    const startingRow = state.data?.[kind]?.[index];
    const targetId = kind === 'banners' ? String(startingRow?.id || '') : String(startingRow?.category_id || '');
    if (!startingRow || !targetId || !['image_url', 'mobile_image_url'].includes(field)) {
      setStatus('No se subió ningún archivo: no se encontró la fila o el campo de destino del borrador.', 'err');
      return;
    }
    const startingFieldValue = String(startingRow[field] ?? '');
    const uploadKey = `${kind}:${targetId}:${field}`;
    if (state.uploadKeys.has(uploadKey)) return;
    state.uploadKeys.add(uploadKey);
    const sessionKey = context.key;
    renderEditors();
    setStatus('Convirtiendo y subiendo la imagen como WebP al almacenamiento Sandbox…', '');
    try {
      await assertAdminContext(context);
      const prepared = await window.prepareProductImageForUpload(sourceFile);
      if (!context.isCurrent() || state.contextKey !== sessionKey) return;
      if (!prepared || String(prepared.type || '').toLowerCase() !== 'image/webp') throw new Error('El convertidor no devolvió un archivo MIME image/webp. No se subió ningún archivo.');
      if (!Number(prepared.size) || Number(prepared.size) > MAX_WEBP_BYTES) throw new Error('El WebP final debe pesar como máximo 5 MB. No se subió ningún archivo.');
      await assertAdminContext(context);
      if (!context.isCurrent() || state.contextKey !== sessionKey) return;
      if (!isSandboxProject()) throw new Error(`La carga se canceló: el proyecto debe ser exactamente ${EXPECTED_PROJECT_REF}.`);
      const objectPath = `homepage/${context.userId}/${crypto.randomUUID()}.webp`;
      const storage = sb.storage.from(UPLOAD_BUCKET);
      const uploaded = await storage.upload(objectPath, prepared, { upsert: false, contentType: 'image/webp' });
      if (!context.isCurrent() || state.contextKey !== sessionKey) return;
      if (uploaded?.error) throw uploaded.error;
      const publicResult = storage.getPublicUrl(objectPath);
      const publicUrl = safeHttpsUrl(publicResult?.data?.publicUrl);
      if (!publicUrl) throw new Error('El archivo se subió, pero Storage no devolvió una URL pública HTTPS válida. El archivo no se eliminará automáticamente.');
      await assertAdminContext(context);
      if (!context.isCurrent() || state.contextKey !== sessionKey) return;
      const rows = state.data?.[kind];
      const row = Array.isArray(rows) ? rows.find(item => String(kind === 'banners' ? item.id : item.category_id) === targetId) : null;
      if (!row || !['image_url', 'mobile_image_url'].includes(field)) throw new Error('La fila de destino cambió durante la carga. El archivo no se eliminará automáticamente.');
      if (!canApplyUploadToField(row, field, startingFieldValue)) throw new Error('La URL de esta imagen cambió durante la carga. Se conservó tu edición más reciente; el archivo subido quedó sin asociar y no se eliminará automáticamente.');
      row[field] = publicUrl;
      markDirty();
      renderEditors();
      setStatus('Imagen WebP subida a Storage Sandbox y asociada al borrador. Guarda los cambios para publicar la referencia.', 'ok');
    } catch (error) {
      if (!context.isCurrent() || state.contextKey !== sessionKey) return;
      setStatus(`No se pudo subir la imagen: ${String(error?.message || error)}`, 'err');
    } finally {
      if (state.contextKey === sessionKey) {
        state.uploadKeys.delete(uploadKey);
        renderEditors();
      }
    }
  }

  async function readHomepageVideoFileBytes(file) {
    const expectedSize = Number(file?.size) || 0;
    const failures = [];
    const validateBytes = (value, source) => {
      if (!(value instanceof ArrayBuffer) || !value.byteLength) throw new Error(source + ' no devolvió bytes válidos para el video.');
      if (expectedSize > 0 && value.byteLength !== expectedSize) throw new Error('La lectura del video quedó incompleta.');
      return value;
    };
    if (typeof file?.arrayBuffer === 'function') {
      try { return validateBytes(await file.arrayBuffer(), 'File.arrayBuffer()'); }
      catch (error) { failures.push(error); }
    }
    if (typeof file?.slice === 'function') {
      try {
        const part = file.slice(0, expectedSize || undefined);
        if (typeof part?.arrayBuffer === 'function') return validateBytes(await part.arrayBuffer(), 'Blob.slice().arrayBuffer()');
      } catch (error) { failures.push(error); }
    }
    if (typeof file?.stream === 'function' && typeof Response === 'function') {
      try { return validateBytes(await new Response(file.stream()).arrayBuffer(), 'Blob.stream()'); }
      catch (error) { failures.push(error); }
    }
    if (typeof FileReader === 'function') {
      try {
        const result = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => reader.result instanceof ArrayBuffer ? resolve(reader.result) : reject(new Error('El lector no devolvió los bytes del video.'));
          reader.onerror = () => reject(reader.error || new Error('No se pudo leer el video seleccionado.'));
          reader.onabort = () => reject(new Error('La lectura del video fue cancelada.'));
          try { reader.readAsArrayBuffer(file); } catch (error) { reject(error); }
        });
        return validateBytes(result, 'FileReader');
      } catch (error) { failures.push(error); }
    }
    if (failures.length) throw failures[failures.length - 1];
    throw new Error('Este navegador no ofrece un método compatible para leer el video seleccionado.');
  }

  async function snapshotHomepageVideoFile(file, mimeType) {
    const bytes = await readHomepageVideoFileBytes(file);
    if (typeof File !== 'function') throw new Error('Este navegador no permite crear una copia estable del video seleccionado.');
    return new File([bytes], String(file.name || 'banner-video'), {
      type: mimeType,
      lastModified: Number(file.lastModified) || Date.now()
    });
  }

  async function videoFileDetails(file) {
    const name = String(file?.name || '').toLowerCase();
    const extension = name.endsWith('.mp4') ? 'mp4' : name.endsWith('.webm') ? 'webm' : '';
    if (!extension) throw new Error('El archivo debe terminar en .mp4 o .webm.');
    const mimeType = extension === 'mp4' ? 'video/mp4' : 'video/webm';
    const suppliedType = String(file?.type || '').toLowerCase();
    if (suppliedType && suppliedType !== mimeType && suppliedType !== 'application/octet-stream') {
      throw new Error(`El tipo MIME no coincide con ${extension.toUpperCase()}.`);
    }
    if (!Number(file.size) || Number(file.size) > MAX_VIDEO_BYTES) throw new Error('El video debe pesar como máximo 20 MiB.');
    const snapshot = await snapshotHomepageVideoFile(file, mimeType);
    const header = new Uint8Array(await snapshot.slice(0, 12).arrayBuffer());
    const isValidMp4 = extension === 'mp4' && header.length >= 8 && String.fromCharCode(...header.slice(4, 8)) === 'ftyp';
    const isValidWebm = extension === 'webm' && header.length >= 4 && header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3;
    if (!isValidMp4 && !isValidWebm) throw new Error('La firma del archivo no coincide con un video MP4/WebM válido.');
    return { extension, mimeType, file: snapshot };
  }

  async function uploadVideo(index, sourceFile) {
    const context = currentContext();
    if (!context) {
      setStatus('La sesión ya no es válida. Inicia sesión nuevamente antes de subir un video.', 'err');
      return;
    }
    if (!isSandboxProject()) {
      setStatus(`La carga está deshabilitada: el proyecto Supabase debe ser exactamente ${EXPECTED_PROJECT_REF}.`, 'err');
      renderEditors();
      return;
    }
    const startingRow = state.data?.banners?.[index];
    const targetId = String(startingRow?.id || '');
    if (!startingRow || !isUuid(targetId) || startingRow.media_type !== 'video') {
      setStatus('No se subió ningún archivo: selecciona un banner de video válido.', 'err');
      return;
    }
    const startingVideoUrl = String(startingRow.video_url ?? '');
    if (!crypto?.randomUUID) {
      setStatus('No se subió ningún archivo: este navegador no ofrece crypto.randomUUID() para una ruta segura.', 'err');
      return;
    }
    const uploadKey = `banners:${targetId}:video_url`;
    if (state.uploadKeys.has(uploadKey)) return;
    state.uploadKeys.add(uploadKey);
    const sessionKey = context.key;
    renderEditors();
    setStatus('Validando y subiendo el video al bucket independiente de Sandbox…', '');
    try {
      await assertAdminContext(context);
      const details = await videoFileDetails(sourceFile);
      if (!context.isCurrent() || state.contextKey !== sessionKey) return;
      await assertAdminContext(context);
      if (!isSandboxProject()) throw new Error(`La carga se canceló: el proyecto debe ser exactamente ${EXPECTED_PROJECT_REF}.`);
      const objectPath = `homepage-video/${context.userId}/${crypto.randomUUID()}.${details.extension}`;
      const storage = sb.storage.from(VIDEO_UPLOAD_BUCKET);
      const uploaded = await storage.upload(objectPath, details.file, {
        upsert: false,
        contentType: details.mimeType,
        cacheControl: '31536000'
      });
      if (!context.isCurrent() || state.contextKey !== sessionKey) return;
      if (uploaded?.error) throw uploaded.error;
      const publicResult = storage.getPublicUrl(objectPath);
      const publicUrl = safeVideoUrl(publicResult?.data?.publicUrl);
      if (!publicUrl) throw new Error('El video se subió, pero Storage no devolvió una URL pública MP4/WebM HTTPS válida. El archivo no se eliminará automáticamente.');
      await assertAdminContext(context);
      if (!context.isCurrent() || state.contextKey !== sessionKey) return;
      const row = state.data?.banners?.find(item => String(item.id) === targetId);
      if (!row || row.media_type !== 'video') throw new Error('El banner cambió durante la carga. El video queda sin referencia y no se eliminará automáticamente.');
      if (!canApplyUploadToField(row, 'video_url', startingVideoUrl)) throw new Error('La URL del video cambió durante la carga. Se conservó tu edición más reciente; el archivo subido quedó sin asociar y no se eliminará automáticamente.');
      row.video_url = publicUrl;
      markDirty();
      renderEditors();
      setStatus('Video subido al Storage Sandbox y asociado al borrador. Guarda los cambios para publicar la referencia.', 'ok');
    } catch (error) {
      if (!context.isCurrent() || state.contextKey !== sessionKey) return;
      setStatus(`No se pudo subir el video: ${String(error?.message || error)}`, 'err');
    } finally {
      if (state.contextKey === sessionKey) {
        state.uploadKeys.delete(uploadKey);
        renderEditors();
      }
    }
  }

  function installShowHook() {
    const originalShow = window.show;
    if (typeof originalShow !== 'function' || originalShow.__storefrontHomepageWrapped) return;
    const wrappedShow = function (id, buttonElement) {
      const result = originalShow.apply(this, arguments);
      if (id === 'homepage') {
        const pageTitle = document.getElementById('pageTitle');
        if (pageTitle) pageTitle.textContent = 'Página de inicio';
        void loadConfig(false);
      }
      return result;
    };
    wrappedShow.__storefrontHomepageWrapped = true;
    window.show = wrappedShow;
  }

  function installLockHook() {
    const originalLock = window.lockAdminPanel;
    if (typeof originalLock !== 'function' || originalLock.__storefrontHomepageWrapped) return;
    const wrappedLock = function () {
      clearSessionData();
      state.contextKey = '';
      setStatus('La sesión administrativa terminó. Inicia sesión nuevamente para consultar la configuración.', 'err');
      return originalLock.apply(this, arguments);
    };
    wrappedLock.__storefrontHomepageWrapped = true;
    window.lockAdminPanel = wrappedLock;
  }

  buildShell();
  installShowHook();
  installLockHook();
  window.storefrontHomepageAdmin = Object.freeze({
    load: () => loadConfig(true),
    preview: () => { if (!state.loaded) return false; state.preview = true; renderEditors(); return true; },
    save: saveConfig,
    isSandboxProject,
    getDraft: () => state.data ? JSON.parse(JSON.stringify(state.data)) : null
  });
})();
