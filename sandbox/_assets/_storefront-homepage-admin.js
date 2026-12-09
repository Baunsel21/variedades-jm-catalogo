(() => {
  'use strict';

  const PROJECT_REF = 'xfrxvpzmderenmudegqt';
  const EXPECTED_SUPABASE_URL = `https://${PROJECT_REF}.supabase.co`;
  const STORAGE_BUCKET = 'sirevya-sandbox-admin';
  const LOCAL_STORAGE_KEY = 'sirevya-homepage-preview-v1';
  const SECTION_KEYS = ['best_sellers', 'promotions', 'favorites', 'special_offers'];
  const VISIBLE_SECTION_KEYS = ['best_sellers', 'promotions', 'special_offers'];
  const SECTION_LABELS = Object.freeze({
    best_sellers: 'Más vendidos',
    promotions: 'Promociones',
    special_offers: 'Ofertas especiales'
  });
  const SECTION_DEFAULTS = Object.freeze({
    best_sellers: 'Más vendidos',
    promotions: 'Promociones',
    favorites: 'Legacy row',
    special_offers: 'Ofertas especiales'
  });
  const SECTION_OPTIONS = [5000, 7000, 10000];
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const CATEGORY_ID_RE = /^(0|[1-9][0-9]{0,18})$/;
  const MAX_CATEGORY_ID = 9223372036854775807n;
  const MAX_WEBP_BYTES = 5 * 1024 * 1024;
  const MAX_SOURCE_BYTES = 20 * 1024 * 1024;

  const $ = (id) => document.getElementById(id);
  const statusNode = $('editor-status');
  const authPanel = $('auth-panel');
  const editorPanel = $('editor-panel');
  const editorContent = $('editor-content');
  const saveButton = $('save-button');
  const localSaveButton = $('local-save-button');
  const logoutButton = $('logout-button');
  const reloadButton = $('reload-button');
  const previewPanel = document.querySelector('.preview-panel');
  const previewFrame = $('store-preview');
  const previewCaption = $('preview-caption');
  const modeNote = $('mode-note');

  const meta = (name) => document.querySelector(`meta[name="${name}"]`)?.content || '';
  const pageUrl = meta('sirevya-supabase-url');
  const publicAnonKey = meta('sirevya-supabase-anon-key');
  const query = new URLSearchParams(window.location.search);
  const requestedLocalPreview = query.get('preview') === 'local';
  const previewBuildMarked = meta('sirevya-build-target') === 'preview-local'
    && meta('sirevya-preview-build') === 'true'
    && meta('sirevya-environment') === 'sandbox';
  const localPreview = requestedLocalPreview && previewBuildMarked;

  const state = {
    client: null,
    session: null,
    userId: '',
    sessionEpoch: 0,
    generation: 0,
    data: null,
    localProducts: [],
    localMode: localPreview,
    serverAuthorized: false,
    loaded: false,
    loading: false,
    saving: false,
    uploading: 0,
    dirty: false,
    localDraftPersisted: false,
    revision: 0
  };

  function setStatus(message, tone = '') {
    statusNode.textContent = String(message || '');
    if (tone) statusNode.dataset.tone = tone;
    else delete statusNode.dataset.tone;
  }

  function isSandboxTarget() {
    if (!previewBuildMarked || pageUrl !== EXPECTED_SUPABASE_URL || !publicAnonKey || meta('sirevya-environment') !== 'sandbox') return false;
    try {
      const parsed = new URL(pageUrl);
      return parsed.protocol === 'https:'
        && parsed.hostname === `${PROJECT_REF}.supabase.co`
        && parsed.origin === EXPECTED_SUPABASE_URL
        && parsed.pathname === '/'
        && parsed.search === ''
        && parsed.hash === ''
        && parsed.username === ''
        && parsed.password === '';
    } catch {
      return false;
    }
  }

  function assertSandboxTarget() {
    if (!isSandboxTarget()) {
      throw new Error(`Operación bloqueada: el editor solo admite la URL exacta ${EXPECTED_SUPABASE_URL}. No se leyó ni modificó ningún otro proyecto.`);
    }
    if (state.client) {
      let clientOrigin = '';
      try { clientOrigin = new URL(state.client.supabaseUrl).origin; } catch { /* Reject below. */ }
      if (clientOrigin !== EXPECTED_SUPABASE_URL) throw new Error('La instancia Supabase ya creada no apunta exactamente a Sandbox; operación cancelada.');
    }
  }

  function exactKeys(value, keys, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label}: se esperaba un objeto.`);
    const actual = Object.keys(value).sort();
    const expected = [...keys].sort();
    if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
      throw new Error(`${label}: forma distinta al contrato instalado; no se habilitó el guardado.`);
    }
  }

  function integer(value, min, max, label) {
    const n = Number(value);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${label} debe ser un entero entre ${min} y ${max}.`);
    return n;
  }

  function httpsUrl(value, { allowEmpty = false } = {}) {
    const text = String(value ?? '').trim();
    if (allowEmpty && text === '') return '';
    try {
      const parsed = new URL(text);
      if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) return '';
      return parsed.href;
    } catch {
      return '';
    }
  }

  function safeVideoUrl(value) {
    const text = String(value ?? '').trim();
    try {
      const parsed = new URL(text);
      if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash || !/\.(mp4|webm)$/i.test(parsed.pathname)) return '';
      return parsed.href;
    } catch {
      return '';
    }
  }

  function normalizeRemoteConfig(raw) {
    exactKeys(raw, ['version', 'slide_interval_ms', 'banners', 'categories', 'sections'], 'Configuración');
    if (raw.version !== 1 || !SECTION_OPTIONS.includes(Number(raw.slide_interval_ms))) throw new Error('La configuración no coincide con la versión o intervalo admitidos.');
    if (!Array.isArray(raw.banners) || raw.banners.length > 20 || !Array.isArray(raw.categories) || raw.categories.length > 100 || !Array.isArray(raw.sections) || raw.sections.length !== 4) {
      throw new Error('Supabase devolvió listas de portada con tamaños no admitidos.');
    }

    const bannerKeys = ['id', 'title', 'subtitle', 'image_url', 'mobile_image_url', 'alt_text', 'button_label', 'link_type', 'link_product_id', 'link_category_id', 'link_section_key', 'external_url', 'sort_order', 'active'];
    const bannerMediaKeys = ['media_type', 'video_url'];
    const bannerIds = new Set();
    const banners = raw.banners.map((row, index) => {
      const hasMediaFields = Object.prototype.hasOwnProperty.call(row || {}, 'media_type') || Object.prototype.hasOwnProperty.call(row || {}, 'video_url');
      exactKeys(row, hasMediaFields ? [...bannerKeys, ...bannerMediaKeys] : bannerKeys, `Banner ${index + 1}`);
      if (!UUID_RE.test(String(row.id || '')) || bannerIds.has(String(row.id))) throw new Error(`El banner ${index + 1} tiene un identificador inválido o repetido.`);
      bannerIds.add(String(row.id));
      if (typeof row.title !== 'string' || typeof row.subtitle !== 'string' || typeof row.image_url !== 'string' || typeof row.mobile_image_url !== 'string' || typeof row.alt_text !== 'string' || typeof row.button_label !== 'string' || typeof row.external_url !== 'string' || typeof row.active !== 'boolean') throw new Error(`Los campos del banner ${index + 1} no cumplen el contrato.`);
      const mediaType = hasMediaFields ? row.media_type : 'image';
      const videoUrl = hasMediaFields ? row.video_url : '';
      if (hasMediaFields && (typeof mediaType !== 'string' || !['image', 'video'].includes(mediaType) || typeof videoUrl !== 'string' || (mediaType === 'video' && !safeVideoUrl(videoUrl)) || (mediaType === 'image' && videoUrl !== ''))) throw new Error(`El medio del banner ${index + 1} no cumple el contrato de video Sandbox.`);
      if (!['none', 'catalog', 'product', 'category', 'section', 'url'].includes(row.link_type)) throw new Error(`El banner ${index + 1} tiene un destino desconocido.`);
      if (row.link_product_id !== null && typeof row.link_product_id !== 'string') throw new Error(`El producto del banner ${index + 1} no es válido.`);
      if (row.link_category_id !== null && typeof row.link_category_id !== 'string') throw new Error(`La categoría del banner ${index + 1} no es válida.`);
      if (row.link_section_key !== null && typeof row.link_section_key !== 'string') throw new Error(`La sección del banner ${index + 1} no es válida.`);
      let linkType = row.link_type;
      if (linkType === 'section' && row.link_section_key === 'favorites') linkType = 'none';
      const normalized = {
        id: String(row.id), title: row.title, subtitle: row.subtitle, image_url: row.image_url,
        mobile_image_url: row.mobile_image_url, alt_text: row.alt_text, button_label: row.button_label,
        link_type: linkType,
        link_product_id: linkType === 'product' ? row.link_product_id : null,
        link_category_id: linkType === 'category' ? row.link_category_id : null,
        link_section_key: linkType === 'section' ? row.link_section_key : null,
        external_url: linkType === 'url' ? row.external_url : '',
        sort_order: integer(row.sort_order, 0, 999999, `Orden del banner ${index + 1}`),
        active: row.active
      };
      if (hasMediaFields) Object.assign(normalized, { media_type: mediaType, video_url: videoUrl });
      return normalized;
    }).sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id));
    banners.forEach((row, index) => { row.sort_order = index; });

    const categoryKeys = ['category_id', 'display_name', 'image_url', 'alt_text', 'is_featured', 'sort_order', 'active'];
    const categoryIds = new Set();
    const categories = raw.categories.map((row, index) => {
      exactKeys(row, categoryKeys, `Categoría ${index + 1}`);
      const id = String(row.category_id ?? '');
      if (!CATEGORY_ID_RE.test(id) || BigInt(id) > MAX_CATEGORY_ID || categoryIds.has(id)) throw new Error(`La categoría ${index + 1} tiene un identificador inválido o repetido.`);
      categoryIds.add(id);
      if (typeof row.display_name !== 'string' || typeof row.image_url !== 'string' || typeof row.alt_text !== 'string' || typeof row.is_featured !== 'boolean' || typeof row.active !== 'boolean') throw new Error(`Los campos de la categoría ${index + 1} no cumplen el contrato.`);
      return { category_id: id, display_name: row.display_name, image_url: row.image_url, alt_text: row.alt_text, is_featured: row.is_featured, sort_order: integer(row.sort_order, 0, 999999, `Orden de categoría ${index + 1}`), active: row.active };
    }).sort((a, b) => a.sort_order - b.sort_order || a.category_id.localeCompare(b.category_id));
    categories.forEach((row, index) => { row.sort_order = index; });

    const sectionKeys = ['key', 'title', 'active', 'product_limit', 'show_view_more', 'sort_order', 'layout', 'product_ids'];
    const byKey = new Map();
    for (const [index, row] of raw.sections.entries()) {
      exactKeys(row, sectionKeys, `Bloque ${index + 1}`);
      if (!SECTION_KEYS.includes(row.key) || byKey.has(row.key)) throw new Error('Supabase devolvió bloques desconocidos o repetidos.');
      if (typeof row.title !== 'string' || typeof row.active !== 'boolean' || typeof row.show_view_more !== 'boolean' || !['rail', 'grid'].includes(row.layout) || !Array.isArray(row.product_ids) || row.product_ids.some(id => typeof id !== 'string' || !UUID_RE.test(id))) throw new Error(`El bloque ${row.key} no cumple el contrato.`);
      const ids = row.product_ids.map(String);
      if (new Set(ids).size !== ids.length) throw new Error(`El bloque ${row.key} contiene productos repetidos.`);
      byKey.set(row.key, {
        key: row.key, title: row.title, active: row.active,
        product_limit: integer(row.product_limit, 1, 12, `Límite de ${row.key}`),
        show_view_more: row.show_view_more,
        sort_order: integer(row.sort_order, 0, 99, `Orden de ${row.key}`),
        layout: row.layout, product_ids: ids
      });
    }
    if (SECTION_KEYS.some(key => !byKey.has(key))) throw new Error('La configuración debe contener los cuatro bloques que exige el contrato legado.');
    if (byKey.get('favorites')) {
      const legacy = byKey.get('favorites');
      legacy.active = false;
      legacy.show_view_more = false;
      legacy.sort_order = 99;
    }
    const sections = SECTION_KEYS.map(key => byKey.get(key)).sort((a, b) => a.sort_order - b.sort_order || SECTION_KEYS.indexOf(a.key) - SECTION_KEYS.indexOf(b.key));
    sections.filter(row => VISIBLE_SECTION_KEYS.includes(row.key)).forEach((row, index) => { row.sort_order = index; });
    return { version: 1, slide_interval_ms: Number(raw.slide_interval_ms), banners, categories, sections };
  }

  function buildRemotePayload() {
    if (!state.data) throw new Error('No hay configuración cargada desde la RPC administrativa.');
    const slideInterval = integer(state.data.slide_interval_ms, 5000, 10000, 'Duración de diapositiva');
    if (!SECTION_OPTIONS.includes(slideInterval)) throw new Error('El intervalo debe ser 5, 7 o 10 segundos.');
    if (state.data.banners.length > 20 || state.data.categories.length > 100) throw new Error('Se superó el máximo admitido de banners o categorías.');

    const banners = state.data.banners.map((row, index) => {
      const label = `Banner ${index + 1}`;
      const title = String(row.title || '').trim();
      const subtitle = String(row.subtitle || '').trim();
      const imageUrl = httpsUrl(row.image_url);
      const mobileUrl = httpsUrl(row.mobile_image_url, { allowEmpty: true });
      const alt = String(row.alt_text || '').trim();
      const buttonLabel = String(row.button_label || '').trim();
      const linkType = ['none', 'catalog', 'product', 'category', 'section', 'url'].includes(row.link_type) ? row.link_type : 'none';
      if (!UUID_RE.test(String(row.id || '')) || title.length < 1 || title.length > 120 || subtitle.length > 240 || !imageUrl || !mobileUrl && String(row.mobile_image_url || '').trim() !== '' || alt.length < 1 || alt.length > 200 || buttonLabel.length > 40) throw new Error(`${label}: completa título, imagen HTTPS y texto alternativo válido.`);
      let linkProduct = null;
      let linkCategory = null;
      let linkSection = null;
      let externalUrl = '';
      if (linkType === 'product') {
        linkProduct = String(row.link_product_id || '').trim();
        if (!UUID_RE.test(linkProduct)) throw new Error(`${label}: escribe un UUID válido para el producto de destino.`);
      } else if (linkType === 'category') {
        linkCategory = String(row.link_category_id || '').trim();
        if (!CATEGORY_ID_RE.test(linkCategory) || BigInt(linkCategory) > MAX_CATEGORY_ID) throw new Error(`${label}: escribe el ID numérico de una categoría existente.`);
      } else if (linkType === 'section') {
        linkSection = String(row.link_section_key || '');
        if (!VISIBLE_SECTION_KEYS.includes(linkSection)) throw new Error(`${label}: selecciona uno de los tres bloques visibles.`);
      } else if (linkType === 'url') {
        externalUrl = httpsUrl(row.external_url);
        if (!externalUrl) throw new Error(`${label}: el destino externo debe usar HTTPS.`);
      }
      const payloadRow = {
        id: String(row.id), title, subtitle, image_url: imageUrl, mobile_image_url: mobileUrl,
        alt_text: alt, button_label: buttonLabel, link_type: linkType,
        link_product_id: linkProduct, link_category_id: linkCategory,
        link_section_key: linkSection, external_url: externalUrl,
        sort_order: index, active: row.active === true
      };
      const hasMediaFields = Object.prototype.hasOwnProperty.call(row, 'media_type') || Object.prototype.hasOwnProperty.call(row, 'video_url');
      if (hasMediaFields) {
        const mediaType = row.media_type === 'video' ? 'video' : row.media_type === 'image' ? 'image' : '';
        const videoUrl = mediaType === 'video' ? safeVideoUrl(row.video_url) : '';
        if (!mediaType || (mediaType === 'video' && !videoUrl) || (mediaType === 'image' && String(row.video_url || '').trim())) throw new Error(`${label}: conserva un tipo de medio válido; los videos requieren HTTPS directo .mp4/.webm. No se suben videos desde este editor.`);
        payloadRow.media_type = mediaType;
        payloadRow.video_url = videoUrl;
      }
      return payloadRow;
    });

    const categories = state.data.categories.map((row, index) => {
      const id = String(row.category_id || '').trim();
      const displayName = String(row.display_name || '').trim();
      const imageUrl = httpsUrl(row.image_url);
      const alt = String(row.alt_text || '').trim();
      if (!CATEGORY_ID_RE.test(id) || BigInt(id) > MAX_CATEGORY_ID || displayName.length < 1 || displayName.length > 80 || !imageUrl || alt.length < 1 || alt.length > 200) throw new Error(`Categoría ${index + 1}: verifica ID, nombre, imagen HTTPS y texto alternativo.`);
      return { category_id: id, display_name: displayName, image_url: imageUrl, alt_text: alt, is_featured: row.is_featured === true, sort_order: index, active: row.active === true };
    });
    if (new Set(categories.map(row => row.category_id)).size !== categories.length) throw new Error('No repitas el ID de una categoría.');

    const byKey = new Map(state.data.sections.map(row => [row.key, row]));
    if (SECTION_KEYS.some(key => !byKey.has(key))) throw new Error('El contrato requiere los cuatro bloques internos de portada.');
    const sections = SECTION_KEYS.map((key) => {
      const row = byKey.get(key);
      const title = String(row.title || '').trim();
      const products = Array.isArray(row.product_ids) ? row.product_ids.map(value => String(value).trim()).filter(Boolean) : [];
      if ((key !== 'favorites' && title.length < 1) || title.length > 80) throw new Error(`${SECTION_LABELS[key] || 'Bloque interno'}: el título debe tener como máximo 80 caracteres y los tres bloques visibles deben tener texto.`);
      if (products.some(id => !UUID_RE.test(id)) || new Set(products).size !== products.length) throw new Error(`${SECTION_LABELS[key] || 'Bloque interno'}: usa UUID de producto válidos y sin duplicados.`);
      return {
        key, title, active: key === 'favorites' ? false : row.active === true,
        product_limit: integer(row.product_limit, 1, 12, `Límite de ${SECTION_LABELS[key] || key}`),
        show_view_more: key === 'favorites' ? false : row.show_view_more === true,
        sort_order: key === 'favorites' ? 99 : integer(row.sort_order, 0, 99, `Orden de ${SECTION_LABELS[key] || key}`),
        layout: row.layout === 'grid' ? 'grid' : 'rail', product_ids: products
      };
    });
    const payload = { version: 1, slide_interval_ms: slideInterval, banners, categories, sections };
    exactKeys(payload, ['version', 'slide_interval_ms', 'banners', 'categories', 'sections'], 'Payload');
    return payload;
  }

  function markDirty() {
    state.dirty = true;
    state.revision += 1;
    updateButtons();
    if (state.localMode) updateLocalDirtyLabel();
  }

  function updateLocalDirtyLabel() {
    const node = $('dirty-label');
    if (!node) return;
    node.textContent = state.dirty ? 'Borrador local sin guardar' : (state.localDraftPersisted ? 'Borrador local guardado' : 'Muestra inicial no guardada');
    node.classList.toggle('is-dirty', state.dirty);
  }

  function updateButtons() {
    const remoteReady = !state.localMode && state.serverAuthorized && state.loaded && !state.saving && state.uploading === 0 && !!state.session;
    saveButton.hidden = state.localMode;
    saveButton.disabled = !remoteReady || !state.dirty;
    localSaveButton.hidden = !state.localMode;
    localSaveButton.disabled = !state.dirty;
    reloadButton.textContent = state.localMode ? 'Descartar y recargar' : 'Recargar';
    logoutButton.hidden = state.localMode;
    $('session-label').textContent = state.localMode ? 'Preview-local · sin sesión' : (state.session?.user?.email || 'Sesión Sandbox');
    if (state.localMode) updateLocalDirtyLabel();
    else {
      const dirty = $('dirty-label');
      dirty.textContent = state.dirty ? 'Cambios sin guardar' : (state.loaded ? 'Sin cambios pendientes' : 'Sin configuración');
      dirty.classList.toggle('is-dirty', state.dirty);
    }
  }

  function create(tag, className = '', text = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== '') node.textContent = String(text);
    return node;
  }

  function makeButton(text, action, className = '', title = '') {
    const button = create('button', className, text);
    button.type = 'button';
    button.dataset.action = action;
    if (title) button.title = title;
    return button;
  }

  function makeField(labelText, value, { collection, index, field, type = 'text', maxLength, min, max, placeholder, full = false, help = '' } = {}) {
    const label = create('label', `field${full ? ' full' : ''}`);
    label.append(create('span', '', labelText));
    const input = create(type === 'textarea' ? 'textarea' : 'input');
    if (type !== 'textarea') input.type = type;
    input.value = Array.isArray(value) ? value.join('\n') : String(value ?? '');
    if (maxLength) input.maxLength = maxLength;
    if (min !== undefined) input.min = String(min);
    if (max !== undefined) input.max = String(max);
    if (placeholder) input.placeholder = placeholder;
    input.dataset.collection = collection;
    input.dataset.index = String(index);
    input.dataset.field = field;
    label.append(input);
    if (help) label.append(create('small', '', help));
    return label;
  }

  function makeSelect(labelText, value, options, { collection, index, field, full = false } = {}) {
    const label = create('label', `field${full ? ' full' : ''}`);
    label.append(create('span', '', labelText));
    const select = create('select');
    select.dataset.collection = collection;
    select.dataset.index = String(index);
    select.dataset.field = field;
    for (const option of options) {
      const node = create('option', '', option.label);
      node.value = option.value;
      node.selected = String(option.value) === String(value ?? '');
      select.append(node);
    }
    label.append(select);
    return label;
  }

  function makeCheck(labelText, checked, { collection, index, field } = {}) {
    const label = create('label', 'check-field');
    const input = create('input');
    input.type = 'checkbox';
    input.checked = checked === true;
    input.dataset.collection = collection;
    input.dataset.index = String(index);
    input.dataset.field = field;
    label.append(input, create('span', '', labelText));
    return label;
  }

  function makeImagePreview(value, alt) {
    const image = create('img', 'image-preview');
    image.alt = alt || '';
    image.loading = 'lazy';
    const source = imagePreviewSource(value);
    if (source) image.src = source;
    else image.hidden = true;
    image.addEventListener('error', () => { image.hidden = true; });
    return image;
  }

  function imagePreviewSource(value) {
    const text = String(value || '').trim();
    if (!text || /[\u0000-\u001f]/.test(text)) return '';
    if (text.startsWith('/') && !text.startsWith('//')) return text;
    return httpsUrl(text);
  }

  function makeImageUpload(collection, index, field, labelText) {
    const label = create('label');
    label.append(create('span', '', labelText));
    const input = create('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.disabled = state.localMode;
    if (state.localMode) input.title = 'Carga deshabilitada en preview-local; el borrador solo usa localStorage.';
    input.dataset.uploadCollection = collection;
    input.dataset.uploadIndex = String(index);
    input.dataset.uploadField = field;
    input.setAttribute('aria-label', labelText);
    label.append(input);
    return label;
  }

  function card(title, collection, index, total, removable = true) {
    const root = create('article', 'editor-card');
    const head = create('div', 'card-heading');
    const heading = create('h3', '', title);
    const actions = create('div', 'row-actions');
    actions.append(makeButton('↑', 'move-up', '', 'Subir una posición'));
    actions.append(makeButton('↓', 'move-down', '', 'Bajar una posición'));
    if (removable) actions.append(makeButton('Quitar', 'remove-row', 'danger'));
    for (const button of actions.children) {
      button.dataset.collection = collection;
      button.dataset.index = String(index);
      const position = collection === 'sections' ? state.data.sections.filter(item => VISIBLE_SECTION_KEYS.includes(item.key)).findIndex(item => item.key === state.data.sections[index]?.key) : index;
      const length = collection === 'sections' ? VISIBLE_SECTION_KEYS.length : total;
      button.disabled = (button.dataset.action === 'move-up' && position <= 0) || (button.dataset.action === 'move-down' && position >= length - 1);
    }
    head.append(heading, actions);
    root.append(head);
    return root;
  }

  function bannerCard(row, index, total) {
    const root = card(index === 0 ? 'Imagen principal / banner' : `Banner ${index + 1}`, 'banners', index, total);
    const fields = create('div', 'fields');
    fields.append(makeField('Título', row.title, { collection: 'banners', index, field: 'title', maxLength: 120 }));
    fields.append(makeField('Subtítulo', row.subtitle, { collection: 'banners', index, field: 'subtitle', maxLength: 240 }));
    fields.append(makeField('Texto del CTA', row.button_label, { collection: 'banners', index, field: 'button_label', maxLength: 40 }));
    fields.append(makeField('Texto alternativo', row.alt_text, { collection: 'banners', index, field: 'alt_text', maxLength: 200 }));
    fields.append(makeField('Imagen principal (HTTPS)', row.image_url, { collection: 'banners', index, field: 'image_url', maxLength: 2048, full: true, placeholder: 'https://…' }));
    fields.append(makeField('Imagen móvil (opcional)', row.mobile_image_url, { collection: 'banners', index, field: 'mobile_image_url', maxLength: 2048, full: true, placeholder: 'https://…' }));
    if (Object.prototype.hasOwnProperty.call(row, 'media_type')) {
      fields.append(makeSelect('Tipo de medio existente', row.media_type, [{ value: 'image', label: 'Imagen WebP' }, { value: 'video', label: 'Video ya alojado' }], { collection: 'banners', index, field: 'media_type' }));
      if (row.media_type === 'video') fields.append(makeField('URL directa HTTPS del video (.mp4/.webm)', row.video_url, { collection: 'banners', index, field: 'video_url', maxLength: 2048, placeholder: 'https://…/video.mp4', help: 'Se conserva el video existente; este editor solo sube imágenes WebP.' }));
    }
    fields.append(makeSelect('Destino del CTA', row.link_type, [
      { value: 'none', label: 'Sin destino' }, { value: 'catalog', label: 'Catálogo' },
      { value: 'product', label: 'Producto (UUID manual)' }, { value: 'category', label: 'Categoría (ID manual)' },
      { value: 'section', label: 'Bloque comercial' }, { value: 'url', label: 'URL HTTPS' }
    ], { collection: 'banners', index, field: 'link_type' }));
    if (row.link_type === 'product') fields.append(makeField('UUID de producto', row.link_product_id, { collection: 'banners', index, field: 'link_product_id', maxLength: 36, placeholder: 'UUID de un producto existente' }));
    if (row.link_type === 'category') fields.append(makeField('ID numérico de categoría', row.link_category_id, { collection: 'banners', index, field: 'link_category_id', maxLength: 19 }));
    if (row.link_type === 'section') fields.append(makeSelect('Bloque de destino', row.link_section_key, VISIBLE_SECTION_KEYS.map(key => ({ value: key, label: SECTION_LABELS[key] })), { collection: 'banners', index, field: 'link_section_key' }));
    if (row.link_type === 'url') fields.append(makeField('URL externa HTTPS', row.external_url, { collection: 'banners', index, field: 'external_url', maxLength: 2048, placeholder: 'https://…' }));
    root.append(fields, makeCheck('Mostrar este banner', row.active, { collection: 'banners', index, field: 'active' }));
    const media = create('div', 'image-tools');
    media.append(makeImagePreview(row.image_url, row.alt_text), makeImageUpload('banners', index, 'image_url', 'Subir imagen WebP principal'), makeImageUpload('banners', index, 'mobile_image_url', 'Subir WebP móvil'));
    root.append(media);
    return root;
  }

  function categoryCard(row, index, total) {
    const root = card(`Categoría ${index + 1}`, 'categories', index, total);
    const wrap = create('div', 'category-tile');
    wrap.append(makeImagePreview(row.image_url, row.alt_text));
    const right = create('div');
    const fields = create('div', 'fields');
    fields.append(makeField('ID de categoría existente', row.category_id, { collection: 'categories', index, field: 'category_id', maxLength: 19, placeholder: 'ID numérico de categories.id' }));
    fields.append(makeField('Nombre visible', row.display_name, { collection: 'categories', index, field: 'display_name', maxLength: 80 }));
    fields.append(makeField('Imagen HTTPS', row.image_url, { collection: 'categories', index, field: 'image_url', maxLength: 2048, full: true, placeholder: 'https://…' }));
    fields.append(makeField('Texto alternativo', row.alt_text, { collection: 'categories', index, field: 'alt_text', maxLength: 200 }));
    right.append(fields, makeCheck('Visible en la portada', row.active, { collection: 'categories', index, field: 'active' }), makeCheck('Destacada', row.is_featured, { collection: 'categories', index, field: 'is_featured' }));
    const tools = create('div', 'image-tools');
    tools.append(makeImageUpload('categories', index, 'image_url', 'Subir imagen WebP'));
    right.append(tools);
    wrap.append(right);
    root.append(wrap);
    return root;
  }

  function productIdsControl(row, index) {
    if (state.localMode && state.localProducts.length > 0) {
      const label = create('label', 'field full');
      label.append(create('span', '', 'Productos de muestra (snapshot local de solo lectura)'));
      const select = create('select');
      select.multiple = true;
      select.size = Math.min(8, Math.max(4, state.localProducts.length));
      select.dataset.collection = 'sections';
      select.dataset.index = String(index);
      select.dataset.field = 'product_ids';
      select.setAttribute('aria-label', `Productos para ${SECTION_LABELS[row.key]}`);
      const chosen = new Set(row.product_ids.map(String));
      for (const product of state.localProducts) {
        const option = create('option', '', `${product.name}${product.code ? ` · ${product.code}` : ''}`);
        option.value = product.id;
        option.selected = chosen.has(product.id);
        select.append(option);
      }
      for (const id of chosen) {
        if (!state.localProducts.some(product => product.id === id)) {
          const option = create('option', '', `ID conservado fuera del snapshot · ${id}`);
          option.value = id;
          option.selected = true;
          select.append(option);
        }
      }
      label.append(select, create('small', '', 'Solo ayuda al preview local; estos productos de muestra no se envían a Sandbox.'));
      return label;
    }
    return makeField('UUID de productos (uno por línea)', row.product_ids, {
      collection: 'sections', index, field: 'product_ids', type: 'textarea', full: true,
      placeholder: 'UUID de un producto existente',
      help: 'No se consulta el catálogo desde este editor. La RPC validará los UUID contra el catálogo Sandbox.'
    });
  }

  function sectionCard(row, index, visibleIndex, total) {
    const root = card(SECTION_LABELS[row.key], 'sections', index, total, false);
    for (const button of root.querySelectorAll('[data-action]')) button.dataset.index = String(visibleIndex);
    const fields = create('div', 'fields');
    fields.append(makeField('Título visible', row.title, { collection: 'sections', index, field: 'title', maxLength: 80 }));
    fields.append(makeField('Límite de productos', row.product_limit, { collection: 'sections', index, field: 'product_limit', type: 'number', min: 1, max: 12 }));
    fields.append(makeSelect('Diseño', row.layout, [{ value: 'rail', label: 'Carrusel' }, { value: 'grid', label: 'Cuadrícula' }], { collection: 'sections', index, field: 'layout' }));
    fields.append(productIdsControl(row, index));
    root.append(fields, makeCheck('Visible en portada', row.active, { collection: 'sections', index, field: 'active' }), makeCheck('Mostrar enlace “Ver más”', row.show_view_more, { collection: 'sections', index, field: 'show_view_more' }));
    return root;
  }

  function renderGroup(title, help, rows, renderer, addText = '', addAction = '') {
    const group = create('fieldset', 'editor-group');
    const legend = create('legend', '', title);
    if (addText) {
      const add = makeButton(addText, addAction, 'inline-button');
      add.classList.add('group-add');
      legend.append(' ', add);
    }
    group.append(legend, create('p', 'group-help', help));
    const cards = create('div', 'cards');
    if (rows.length) rows.forEach((row, visibleIndex) => cards.append(renderer(row, visibleIndex, rows.length)));
    else cards.append(create('div', 'empty-state', 'Aún no hay elementos configurados. Agrega uno y completa los campos requeridos antes de guardar.'));
    group.append(cards);
    return group;
  }

  function renderEditors() {
    if (!state.data) return;
    const content = document.createDocumentFragment();
    const intervalGroup = create('section', 'editor-card');
    intervalGroup.append(create('h2', '', 'Presentación'), create('p', 'group-help', 'Tiempo entre diapositivas del banner principal.'));
    intervalGroup.append(makeSelect('Intervalo', state.data.slide_interval_ms, SECTION_OPTIONS.map(value => ({ value, label: `${value / 1000} segundos` })), { collection: 'root', index: 0, field: 'slide_interval_ms' }));
    content.append(intervalGroup);

    const bannerRows = [...state.data.banners].sort((a, b) => a.sort_order - b.sort_order);
    content.append(renderGroup('Imagen principal y banners', 'Edita las imágenes principales, textos, CTA, destinos y visibilidad. Las rutas se suben como WebP al Storage Sandbox.', bannerRows, bannerCard, '＋ Agregar banner', 'add-banner'));

    const categoryRows = [...state.data.categories].sort((a, b) => a.sort_order - b.sort_order);
    content.append(renderGroup('Categorías destacadas', 'Reordena y activa los mosaicos ya configurados. Puedes añadir una referencia por ID; la RPC verificará que exista, sin consultar tablas desde el navegador.', categoryRows, categoryCard, '＋ Agregar categoría existente', 'add-category'));

    const visible = state.data.sections.filter(row => VISIBLE_SECTION_KEYS.includes(row.key)).sort((a, b) => a.sort_order - b.sort_order);
    const sectionCards = visible.map((row, visibleIndex) => sectionCard(row, state.data.sections.findIndex(item => item.key === row.key), visibleIndex, visible.length));
    content.append(renderGroup('Bloques comerciales', 'Configura por separado “Más vendidos”, “Promociones” y “Ofertas especiales”.', sectionCards, (node) => node));
    editorContent.replaceChildren(content);
    updateButtons();
    if (state.localMode) previewCaption.textContent = 'Modo preview-local: el iframe /?preview=local lee el mismo borrador localStorage. No se realizan autenticación, RPC ni escrituras remotas.';
  }

  function makeDefaultLocalDraft(products = []) {
    const image = '/hero-sirevya.webp';
    const ids = products.map(row => row.id);
    return {
      version: 1, slide_interval_ms: 7000,
      banners: [{ id: '11111111-1111-4111-8111-111111111111', title: 'Nueva colección', subtitle: 'Descubre prendas y accesorios para tu estilo', image_url: image, mobile_image_url: '', media_type: 'image', video_url: '', alt_text: 'Imagen de portada de Sirevya', button_label: 'Ver colección', link_type: 'catalog', link_product_id: null, link_category_id: null, link_section_key: null, external_url: '', sort_order: 0, active: true }],
      categories: [{ category_id: '1', display_name: 'Novedades', image_url: image, alt_text: 'Categoría Novedades', is_featured: true, sort_order: 0, active: true }],
      sections: [
        { key: 'best_sellers', title: 'Más vendidos', active: true, product_limit: 8, show_view_more: true, sort_order: 0, layout: 'rail', product_ids: ids.slice(0, 4) },
        { key: 'promotions', title: 'Promociones', active: true, product_limit: 8, show_view_more: true, sort_order: 1, layout: 'grid', product_ids: ids.slice(4, 8) },
        { key: 'favorites', title: 'Legacy row', active: false, product_limit: 8, show_view_more: false, sort_order: 99, layout: 'rail', product_ids: [] },
        { key: 'special_offers', title: 'Ofertas especiales', active: true, product_limit: 8, show_view_more: true, sort_order: 2, layout: 'rail', product_ids: ids.slice(8, 12) }
      ]
    };
  }

  function normalizeLocalDraft(raw, products = []) {
    const fallback = makeDefaultLocalDraft(products);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== 1 || !Array.isArray(raw.banners) || !Array.isArray(raw.categories) || !Array.isArray(raw.sections)) return fallback;
    const clone = JSON.parse(JSON.stringify(raw));
    clone.slide_interval_ms = SECTION_OPTIONS.includes(Number(clone.slide_interval_ms)) ? Number(clone.slide_interval_ms) : 7000;
    clone.banners = clone.banners.slice(0, 20).map((row, index) => ({ ...fallback.banners[0], ...row, id: UUID_RE.test(String(row?.id || '')) ? String(row.id) : fallback.banners[0].id, sort_order: index }));
    clone.categories = clone.categories.slice(0, 100).map((row, index) => ({ ...fallback.categories[0], ...row, sort_order: index }));
    const byKey = new Map(clone.sections.filter(row => SECTION_KEYS.includes(row?.key)).map(row => [row.key, row]));
    clone.sections = SECTION_KEYS.map(key => ({
      ...fallback.sections.find(row => row.key === key),
      ...(byKey.get(key) || {}), key,
      product_ids: Array.isArray(byKey.get(key)?.product_ids) ? byKey.get(key).product_ids.map(String) : [],
      sort_order: key === 'favorites' ? 99 : Number(byKey.get(key)?.sort_order ?? VISIBLE_SECTION_KEYS.indexOf(key)),
      active: key === 'favorites' ? false : byKey.get(key)?.active === true,
      show_view_more: key === 'favorites' ? false : byKey.get(key)?.show_view_more === true
    }));
    clone.sections.filter(row => VISIBLE_SECTION_KEYS.includes(row.key)).sort((a, b) => a.sort_order - b.sort_order).forEach((row, index) => { row.sort_order = index; });
    return clone;
  }

  function waitForSharedPreviewData(timeoutMs = 12000) {
    return new Promise(resolve => {
      const deadline = Date.now() + timeoutMs;
      const poll = async () => {
        try {
          const frame = previewFrame.contentWindow;
          const ready = frame?.__SIREVYA_PREVIEW_DATA_READY;
          if (ready && typeof ready.then === 'function') await ready;
          const products = frame?.__SIREVYA_PREVIEW_PRODUCTS;
          const defaultConfig = frame?.__SIREVYA_PREVIEW_DEFAULT_CONFIG || frame?.__SIREVYA_HOMEPAGE_PREVIEW_CONFIG;
          if (Array.isArray(products) && defaultConfig && defaultConfig.version === 1) {
            resolve({ products, defaultConfig });
            return;
          }
        } catch { /* The build may not provide the optional local storefront bundle. */ }
        if (Date.now() >= deadline) {
          resolve(null);
          return;
        }
        window.setTimeout(poll, 100);
      };
      poll();
    });
  }

  function normalizePreviewProducts(data) {
    return (Array.isArray(data) ? data : []).filter(row => row && UUID_RE.test(String(row.id || '')) && typeof row.name === 'string')
      .map(row => ({ id: String(row.id), code: String(row.code || ''), name: String(row.name), sale_price: Number(row.sale_price) || 0, image_url: String(row.image_url || '') }));
  }

  async function loadLocalProductSnapshot(sharedProducts) {
    if (Array.isArray(sharedProducts) && sharedProducts.length) {
      state.localProducts = normalizePreviewProducts(sharedProducts);
      return;
    }
    try {
      const snapshotUrl = new URL('/preview-catalog.json', window.location.href);
      if (snapshotUrl.origin !== window.location.origin) throw new Error('El snapshot no está alojado en el mismo origen preview-local.');
      const response = await window.fetch(snapshotUrl.href, { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error('El snapshot no es una lista.');
      state.localProducts = normalizePreviewProducts(data);
    } catch (error) {
      state.localProducts = [];
      setStatus(`Preview local: no se cargó el snapshot estático local (${String(error?.message || error)}). No se consultó ningún catálogo remoto.`, 'working');
    }
  }

  function readLocalDraft() {
    try {
      const value = window.localStorage.getItem(LOCAL_STORAGE_KEY);
      state.localDraftPersisted = !!value;
      return value ? JSON.parse(value) : null;
    } catch (error) {
      state.localDraftPersisted = false;
      setStatus(`El navegador no permite leer el borrador local: ${String(error?.message || error)}.`, 'error');
      return null;
    }
  }

  function saveLocalDraft() {
    if (!state.localMode || !previewBuildMarked) {
      setStatus('Guardado local bloqueado: esta página no está marcada como build preview-local.', 'error');
      return;
    }
    try {
      const draft = normalizeLocalDraft(state.data, state.localProducts);
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(draft));
      state.data = draft;
      state.localDraftPersisted = true;
      state.dirty = false;
      updateButtons();
      setStatus(`Borrador guardado solo en localStorage (${LOCAL_STORAGE_KEY}). No se llamó a Supabase.`, '');
      if (previewFrame) {
        if (previewFrame.getAttribute('src') === '/?preview=local') {
          try { previewFrame.contentWindow.location.reload(); } catch { previewFrame.src = '/?preview=local'; }
        } else previewFrame.src = '/?preview=local';
      }
    } catch (error) {
      setStatus(`No se guardó el borrador local: ${String(error?.message || error)}. No se hizo ninguna escritura remota.`, 'error');
    }
  }

  function confirmDiscard() {
    return !state.dirty || window.confirm('Hay cambios sin guardar. ¿Descartarlos y volver a cargar?');
  }

  async function bootLocalPreview() {
    state.localMode = true;
    state.serverAuthorized = false;
    state.session = null;
    authPanel.hidden = true;
    editorPanel.hidden = false;
    logoutButton.hidden = true;
    saveButton.hidden = true;
    localSaveButton.hidden = false;
    modeNote.hidden = false;
    modeNote.textContent = 'PREVIEW LOCAL SIN CREDENCIALES: edita un borrador y usa “Guardar borrador local”. Este modo no crea cliente Supabase, no autentica, no ejecuta RPC y no escribe en ningún servicio remoto.';
    previewPanel.hidden = false;
    const sharedDataPromise = waitForSharedPreviewData();
    previewFrame.src = '/?preview=local';
    const sharedData = await sharedDataPromise;
    await loadLocalProductSnapshot(sharedData?.products);
    const stored = readLocalDraft();
    state.data = normalizeLocalDraft(stored || sharedData?.defaultConfig, state.localProducts);
    state.loaded = true;
    state.dirty = !state.localDraftPersisted;
    renderEditors();
    updateButtons();
    if (!statusNode.dataset.tone || statusNode.dataset.tone !== 'error') setStatus(`Preview-local listo. ${state.localProducts.length} productos disponibles desde preview-catalog.json en el mismo origen; no se consultó Supabase.`, '');
  }

  function clearRemoteState() {
    state.generation += 1;
    state.data = null;
    state.userId = '';
    state.session = null;
    state.serverAuthorized = false;
    state.loaded = false;
    state.loading = false;
    state.saving = false;
    state.uploading = 0;
    state.dirty = false;
    editorContent.replaceChildren();
    editorPanel.hidden = true;
    updateButtons();
  }

  function activeRemoteContext() {
    return !!state.session?.user?.id && String(state.session.user.id) === state.userId && state.sessionEpoch >= 0;
  }

  async function loadRemoteConfig({ discard = false } = {}) {
    assertSandboxTarget();
    if (state.saving || state.uploading > 0 || state.loading) {
      setStatus('Espera a que termine el guardado o la carga de imagen antes de recargar.', 'error');
      return;
    }
    if (state.dirty && !discard && !confirmDiscard()) return;
    if (!activeRemoteContext()) throw new Error('La sesión Sandbox ya no está activa. Inicia sesión nuevamente.');
    const generation = ++state.generation;
    const expectedUser = state.userId;
    state.loading = true;
    state.loaded = false;
    state.serverAuthorized = false;
    updateButtons();
    setStatus('Consultando la configuración con admin_get_homepage_config en Sandbox…', 'working');
    try {
      assertSandboxTarget();
      const response = await state.client.rpc('admin_get_homepage_config');
      assertSandboxTarget();
      if (generation !== state.generation || expectedUser !== state.userId || !activeRemoteContext()) return;
      if (response?.error) throw response.error;
      const config = normalizeRemoteConfig(response?.data);
      state.data = config;
      state.loaded = true;
      state.serverAuthorized = true;
      state.dirty = false;
      renderEditors();
      setStatus('Configuración cargada por la RPC administrativa. El servidor de Sandbox autorizó la sesión.', '');
    } catch (error) {
      if (generation !== state.generation) return;
      state.data = null;
      state.loaded = false;
      state.serverAuthorized = false;
      editorContent.replaceChildren(create('div', 'empty-state', `La RPC admin_get_homepage_config no autorizó o no pudo cargar la configuración. No se consultaron tablas. Detalle: ${String(error?.message || error)}`));
      setStatus(`No se habilitó el editor: ${String(error?.message || error)}. La ACL del servidor es obligatoria.`, 'error');
    } finally {
      if (generation === state.generation) {
        state.loading = false;
        updateButtons();
      }
    }
  }

  async function saveRemoteConfig() {
    if (state.localMode || !previewBuildMarked) {
      setStatus('Guardar Sandbox no está disponible desde el modo local.', 'error');
      return;
    }
    if (state.saving || state.loading || state.uploading > 0) {
      setStatus('Espera a que finalice la carga o guardado actual.', 'error');
      return;
    }
    assertSandboxTarget();
    if (!state.serverAuthorized || !state.loaded || !activeRemoteContext()) {
      setStatus('El guardado requiere una sesión autenticada que haya superado admin_get_homepage_config.', 'error');
      return;
    }
    let payload;
    try { payload = buildRemotePayload(); }
    catch (error) { setStatus(String(error?.message || error), 'error'); return; }
    const generation = state.generation;
    const user = state.userId;
    const revision = state.revision;
    state.saving = true;
    updateButtons();
    setStatus('Enviando la portada mediante admin_save_homepage_config y verificando después la lectura…', 'working');
    try {
      assertSandboxTarget();
      const saved = await state.client.rpc('admin_save_homepage_config', { p_config: payload });
      assertSandboxTarget();
      if (generation !== state.generation || user !== state.userId || !activeRemoteContext()) return;
      if (saved?.error) throw saved.error;
      const savedData = saved?.data;
      if (savedData && typeof savedData === 'object' && savedData.success === false) throw new Error(String(savedData.message || 'El servidor no confirmó el guardado.'));
      const verified = await state.client.rpc('admin_get_homepage_config');
      assertSandboxTarget();
      if (generation !== state.generation || user !== state.userId || !activeRemoteContext()) return;
      if (verified?.error) throw verified.error;
      const persisted = normalizeRemoteConfig(verified?.data);
      const submitted = normalizeRemoteConfig(payload);
      if (JSON.stringify(persisted) !== JSON.stringify(submitted)) throw new Error('La lectura posterior no coincide con el borrador enviado. Los cambios locales se conservaron.');
      if (state.revision !== revision) {
        state.dirty = true;
        setStatus('La versión enviada quedó verificada; hay cambios nuevos que todavía no se guardan.', 'working');
        return;
      }
      state.data = persisted;
      state.dirty = false;
      renderEditors();
      setStatus('Portada guardada y verificada mediante RPC administrativas de Sandbox.', '');
    } catch (error) {
      if (generation === state.generation) setStatus(`No se confirmó el guardado: ${String(error?.message || error)}. El borrador permanece en pantalla.`, 'error');
    } finally {
      if (generation === state.generation) {
        state.saving = false;
        updateButtons();
      }
    }
  }

  async function syncSession(session) {
    if (state.localMode) return;
    if (!session?.user?.id) {
      if (state.userId || state.session) clearRemoteState();
      authPanel.hidden = false;
      setStatus('Inicia sesión con la cuenta autorizada de Supabase Sandbox.', '');
      return;
    }
    const userId = String(session.user.id);
    if (state.userId && state.userId !== userId) clearRemoteState();
    state.session = session;
    state.userId = userId;
    state.sessionEpoch += 1;
    authPanel.hidden = true;
    editorPanel.hidden = false;
    previewPanel.hidden = true;
    modeNote.hidden = false;
    modeNote.textContent = `Modo autenticado Sandbox · URL fijada a ${EXPECTED_SUPABASE_URL}. Solo RPC administrativas y Storage RLS; no hay lecturas directas de tablas.`;
    updateButtons();
    if (!state.loaded || !state.serverAuthorized || state.userId !== userId) {
      try { await loadRemoteConfig({ discard: true }); }
      catch (error) { setStatus(String(error?.message || error), 'error'); }
    }
  }

  async function makeWebp(file) {
    if (!(file instanceof Blob) || file.size <= 0 || file.size > MAX_SOURCE_BYTES) throw new Error('El archivo debe pesar entre 1 byte y 20 MB.');
    let source;
    let width;
    let height;
    let close = () => {};
    let objectUrl = '';
    if ('createImageBitmap' in window) {
      const bitmap = await window.createImageBitmap(file);
      source = bitmap;
      width = bitmap.width;
      height = bitmap.height;
      close = () => bitmap.close?.();
    } else {
      objectUrl = URL.createObjectURL(file);
      const image = new Image();
      image.src = objectUrl;
      await image.decode();
      source = image;
      width = image.naturalWidth;
      height = image.naturalHeight;
    }
    try {
      if (!width || !height || width * height > 80_000_000) throw new Error('La imagen tiene dimensiones vacías o demasiado grandes.');
      const scale = Math.min(1, 2400 / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new Error('Este navegador no puede preparar la imagen.');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('No se pudo convertir la imagen a WebP.')), 'image/webp', .86));
      if (blob.type !== 'image/webp' || blob.size <= 0 || blob.size > MAX_WEBP_BYTES) throw new Error('El WebP final debe pesar como máximo 5 MB.');
      const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
      const signature = String.fromCharCode(...bytes);
      if (!signature.startsWith('RIFF') || signature.slice(8, 12) !== 'WEBP') throw new Error('La imagen convertida no tiene una firma WebP válida.');
      return blob;
    } finally {
      close();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  }

  async function uploadImage(input) {
    if (state.localMode) {
      setStatus('Los archivos no se suben en preview-local. Usa una URL local o vuelve al modo autenticado Sandbox.', 'error');
      input.value = '';
      return;
    }
    assertSandboxTarget();
    if (!state.serverAuthorized || !state.loaded || !activeRemoteContext()) throw new Error('Primero carga la configuración con una sesión que haya sido autorizada por la RPC administrativa.');
    if (state.saving || state.loading) throw new Error('Espera a que finalice la operación de guardado o carga.');
    if (!window.crypto?.randomUUID) throw new Error('Este navegador no ofrece UUID criptográfico; no se subió ningún archivo.');
    const file = input.files?.[0];
    if (!file) return;
    const collection = input.dataset.uploadCollection;
    const index = Number(input.dataset.uploadIndex);
    const field = input.dataset.uploadField;
    const row = state.data?.[collection]?.[index];
    if (!row || !['image_url', 'mobile_image_url'].includes(field) || (collection === 'categories' && field !== 'image_url')) throw new Error('No se encontró el campo de imagen permitido.');
    const userId = state.userId;
    const sessionGeneration = state.generation;
    const initialValue = String(row[field] || '');
    state.uploading += 1;
    updateButtons();
    setStatus('Convirtiendo a WebP y subiendo a Storage Sandbox con la sesión autenticada…', 'working');
    try {
      assertSandboxTarget();
      const webp = await makeWebp(file);
      if (sessionGeneration !== state.generation || userId !== state.userId || !activeRemoteContext()) throw new Error('La sesión cambió durante la conversión; se canceló la carga.');
      assertSandboxTarget();
      const objectPath = `homepage/${userId}/${window.crypto.randomUUID()}.webp`;
      const storage = state.client.storage.from(STORAGE_BUCKET);
      const uploaded = await storage.upload(objectPath, webp, { upsert: false, contentType: 'image/webp', cacheControl: '3600' });
      assertSandboxTarget();
      if (sessionGeneration !== state.generation || userId !== state.userId || !activeRemoteContext()) throw new Error('La sesión cambió durante la carga. El objeto ya recibido no se elimina automáticamente.');
      if (uploaded?.error) throw uploaded.error;
      if (String(row[field] || '') !== initialValue) throw new Error('La URL se editó mientras se subía la imagen. El archivo quedó sin asociar; no se eliminará automáticamente.');
      const result = storage.getPublicUrl(objectPath);
      const publicUrl = httpsUrl(result?.data?.publicUrl);
      if (!publicUrl || new URL(publicUrl).origin !== EXPECTED_SUPABASE_URL || !new URL(publicUrl).pathname.includes(`/storage/v1/object/public/${STORAGE_BUCKET}/homepage/${userId}/`)) throw new Error('Storage no devolvió una URL pública del bucket Sandbox esperado.');
      row[field] = publicUrl;
      markDirty();
      renderEditors();
      setStatus('Imagen WebP subida a sirevya-sandbox-admin. Guarda la configuración con la RPC para asociar la URL.', '');
    } finally {
      state.uploading = Math.max(0, state.uploading - 1);
      input.value = '';
      updateButtons();
    }
  }

  function moveRow(collection, visibleIndex, direction) {
    if (collection === 'sections') {
      const visible = state.data.sections.filter(row => VISIBLE_SECTION_KEYS.includes(row.key)).sort((a, b) => a.sort_order - b.sort_order);
      const next = visibleIndex + direction;
      if (next < 0 || next >= visible.length) return;
      [visible[visibleIndex], visible[next]] = [visible[next], visible[visibleIndex]];
      visible.forEach((row, index) => { row.sort_order = index; });
    } else {
      const rows = state.data[collection].sort((a, b) => a.sort_order - b.sort_order);
      const next = visibleIndex + direction;
      if (next < 0 || next >= rows.length) return;
      [rows[visibleIndex], rows[next]] = [rows[next], rows[visibleIndex]];
      rows.forEach((row, index) => { row.sort_order = index; });
    }
    markDirty();
    renderEditors();
  }

  function newBanner() {
    if (!window.crypto?.randomUUID || state.data.banners.length >= 20) return setStatus('No se pudo agregar el banner o ya hay 20.', 'error');
    state.data.banners.push({ id: window.crypto.randomUUID(), title: '', subtitle: '', image_url: '', mobile_image_url: '', media_type: 'image', video_url: '', alt_text: '', button_label: '', link_type: 'none', link_product_id: null, link_category_id: null, link_section_key: null, external_url: '', sort_order: state.data.banners.length, active: false });
    markDirty();
    renderEditors();
  }

  function newCategory() {
    if (state.data.categories.length >= 100) return setStatus('El contrato admite hasta 100 categorías de portada.', 'error');
    state.data.categories.push({ category_id: '', display_name: '', image_url: '', alt_text: '', is_featured: false, sort_order: state.data.categories.length, active: false });
    markDirty();
    renderEditors();
  }

  function parseProductIds(value) {
    return Array.isArray(value) ? value.map(String) : String(value || '').split(/[\s,;]+/).map(item => item.trim()).filter(Boolean);
  }

  function handleEditorInput(event) {
    const input = event.target.closest('[data-field]');
    if (!input) return;
    const collection = input.dataset.collection;
    const index = Number(input.dataset.index);
    let value;
    if (input.type === 'checkbox') value = input.checked;
    else if (input.multiple) value = [...input.selectedOptions].map(option => option.value);
    else if (input.tagName === 'SELECT') value = input.value;
    else if (input.type === 'number') value = input.value === '' ? '' : Number(input.value);
    else value = input.value;
    if (collection === 'root' && input.dataset.field === 'slide_interval_ms') state.data.slide_interval_ms = Number(value);
    else {
      const row = state.data?.[collection]?.[index];
      if (!row) return;
      if (collection === 'sections' && input.dataset.field === 'product_ids') row.product_ids = parseProductIds(value);
      else row[input.dataset.field] = value;
      if (collection === 'banners' && input.dataset.field === 'media_type' && value === 'image') row.video_url = '';
      if (collection === 'banners' && input.dataset.field === 'link_type') {
        if (value !== 'product') row.link_product_id = null;
        if (value !== 'category') row.link_category_id = null;
        if (value !== 'section') row.link_section_key = null;
        if (value !== 'url') row.external_url = '';
      }
    }
    markDirty();
    if (input.tagName === 'SELECT' || input.type === 'checkbox') renderEditors();
  }

  function handleEditorClick(event) {
    const button = event.target.closest('button[data-action]');
    if (!button || button.disabled) return;
    const action = button.dataset.action;
    const collection = button.dataset.collection;
    const index = Number(button.dataset.index);
    if (action === 'add-banner') return newBanner();
    if (action === 'add-category') return newCategory();
    if (action === 'move-up') return moveRow(collection, index, -1);
    if (action === 'move-down') return moveRow(collection, index, 1);
    if (action === 'remove-row') {
      if (!['banners', 'categories'].includes(collection) || !state.data[collection]?.[index]) return;
      state.data[collection].splice(index, 1);
      state.data[collection].forEach((row, order) => { row.sort_order = order; });
      markDirty();
      renderEditors();
    }
  }

  async function handleUploadChange(event) {
    const input = event.target.closest('input[type="file"][data-upload-collection]');
    if (!input) return;
    try { await uploadImage(input); }
    catch (error) {
      input.value = '';
      setStatus(`No se subió la imagen: ${String(error?.message || error)}. Las políticas Storage/RLS deben autorizar la inserción.`, 'error');
    }
  }

  function bindEvents() {
    $('login-form').addEventListener('submit', async event => {
      event.preventDefault();
      if (state.localMode) return setStatus('El modo preview-local no admite inicio de sesión.', 'error');
      try {
        assertSandboxTarget();
        if (!state.client) throw new Error('Cliente Sandbox no inicializado.');
        const email = $('login-email').value.trim();
        const password = $('login-password').value;
        setStatus('Autenticando exclusivamente contra Supabase Sandbox…', 'working');
        const { data, error } = await state.client.auth.signInWithPassword({ email, password });
        assertSandboxTarget();
        if (error) throw error;
        await syncSession(data.session);
        $('login-password').value = '';
      } catch (error) {
        setStatus(`No se inició sesión en Sandbox: ${String(error?.message || error)}`, 'error');
      }
    });
    editorContent.addEventListener('input', handleEditorInput);
    editorContent.addEventListener('change', event => {
      if (event.target.matches('input[type="file"][data-upload-collection]')) void handleUploadChange(event);
      else handleEditorInput(event);
    });
    editorContent.addEventListener('click', handleEditorClick);
    saveButton.addEventListener('click', () => void saveRemoteConfig().catch(error => setStatus(String(error?.message || error), 'error')));
    localSaveButton.addEventListener('click', saveLocalDraft);
    reloadButton.addEventListener('click', async () => {
      if (!confirmDiscard()) return;
      if (state.localMode) {
        state.data = normalizeLocalDraft(readLocalDraft(), state.localProducts);
        state.dirty = !state.localDraftPersisted;
        renderEditors();
        try { previewFrame.contentWindow.location.reload(); } catch { previewFrame.src = '/?preview=local'; }
        setStatus('Se recargó el borrador guardado en localStorage. Sin llamadas remotas.', '');
      } else {
        try { await loadRemoteConfig({ discard: true }); }
        catch (error) { setStatus(String(error?.message || error), 'error'); }
      }
    });
    logoutButton.addEventListener('click', async () => {
      if (state.localMode) return;
      try {
        assertSandboxTarget();
        await state.client.auth.signOut({ scope: 'local' });
      } catch (error) {
        setStatus(`No se pudo cerrar la sesión Sandbox: ${String(error?.message || error)}`, 'error');
      }
    });
  }

  async function bootRemote() {
    if (!isSandboxTarget()) {
      authPanel.hidden = true;
      editorPanel.hidden = true;
      setStatus(`Conexión bloqueada. Solo se admite ${EXPECTED_SUPABASE_URL}; no se consultó ni modificó ningún proyecto.`, 'error');
      return;
    }
    if (!window.supabase?.createClient) {
      setStatus('No se cargó Supabase JS; no se inició ninguna operación remota.', 'error');
      return;
    }
    try {
      assertSandboxTarget();
      state.client = window.supabase.createClient(pageUrl, publicAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'sirevya-sandbox-homepage-editor-auth' }
      });
      assertSandboxTarget();
      state.client.auth.onAuthStateChange((_event, session) => {
        window.setTimeout(() => { void syncSession(session).catch(error => setStatus(String(error?.message || error), 'error')); }, 0);
      });
      const { data, error } = await state.client.auth.getSession();
      assertSandboxTarget();
      if (error) throw error;
      await syncSession(data?.session || null);
    } catch (error) {
      authPanel.hidden = false;
      setStatus(`No se pudo preparar la sesión Sandbox. No se hizo fallback a otro proyecto: ${String(error?.message || error)}`, 'error');
    }
  }

  bindEvents();
  if (requestedLocalPreview && !previewBuildMarked) {
    authPanel.hidden = true;
    editorPanel.hidden = true;
    setStatus('Vista local bloqueada: el build debe declarar sirevya-build-target=preview-local y entorno Sandbox. No se creó cliente ni sesión.', 'error');
    return;
  }
  if (localPreview) {
    void bootLocalPreview();
  } else {
    void bootRemote();
  }
})();
