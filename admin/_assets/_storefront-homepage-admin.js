(() => {
  'use strict';

  const PROJECT_REF = 'hnlbbtnfmbnbkcgegufa';
  const EXPECTED_SUPABASE_URL = `https://${PROJECT_REF}.supabase.co`;
  const STORAGE_BUCKET = 'product-images';
  const VIDEO_STORAGE_BUCKET = 'homepage-media';
  const LOCAL_STORAGE_KEY = 'sirevya-homepage-preview-v1';
  const REMOTE_DRAFT_STORAGE_PREFIX = `sirevya-homepage-production-draft-v1:${PROJECT_REF}:`;
  const SECTION_KEYS = ['best_sellers', 'promotions', 'discounts', 'special_offers'];
  const VISIBLE_SECTION_KEYS = ['best_sellers', 'promotions', 'discounts', 'special_offers'];
  const CATEGORY_OPTIONS_RPC = 'admin_get_homepage_category_options';
  const SECTION_LABELS = Object.freeze({
    best_sellers: 'Nuestra selección',
    promotions: 'Promociones',
    discounts: 'Descuentos',
    special_offers: 'Ofertas especiales'
  });
  const SECTION_DEFAULTS = Object.freeze({
    best_sellers: 'Nuestra selección',
    promotions: 'Promociones',
    discounts: 'Descuentos',
    special_offers: 'Ofertas especiales'
  });
  const LABEL_DEFAULTS = Object.freeze({
    collections_title: 'Nuestras Colecciones',
    view_more_label: 'Ver más',
    product_image_placeholder: 'Imagen pendiente'
  });
  // Botones de llamada a la acción de la portada (banner principal y promoción).
  // Comparten una sola configuración; «Ver más» no se ve afectado.
  const CTA_STYLE_DEFAULTS = Object.freeze({ fill: '#7b1730', border: '#5b1024' });
  const CTA_STYLE_FIELDS = Object.freeze({ fill: 'de relleno', border: 'del borde' });
  const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
  const SECTION_OPTIONS = [5000, 7000, 10000];
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const CATEGORY_ID_RE = /^(0|[1-9][0-9]{0,18})$/;
  const MAX_CATEGORY_ID = 9223372036854775807n;
  // Invisible marker: DB requires a non-empty string; the storefront renders it as no overlay.
  const HIDDEN_CATEGORY_LABEL_SENTINEL = '\u200B';
  const MAX_WEBP_BYTES = 5 * 1024 * 1024;
  const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
  const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
  const PREVIEW_UPDATE_DELAY_MS = 420;
  const OBJECT_POSITION_RE = /^([0-9]{1,2}|100)% ([0-9]{1,2}|100)%$/;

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
  const editorModeMarker = $('editor-mode-marker');

  const meta = (name) => document.querySelector(`meta[name="${name}"]`)?.content || '';
  const pageUrl = meta('sirevya-supabase-url');
  const publicAnonKey = meta('sirevya-supabase-anon-key');
  const query = new URLSearchParams(window.location.search);
  const requestedLocalPreview = false;
  const previewBuildMarked = meta('sirevya-build-target') === 'production-admin'
    && meta('sirevya-preview-build') === 'true'
    && meta('sirevya-environment') === 'production';
  const localPreview = false;

  const state = {
    client: null,
    session: null,
    userId: '',
    sessionEpoch: 0,
    generation: 0,
    data: null,
    localProducts: [],
    catalogCategories: [],
    adminCategoryOptions: [],
    productCatalogSource: '',
    categoryCatalogSource: '',
    catalogLoadWarning: '',
    localMode: localPreview,
    serverAuthorized: false,
    loaded: false,
    loading: false,
    saving: false,
    uploading: 0,
    dirty: false,
    localDraftPersisted: false,
    remoteDraftRecord: null,
    remoteDraftBackupCurrent: false,
    remoteDraftBackupPersistent: false,
    remoteDraftBackupStorage: '',
    remoteDraftPendingRestore: false,
    remoteDraftBackupError: '',
    revision: 0
  };
  const remoteDraftMemory = new Map();
  let previewSendTimer = 0;
  let lastConnectedPreviewSignature = '';

  function setStatus(message, tone = '') {
    statusNode.textContent = String(message || '');
    if (tone) statusNode.dataset.tone = tone;
    else delete statusNode.dataset.tone;
  }

  function updateEditorModeMarker() {
    if (!editorModeMarker) return;
    editorModeMarker.dataset.mode = state.localMode ? 'local' : 'connected';
    editorModeMarker.textContent = state.localMode ? 'PREVIEW LOCAL' : 'MODO CONECTADO';
  }

  function isProductionTarget() {
    if (!previewBuildMarked || pageUrl !== EXPECTED_SUPABASE_URL || !publicAnonKey || meta('sirevya-environment') !== 'production') return false;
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

  function assertProductionTarget() {
    if (!isProductionTarget()) {
      throw new Error(`Operación bloqueada: el editor solo admite la URL exacta ${EXPECTED_SUPABASE_URL}. No se leyó ni modificó ningún otro proyecto.`);
    }
    if (state.client) {
      let clientOrigin = '';
      try { clientOrigin = new URL(state.client.supabaseUrl).origin; } catch { /* Reject below. */ }
      if (clientOrigin !== EXPECTED_SUPABASE_URL) throw new Error('La instancia Supabase ya creada no apunta exactamente a Producción; operación cancelada.');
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

  function normalizePresentation(raw, banners) {
    const defaults = Object.fromEntries(banners.map(b => [b.id, { desktop: { aspect_ratio: 'wide', object_fit: 'cover', object_position: '50% 50%' }, mobile: { aspect_ratio: 'portrait', object_fit: 'cover', object_position: '50% 50%' } }]));
    if (raw == null) return defaults;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Presentación inválida.');
    const allowedRatios = ['wide','landscape','square','portrait','tall'];
    for (const [id, item] of Object.entries(raw)) {
      if (!banners.some(b => b.id === id) || !item || typeof item !== 'object') throw new Error('Presentación referencia un banner inexistente.');
      for (const device of ['desktop','mobile']) {
        const cfg = item[device];
        if (!cfg || !allowedRatios.includes(cfg.aspect_ratio) || !['cover','contain'].includes(cfg.object_fit) || !OBJECT_POSITION_RE.test(cfg.object_position)) throw new Error(`Presentación ${device} inválida para ${id}.`);
        defaults[id][device] = { aspect_ratio: cfg.aspect_ratio, object_fit: cfg.object_fit, object_position: cfg.object_position };
      }
    }
    return defaults;
  }

  // Acepta configuraciones antiguas (sin cta_style) y rellena los valores vino
  // predeterminados. En modo estricto (guardado) un HEX inválido se rechaza.
  function normalizeCtaStyle(raw, { strict = false } = {}) {
    if (raw == null) return { ...CTA_STYLE_DEFAULTS };
    if (typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(key => !Object.hasOwn(CTA_STYLE_FIELDS, key))) {
      if (strict) throw new Error('El estilo de botones de portada debe contener solo fill y border en formato #RRGGBB.');
      return { ...CTA_STYLE_DEFAULTS };
    }
    if (strict && !Object.keys(CTA_STYLE_FIELDS).every(key => Object.hasOwn(raw, key))) {
      throw new Error('El estilo de botones de portada debe incluir fill y border en formato HEX #RRGGBB.');
    }
    const out = { ...CTA_STYLE_DEFAULTS };
    for (const key of Object.keys(CTA_STYLE_FIELDS)) {
      if (!Object.hasOwn(raw, key)) continue;
      const value = raw[key];
      if (typeof value !== 'string' || !HEX_COLOR_RE.test(value)) {
        if (strict) throw new Error(`El color ${CTA_STYLE_FIELDS[key]} de los botones de portada debe tener el formato HEX #RRGGBB (por ejemplo #7b1730).`);
        continue;
      }
      out[key] = value.toLowerCase();
    }
    return out;
  }

  function normalizeRemoteConfig(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Configuración: se esperaba un objeto.');
    const rootKeys = Object.keys(raw);
    if (rootKeys.some(key => !['version','slide_interval_ms','banners','categories','sections','presentation','labels','ticker','cta_style'].includes(key)) || ['version','slide_interval_ms','banners','categories','sections'].some(key => !Object.hasOwn(raw,key))) throw new Error('Configuración: forma distinta al contrato instalado.');
    if (raw.version !== 1 || !SECTION_OPTIONS.includes(Number(raw.slide_interval_ms))) throw new Error('La configuración no coincide con la versión o intervalo admitidos.');
    if (!Array.isArray(raw.banners) || raw.banners.length > 20 || !Array.isArray(raw.categories) || raw.categories.length > 1000 || !Array.isArray(raw.sections) || raw.sections.length !== 4) {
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
      if (hasMediaFields && (typeof mediaType !== 'string' || !['image', 'video'].includes(mediaType) || typeof videoUrl !== 'string' || (mediaType === 'video' && !safeVideoUrl(videoUrl)) || (mediaType === 'image' && videoUrl !== ''))) throw new Error(`El medio del banner ${index + 1} no cumple el contrato de video Producción.`);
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
      Object.assign(normalized, { media_type: mediaType, video_url: videoUrl });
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

    const sectionKeys = ['key', 'title', 'active', 'product_limit', 'show_view_more', 'sort_order', 'layout', 'product_ids', 'compare_prices', 'empty_message'];
    const sectionKeysWithCompare = sectionKeys.slice(0, -1);
    const legacySectionKeys = sectionKeys.slice(0, -2);
    const byKey = new Map();
    for (const [index, row] of raw.sections.entries()) {
      exactKeys(row, Object.hasOwn(row || {}, 'empty_message') ? sectionKeys : Object.hasOwn(row || {}, 'compare_prices') ? sectionKeysWithCompare : legacySectionKeys, `Bloque ${index + 1}`);
      const key = row.key === 'favorites' ? 'discounts' : row.key;
      if (!SECTION_KEYS.includes(key) || byKey.has(key)) throw new Error('Supabase devolvió bloques desconocidos o repetidos.');
      if (typeof row.title !== 'string' || typeof row.active !== 'boolean' || typeof row.show_view_more !== 'boolean' || !['rail', 'grid'].includes(row.layout) || !Array.isArray(row.product_ids) || row.product_ids.some(id => typeof id !== 'string' || !UUID_RE.test(id))) throw new Error(`El bloque ${key} no cumple el contrato.`);
      const ids = row.product_ids.map(String);
      if (new Set(ids).size !== ids.length) throw new Error(`El bloque ${key} contiene productos repetidos.`);
      if (Object.hasOwn(row || {}, 'empty_message') && (typeof row.empty_message !== 'string' || row.empty_message.length > 160)) throw new Error(`El mensaje vacío de ${key} no cumple el contrato.`);
      const rawComparePrices = row.compare_prices ?? {};
      if (!rawComparePrices || typeof rawComparePrices !== 'object' || Array.isArray(rawComparePrices)) throw new Error(`Los precios anteriores de ${key} no cumplen el contrato.`);
      const comparePrices = {};
      for (const [productId, amount] of Object.entries(rawComparePrices)) {
        const parsed = Number(amount);
        if (!UUID_RE.test(productId) || !ids.includes(productId) || !Number.isSafeInteger(parsed) || parsed <= 0 || !['promotions','discounts'].includes(key)) throw new Error(`El precio anterior de ${key} no corresponde a un producto seleccionado.`);
        comparePrices[productId] = parsed;
      }
      byKey.set(key, {
        key, title: row.key === 'favorites' ? 'Descuentos' : row.title,
        active: row.key === 'favorites' ? true : row.active,
        empty_message: typeof row.empty_message === 'string' ? row.empty_message : (key === 'discounts' ? 'Pronto encontrarás aquí descuentos especiales.' : ''),
        product_limit: integer(row.product_limit, 1, 12, `Límite de ${key}`),
        show_view_more: row.key === 'favorites' ? true : row.show_view_more,
        sort_order: row.key === 'favorites' ? 1 : integer(row.sort_order, 0, 3, `Orden de ${key}`),
        layout: row.layout, product_ids: ids, compare_prices: comparePrices,
        empty_message: typeof row.empty_message === 'string' ? row.empty_message : (key === 'discounts' ? 'Pronto encontrarás aquí descuentos especiales.' : '')
      });
    }
    if (SECTION_KEYS.some(key => !byKey.has(key))) throw new Error('La configuración debe contener los cuatro bloques comerciales.');
    const sections = SECTION_KEYS.map(key => byKey.get(key)).sort((a, b) => a.sort_order - b.sort_order || SECTION_KEYS.indexOf(a.key) - SECTION_KEYS.indexOf(b.key));
    sections.forEach((row, index) => { row.sort_order = index; });
    const presentation = normalizePresentation(raw.presentation, banners);
    const rawTicker = raw.ticker == null ? { enabled: true, messages: ['✦ Envío gratis a todo Cali', '✦ Envío gratis a otras ciudades desde $130.000', '✦ Pago contra entrega en Cali', '✦ Compra segura', '♛ La mejor calidad, tu estilo, nuestra pasión', '♛ Productos en tendencia'] } : raw.ticker;
    if (!rawTicker || typeof rawTicker !== 'object' || Array.isArray(rawTicker) || typeof rawTicker.enabled !== 'boolean' || !Array.isArray(rawTicker.messages) || rawTicker.messages.length > 10 || (rawTicker.enabled && rawTicker.messages.length < 1) || rawTicker.messages.some(message => typeof message !== 'string' || !message.trim() || message.length > 120)) throw new Error('La franja animada debe tener entre 1 y 10 mensajes válidos de máximo 120 caracteres.');
    const ticker = { enabled: rawTicker.enabled, messages: rawTicker.messages.map(message => message.trim()) };
    const rawLabels = raw.labels == null ? {} : raw.labels;
    if (!rawLabels || typeof rawLabels !== 'object' || Array.isArray(rawLabels)) throw new Error('Los textos generales de la portada no cumplen el contrato.');
    const labels = { ...LABEL_DEFAULTS, ...rawLabels };
    for (const [key, max] of [['collections_title', 80], ['view_more_label', 40], ['product_image_placeholder', 40]]) {
      if (typeof labels[key] !== 'string' || !labels[key].trim() || labels[key].length > max) throw new Error(`El texto ${key} debe tener entre 1 y ${max} caracteres.`);
    }
    if (Object.keys(labels).some(key => !Object.hasOwn(LABEL_DEFAULTS, key))) throw new Error('La portada contiene textos no admitidos.');
    const ctaStyle = normalizeCtaStyle(raw.cta_style, { strict: true });
    return { version: 1, slide_interval_ms: Number(raw.slide_interval_ms), banners, categories, sections, presentation, labels, ticker, cta_style: ctaStyle };
  }

  function buildRemotePayload() {
    if (!state.data) throw new Error('No hay configuración cargada desde la RPC administrativa.');
    const slideInterval = integer(state.data.slide_interval_ms, 5000, 10000, 'Duración de diapositiva');
    if (!SECTION_OPTIONS.includes(slideInterval)) throw new Error('El intervalo debe ser 5, 7 o 10 segundos.');
    if (state.data.banners.length > 20 || state.data.categories.length > 1000) throw new Error('El editor admite hasta 1000 categorías destacadas.');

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
      const mediaType = row.media_type === 'video' ? 'video' : row.media_type === 'image' ? 'image' : '';
      const videoUrl = mediaType === 'video' ? safeVideoUrl(row.video_url) : '';
      if (!mediaType || (mediaType === 'video' && !videoUrl) || (mediaType === 'image' && String(row.video_url || '').trim())) throw new Error(`${label}: selecciona imagen o video; el video debe ser HTTPS directo .mp4/.webm.`);
      payloadRow.media_type = mediaType;
      payloadRow.video_url = videoUrl;
      return payloadRow;
    });

    const categories = state.data.categories.map((row, index) => {
      const id = String(row.category_id || '').trim();
      const displayName = String(row.display_name || '').trim();
      const imageUrl = httpsUrl(row.image_url);
      const alt = String(row.alt_text || '').trim();
      const showName = displayName.length > 0 && displayName !== HIDDEN_CATEGORY_LABEL_SENTINEL;
      if (!CATEGORY_ID_RE.test(id) || BigInt(id) > MAX_CATEGORY_ID || displayName.length > 80 || !imageUrl || alt.length < 1 || alt.length > 200) throw new Error(`Categoría ${index + 1}: verifica ID, nombre opcional, imagen HTTPS y texto alternativo.`);
      return { category_id: id, display_name: showName ? displayName : HIDDEN_CATEGORY_LABEL_SENTINEL, image_url: imageUrl, alt_text: alt, is_featured: row.is_featured === true, sort_order: index, active: row.active === true };
    });
    if (new Set(categories.map(row => row.category_id)).size !== categories.length) throw new Error('No repitas el ID de una categoría.');

    const byKey = new Map(state.data.sections.map(row => [row.key, row]));
    if (SECTION_KEYS.some(key => !byKey.has(key))) throw new Error('El contrato requiere los cuatro bloques comerciales de portada.');
    const sections = SECTION_KEYS.map((key) => {
      const row = byKey.get(key);
      const title = String(row.title || '').trim();
      const emptyMessage = String(row.empty_message || '').trim();
      const products = Array.isArray(row.product_ids) ? row.product_ids.map(value => String(value).trim()).filter(Boolean) : [];
      if (title.length < 1 || title.length > 80) throw new Error(`${SECTION_LABELS[key] || 'Bloque comercial'}: el título debe tener entre 1 y 80 caracteres.`);
      if (emptyMessage.length > 160) throw new Error(`${SECTION_LABELS[key] || 'Bloque comercial'}: el texto para un bloque vacío no puede superar 160 caracteres.`);
      if (products.some(id => !UUID_RE.test(id)) || new Set(products).size !== products.length) throw new Error(`${SECTION_LABELS[key] || 'Bloque comercial'}: usa UUID de producto válidos y sin duplicados.`);
      const comparePrices = {};
      if (['promotions', 'discounts'].includes(key)) {
        for (const [productId, rawAmount] of Object.entries(row.compare_prices || {})) {
          if (!products.includes(productId) || rawAmount === '' || rawAmount == null) continue;
          const originalPrice = integer(rawAmount, 1, 9999999999, `Precio anterior de ${productId}`);
          const product = state.localProducts.find(item => item.id === productId);
          if (product) {
            const currentPrice = Number(product.sale_price);
            if (!Number.isFinite(currentPrice) || currentPrice <= 0 || originalPrice <= currentPrice) {
              throw new Error(`${product.name}: el precio anterior debe ser mayor al precio vigente ${moneyForEditor(currentPrice)}.`);
            }
          } else if (state.localProducts.length) {
            throw new Error('Recarga el catálogo antes de configurar los precios anteriores de Descuentos.');
          }
          comparePrices[productId] = originalPrice;
        }
      }
      return {
        key, title, active: row.active === true,
        product_limit: integer(row.product_limit, 1, 12, `Límite de ${SECTION_LABELS[key] || key}`),
        show_view_more: row.show_view_more === true,
        sort_order: integer(row.sort_order, 0, 3, `Orden de ${SECTION_LABELS[key] || key}`),
        layout: row.layout === 'grid' ? 'grid' : 'rail', product_ids: products,
        compare_prices: comparePrices,
        empty_message: emptyMessage
      };
    });
    const presentation = normalizePresentation(state.data.presentation, banners);
    const labels = { ...LABEL_DEFAULTS, ...(state.data.labels || {}) };
    for (const [key, max] of [['collections_title', 80], ['view_more_label', 40], ['product_image_placeholder', 40]]) {
      if (typeof labels[key] !== 'string' || !labels[key].trim() || labels[key].length > max) throw new Error(`El texto ${key} debe tener entre 1 y ${max} caracteres.`);
    }
    const rawTicker = state.data.ticker || {};
    const tickerMessages = Array.isArray(rawTicker.messages) ? rawTicker.messages.map(message => String(message || '').trim()) : [];
    if (tickerMessages.length > 10 || (rawTicker.enabled === true && tickerMessages.length < 1) || tickerMessages.some(message => !message || message.length > 120)) throw new Error('La franja animada admite hasta 10 mensajes, cada uno de 1 a 120 caracteres.');
    const ticker = { enabled: rawTicker.enabled === true, messages: tickerMessages };
    const payload = { version: 1, slide_interval_ms: slideInterval, banners, categories, sections, presentation, labels, ticker, cta_style: normalizeCtaStyle(state.data.cta_style, { strict: true }) };
    return payload;
  }

  function markDirty() {
    state.dirty = true;
    if (!state.localMode) {
      if (typeof scheduleConnectedPreview === 'function') scheduleConnectedPreview();
      else sendConnectedPreview();
    }
    state.revision += 1;
    if (!state.localMode && !state.remoteDraftPendingRestore) {
      const persisted = persistRemoteDraft(false);
      if (!persisted) setStatus(`${state.remoteDraftBackupError || 'No se pudo respaldar el borrador en este navegador.'} No cierres esta página; descarga el borrador actual antes de salir. Producción no se ha modificado.`, 'error');
      else if (state.remoteDraftBackupStorage === 'sessionStorage') setStatus(`${state.remoteDraftBackupError} Producción no se ha modificado.`, 'working');
    }
    updateButtons();
    if (state.localMode) updateLocalDirtyLabel();
  }

  function remoteDraftStorageKey(userId = state.userId) {
    const id = String(userId || '');
    return UUID_RE.test(id) ? `${REMOTE_DRAFT_STORAGE_PREFIX}${id}` : '';
  }

  function validRemoteDraftRecord(record, userId) {
    return !!record && record.schema_version === 1 && record.project_ref === PROJECT_REF
      && record.user_id === userId && typeof record.saved_at === 'string'
      && !!record.config && typeof record.config === 'object' && !Array.isArray(record.config);
  }

  function readRemoteDraftRecord(userId = state.userId) {
    const id = String(userId || '');
    const key = remoteDraftStorageKey(id);
    if (!key) return null;
    const candidates = [];
    const errors = [];
    const memoryRecord = remoteDraftMemory.get(id);
    if (validRemoteDraftRecord(memoryRecord, id)) candidates.push({ record: memoryRecord, storage: 'memory', persistent: false });
    for (const storageName of ['localStorage', 'sessionStorage']) {
      try {
        const storage = window[storageName];
        if (!storage || typeof storage.getItem !== 'function') continue;
        const raw = storage.getItem(key);
        if (!raw) continue;
        const record = JSON.parse(raw);
        if (validRemoteDraftRecord(record, id)) candidates.push({ record, storage: storageName, persistent: true });
      } catch (error) {
        errors.push(`${storageName}: ${String(error?.message || error)}`);
      }
    }
    candidates.sort((a, b) => {
      const byTime = (Date.parse(b.record.saved_at) || 0) - (Date.parse(a.record.saved_at) || 0);
      if (byTime) return byTime;
      if (a.persistent !== b.persistent) return a.persistent ? -1 : 1;
      if (a.storage === 'localStorage') return -1;
      if (b.storage === 'localStorage') return 1;
      return 0;
    });
    const latest = candidates[0] || null;
    state.remoteDraftRecord = latest?.record || null;
    state.remoteDraftBackupCurrent = latest?.persistent === true;
    state.remoteDraftBackupPersistent = latest?.persistent === true;
    state.remoteDraftBackupStorage = latest?.storage || '';
    if (latest?.storage === 'sessionStorage') {
      state.remoteDraftBackupError = 'localStorage no está disponible; el respaldo está en sessionStorage y se conserva mientras esta pestaña siga abierta. Descárgalo antes de cerrarla.';
    } else if (latest?.storage === 'memory') {
      state.remoteDraftBackupError = 'El respaldo más reciente solo está en memoria de esta pestaña; descarga el borrador antes de salir.';
    } else {
      state.remoteDraftBackupError = errors.length && !latest ? `No se pudo leer el respaldo del borrador: ${errors.join('; ')}.` : '';
    }
    return latest?.record || null;
  }

  function persistRemoteDraft(serverSaved = false) {
    const key = remoteDraftStorageKey();
    if (state.localMode || !state.loaded || !state.data || !key) return false;
    let record;
    try {
      const previousSavedAt = Math.max(
        Date.parse(state.remoteDraftRecord?.saved_at || '') || 0,
        Date.parse(remoteDraftMemory.get(String(state.userId || ''))?.saved_at || '') || 0
      );
      record = {
        schema_version: 1,
        project_ref: PROJECT_REF,
        user_id: state.userId,
        saved_at: new Date(Math.max(Date.now(), previousSavedAt + 1)).toISOString(),
        server_saved: serverSaved === true,
        config: JSON.parse(JSON.stringify(state.data))
      };
    } catch (error) {
      state.remoteDraftBackupCurrent = false;
      state.remoteDraftBackupPersistent = false;
      state.remoteDraftBackupStorage = '';
      state.remoteDraftBackupError = `No se pudo preparar el respaldo local del borrador: ${String(error?.message || error)}.`;
      return false;
    }
    remoteDraftMemory.set(state.userId, record);
    state.remoteDraftRecord = record;
    try {
      window.localStorage.setItem(key, JSON.stringify(record));
      state.remoteDraftBackupCurrent = true;
      state.remoteDraftBackupPersistent = true;
      state.remoteDraftBackupStorage = 'localStorage';
      state.remoteDraftBackupError = '';
      return true;
    } catch (localError) {
      try {
        window.sessionStorage.setItem(key, JSON.stringify(record));
        state.remoteDraftBackupCurrent = true;
        state.remoteDraftBackupPersistent = true;
        state.remoteDraftBackupStorage = 'sessionStorage';
        state.remoteDraftBackupError = `No se pudo escribir localStorage (${String(localError?.message || localError)}); el borrador está respaldado en sessionStorage y se conserva mientras esta pestaña siga abierta. Descárgalo antes de cerrarla.`;
        return true;
      } catch (sessionError) {
        state.remoteDraftBackupCurrent = false;
        state.remoteDraftBackupPersistent = false;
        state.remoteDraftBackupStorage = 'memory';
        state.remoteDraftBackupError = `No se pudo escribir localStorage (${String(localError?.message || localError)}) ni sessionStorage (${String(sessionError?.message || sessionError)}); el borrador solo está en memoria.`;
        return false;
      }
    }
  }

  function blockLogoutWithoutDraftBackup() {
    if (!state.dirty || state.remoteDraftBackupPersistent) return false;
    setStatus(`${state.remoteDraftBackupError || 'El cambio más reciente no tiene un respaldo persistente.'} Cierre de sesión bloqueado; descarga el borrador antes de salir. Producción no se ha modificado.`, 'error');
    return true;
  }

  function remoteDraftNeedsRestore(record = state.remoteDraftRecord) {
    if (!record || record.server_saved === true || !state.data) return false;
    try {
      return JSON.stringify(normalizeRemoteConfig(record.config)) !== JSON.stringify(state.data);
    } catch {
      return true;
    }
  }

  function downloadRemoteDraft(record = null) {
    const target = record || {
      schema_version: 1,
      project_ref: PROJECT_REF,
      user_id: state.userId,
      saved_at: new Date().toISOString(),
      server_saved: false,
      config: state.data
    };
    if (!target?.config || !state.userId) return setStatus('No hay un borrador autenticado para descargar.', 'error');
    const blob = new Blob([JSON.stringify(target, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'sirevya-portada-borrador.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    setStatus('Se descargó una copia JSON del borrador. No se modificó Producción.', '');
  }

  function normalizeImportedRemoteDraftRecord(record) {
    if (!record || typeof record !== 'object' || Array.isArray(record) || record.schema_version !== 1
        || record.project_ref !== PROJECT_REF || record.user_id !== state.userId
        || typeof record.saved_at !== 'string' || !record.config || typeof record.config !== 'object' || Array.isArray(record.config)) {
      throw new Error('El archivo debe ser un respaldo JSON válido del proyecto y usuario autenticados.');
    }
    return normalizeRemoteConfig(record.config);
  }

  async function importRemoteDraftFile(file) {
    if (state.localMode || !state.loaded || !state.serverAuthorized || !activeRemoteContext()) {
      setStatus('La importación requiere una sesión administrativa autorizada en Producción.', 'error');
      return false;
    }
    if (state.saving || state.loading || state.uploading > 0) {
      setStatus('Espera a que termine el guardado o la carga de medios antes de importar un respaldo.', 'error');
      return false;
    }
    if (!file || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 2 * 1024 * 1024) {
      setStatus('Selecciona un archivo JSON de respaldo de hasta 2 MiB.', 'error');
      return false;
    }
    const generation = state.generation;
    const user = state.userId;
    const epoch = state.sessionEpoch;
    try {
      const raw = await file.text();
      if (typeof raw !== 'string' || raw.length > 2 * 1024 * 1024) throw new Error('El archivo supera el tamaño permitido o no se pudo leer.');
      const imported = normalizeImportedRemoteDraftRecord(JSON.parse(raw));
      if (generation !== state.generation || user !== state.userId || epoch !== state.sessionEpoch || !activeRemoteContext()) {
        throw new Error('La sesión cambió durante la lectura; el respaldo no se aplicó.');
      }
      if (!window.confirm('¿Reaplicar este respaldo JSON en el editor? Reemplazará el borrador visible y el respaldo local de este usuario. No se guardará en Producción hasta que pulses “Guardar Producción”.')) {
        setStatus('Importación cancelada; el borrador visible y el respaldo local no cambiaron.', '');
        return false;
      }
      state.data = imported;
      state.remoteDraftPendingRestore = false;
      markDirty();
      renderEditors();
      if (!state.remoteDraftBackupCurrent) {
        setStatus(`${state.remoteDraftBackupError || 'No se pudo guardar el respaldo importado en este navegador.'} El JSON quedó en pantalla; Producción no se modificó. Descárgalo antes de cerrar.`, 'error');
        return false;
      }
      setStatus('Respaldo JSON reaplicado en pantalla y guardado localmente para este proyecto y usuario. Producción no se modificó; pulsa “Guardar Producción” solo después de revisar el contenido.', 'working');
      return true;
    } catch (error) {
      setStatus(`No se pudo reaplicar el JSON: ${String(error?.message || error)}. Producción no se modificó.`, 'error');
      return false;
    }
  }

  function restoreRemoteDraft() {
    const record = state.remoteDraftRecord || readRemoteDraftRecord();
    if (!record) return setStatus('No se encontró un respaldo local de esta sesión administrativa.', 'error');
    if (state.dirty && !window.confirm('¿Reemplazar el borrador actual en pantalla con el respaldo local? No se enviará nada a Producción hasta pulsar Guardar.')) return;
    try {
      state.data = normalizeRemoteConfig(record.config);
      state.remoteDraftPendingRestore = false;
      state.dirty = true;
      markDirty();
      renderEditors();
      setStatus('Respaldo local reaplicado en pantalla. No se envió a Producción; revisa las referencias señaladas y pulsa Guardar solo cuando estés conforme.', 'working');
    } catch (error) {
      setStatus(`No se pudo validar el respaldo; no se aplicó: ${String(error?.message || error)}.`, 'error');
    }
  }

  function keepLoadedConfigAndReplaceRemoteDraft() {
    if (!state.remoteDraftPendingRestore) return;
    if (!window.confirm('¿Conservar la configuración cargada de Producción y reemplazar únicamente el respaldo local con el borrador que está en pantalla? Esto no guarda nada en Producción.')) return;
    state.remoteDraftPendingRestore = false;
    if (persistRemoteDraft(false)) {
      updateButtons();
      renderEditors();
      setStatus('Se conservó el respaldo anterior hasta tu confirmación; ahora el borrador visible tiene una copia local nueva. Producción no cambió.', 'working');
    } else {
      state.remoteDraftPendingRestore = true;
      updateButtons();
      setStatus(state.remoteDraftBackupError || 'No se reemplazó el respaldo local.', 'error');
    }
  }

  function connectedDraftPanel() {
    if (state.localMode || !state.loaded) return null;
    const panel = create('section', 'editor-card');
    panel.id = 'remote-draft-panel';
    panel.append(create('h2', '', 'Respaldo del borrador'));
    panel.append(create('p', 'group-help', 'Los cambios se respaldan en este navegador y quedan separados de Producción. Solo se escriben en la tienda cuando pulsas “Guardar Producción”. El respaldo no contiene credenciales ni datos de clientes.'));
    const actions = create('div', 'row-actions');
    actions.append(makeButton('Descargar borrador actual', 'download-remote-draft'));
    const importInput = document.createElement('input');
    importInput.type = 'file';
    importInput.accept = '.json,application/json';
    importInput.hidden = true;
    importInput.setAttribute('aria-label', 'Seleccionar respaldo JSON de portada');
    importInput.addEventListener('change', () => {
      const file = importInput.files?.[0] || null;
      importInput.value = '';
      if (file) void importRemoteDraftFile(file);
    });
    const importButton = create('button', 'button secondary', 'Reaplicar archivo JSON');
    importButton.type = 'button';
    importButton.title = 'Importa un respaldo de este proyecto y usuario; no guarda en Producción.';
    importButton.addEventListener('click', () => importInput.click());
    actions.append(importButton, importInput);
    if (state.remoteDraftPendingRestore) {
      const savedAt = String(state.remoteDraftRecord?.saved_at || 'fecha no disponible');
      panel.append(create('p', 'empty-state', `Hay un respaldo local anterior (${savedAt}). No se aplicó automáticamente ni se reemplazará hasta que elijas una acción.`));
      actions.append(makeButton('Reaplicar respaldo anterior', 'restore-remote-draft'));
      actions.append(makeButton('Usar lo cargado y renovar respaldo', 'keep-loaded-config-replace-draft', 'danger'));
      actions.append(makeButton('Descargar respaldo anterior', 'download-saved-remote-draft'));
    }
    panel.append(actions);
    if (state.remoteDraftBackupError) panel.append(create('p', 'group-help', state.remoteDraftBackupError));
    else if (state.remoteDraftPendingRestore) panel.append(create('p', 'group-help', 'El guardado está deshabilitado hasta que conserves o reapliques el respaldo pendiente.'));
    return panel;
  }

  function connectedPreviewCatalog() {
    const categories = state.catalogCategories.map(category => ({
      ...(category.category_id ? { category_id: category.category_id } : {}),
      name: category.name,
      category_name: category.name,
      sort_order: category.sort_order
    }));
    const categoryIds = new Set(categories.map(category => category.category_id).filter(Boolean));
    const categoryNamesWithoutIds = new Map(categories.filter(category => !category.category_id)
      .map(category => [canonicalCategoryName(category.name), category]));
    for (const row of state.data?.categories || []) {
      const name = String(row.display_name || '').trim();
      const categoryId = String(row.category_id || '').trim();
      if (!name) continue;
      if (categoryId && categoryIds.has(categoryId)) continue;
      const unknownIdMatch = categoryNamesWithoutIds.get(canonicalCategoryName(name));
      if (categoryId && unknownIdMatch) {
        unknownIdMatch.category_id = categoryId;
        categoryIds.add(categoryId);
        continue;
      }
      if (categoryId) categoryIds.add(categoryId);
      categories.push({ ...(categoryId ? { category_id: categoryId } : {}), name, category_name: name, sort_order: row.sort_order });
    }
    return {
      categories
    };
  }

  function scheduleConnectedPreview() {
    if (state.localMode || !state.loaded || !previewFrame.contentWindow || !state.data) return;
    if (previewSendTimer) window.clearTimeout(previewSendTimer);
    previewSendTimer = window.setTimeout(() => {
      previewSendTimer = 0;
      sendConnectedPreview();
    }, PREVIEW_UPDATE_DELAY_MS);
  }

  function sendConnectedPreview() {
    try {
      if (state.localMode || !state.loaded || !previewFrame.contentWindow || !state.data) return;
      const config = JSON.parse(JSON.stringify(state.data));
      const catalog = connectedPreviewCatalog();
      const signature = JSON.stringify([config, catalog]);
      if (signature === lastConnectedPreviewSignature) return;
      previewFrame.contentWindow.postMessage({
        type: 'SIREVYA_HOME_PREVIEW_CONFIG',
        config,
        catalog
      }, window.location.origin);
      lastConnectedPreviewSignature = signature;
    } catch { /* preview renderer may not yet expose the optional draft receiver */ }
  }

  function updateLocalDirtyLabel() {
    const node = $('dirty-label');
    if (!node) return;
    node.textContent = state.dirty ? 'Borrador local sin guardar' : (state.localDraftPersisted ? 'Borrador local guardado' : 'Muestra inicial no guardada');
    node.classList.toggle('is-dirty', state.dirty);
  }

  function updateButtons() {
    const remoteReady = !state.localMode && state.serverAuthorized && state.loaded && !state.saving && state.uploading === 0 && !!state.session && !state.remoteDraftPendingRestore;
    saveButton.hidden = state.localMode;
    saveButton.disabled = !remoteReady || !state.dirty;
    saveButton.title = state.remoteDraftPendingRestore
      ? 'Antes de guardar, elige “Usar lo cargado y renovar respaldo” o “Reaplicar respaldo anterior”.'
      : (!state.dirty
        ? 'No hay cambios pendientes para guardar. Modifica un campo de la portada primero.'
        : (!remoteReady ? 'El guardado requiere sesión Producción autorizada, configuración cargada y ninguna carga en curso.' : 'Guardar y verificar la portada en Producción.'));
    const backupNotice = $('backup-decision-notice');
    if (backupNotice) backupNotice.hidden = state.localMode || !state.remoteDraftPendingRestore;
    localSaveButton.hidden = !state.localMode;
    localSaveButton.disabled = !state.dirty;
    reloadButton.textContent = state.localMode ? 'Descartar y recargar' : 'Recargar';
    logoutButton.hidden = state.localMode;
    $('session-label').textContent = state.localMode ? 'Preview-local · sin sesión' : (state.session?.user?.email || 'Sesión Producción');
    if (state.localMode) updateLocalDirtyLabel();
    else {
      const dirty = $('dirty-label');
      dirty.textContent = state.remoteDraftPendingRestore
        ? 'Respaldo anterior pendiente de decisión'
        : (state.dirty ? 'Cambios sin guardar' : (state.loaded ? 'Sin cambios pendientes' : 'Sin configuración'));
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

  function focusPositionOptions(currentPosition) {
    const presets = ['0% 0%','50% 0%','100% 0%','0% 50%','50% 50%','100% 50%','0% 100%','50% 100%','100% 100%'];
    const options = presets.map(value => ({ value, label: value }));
    const current = String(currentPosition ?? '');
    if (OBJECT_POSITION_RE.test(current) && !presets.includes(current)) options.push({ value: current, label: `${current} (actual)` });
    return options;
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

  function makeVideoUpload(index, field, labelText) {
    const label = create('label');
    label.append(create('span', '', labelText));
    const input = create('input');
    input.type = 'file';
    input.accept = 'video/mp4,video/webm,.mp4,.webm';
    input.disabled = state.localMode;
    if (state.localMode) input.title = 'Carga deshabilitada en preview-local; requiere sesión administrativa Producción.';
    input.dataset.uploadCollection = 'banners';
    input.dataset.uploadIndex = String(index);
    input.dataset.uploadField = field;
    input.dataset.uploadVideo = 'true';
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
      const position = collection === 'sections' ? state.data.sections.filter(item => VISIBLE_SECTION_KEYS.includes(item.key)).sort((a, b) => a.sort_order - b.sort_order).findIndex(item => item.key === state.data.sections[index]?.key) : index;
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
    fields.append(makeField('Imagen para computador (HTTPS)', row.image_url, {
      collection: 'banners', index, field: 'image_url', maxLength: 2048, full: true, placeholder: 'https://…',
      help: 'Esta imagen se muestra en pantallas de escritorio (desde 761 px). Puedes elegir una foto distinta para celular.'
    }));
    fields.append(makeField('Imagen para celular (opcional)', row.mobile_image_url, {
      collection: 'banners', index, field: 'mobile_image_url', maxLength: 2048, full: true, placeholder: 'https://…',
      help: 'Se muestra hasta 760 px. Si la dejas vacía, se reutiliza la imagen para computador.'
    }));
    const pres = state.data.presentation?.[row.id] || { desktop: { aspect_ratio: 'wide', object_fit: 'cover', object_position: '50% 50%' }, mobile: { aspect_ratio: 'portrait', object_fit: 'cover', object_position: '50% 50%' } };
    for (const device of ['desktop','mobile']) {
      const cfg = pres[device];
      fields.append(makeSelect(`${device === 'desktop' ? 'Escritorio' : 'Móvil'} · proporción`, cfg.aspect_ratio, [{value:'wide',label:'Panorámica 21:9'},{value:'landscape',label:'Horizontal 16:9'},{value:'square',label:'Cuadrada 1:1'},{value:'portrait',label:'Vertical 4:5'},{value:'tall',label:'Vertical 9:16'}], {collection:'presentation', index, field:`${device}.aspect_ratio`}));
      fields.append(makeSelect(`${device === 'desktop' ? 'Escritorio' : 'Móvil'} · ajuste`, cfg.object_fit, [{value:'cover',label:'Cubrir (recorta)'},{value:'contain',label:'Contener (sin recorte)'}], {collection:'presentation', index, field:`${device}.object_fit`}));
      fields.append(makeSelect(`${device === 'desktop' ? 'Escritorio' : 'Móvil'} · foco`, cfg.object_position, focusPositionOptions(cfg.object_position), {collection:'presentation', index, field:`${device}.object_position`}));
    }
    fields.append(makeSelect('Medio de portada', row.media_type || 'image', [{ value: 'image', label: 'Imagen WebP' }, { value: 'video', label: 'Video MP4/WebM' }], { collection: 'banners', index, field: 'media_type' }));
    if (row.media_type === 'video') fields.append(makeField('URL directa HTTPS del video (.mp4/.webm)', row.video_url, { collection: 'banners', index, field: 'video_url', maxLength: 2048, placeholder: 'Se completa al subir el video', help: 'Puedes subir un MP4/WebM desde aquí o pegar una URL directa HTTPS.' }));
    fields.append(makeSelect('Destino del CTA', row.link_type, [
      { value: 'none', label: 'Sin destino' }, { value: 'catalog', label: 'Catálogo' },
      { value: 'product', label: 'Producto (UUID manual)' }, { value: 'category', label: 'Categoría' },
      { value: 'section', label: 'Bloque comercial' }, { value: 'url', label: 'URL HTTPS' }
    ], { collection: 'banners', index, field: 'link_type' }));
    if (row.link_type === 'product') {
      if (state.localProducts.length) {
        fields.append(makeSelect('Producto de destino', row.link_product_id, productIdOptions(row.link_product_id), { collection: 'banners', index, field: 'link_product_id', full: true }));
        fields.append(create('small', 'group-help', 'El botón de la portada abrirá directamente la ficha del producto seleccionado.'));
      } else {
        fields.append(makeField('UUID de producto', row.link_product_id, {
          collection: 'banners', index, field: 'link_product_id', maxLength: 36,
          placeholder: 'UUID de un producto existente',
          help: 'El catálogo no está disponible ahora. Puedes pegar el UUID válido y se verificará al guardar.'
        }));
      }
    }
    if (row.link_type === 'category') {
      if (state.catalogCategories.some(category => category.category_id)) {
        fields.append(makeSelect('Categoría de destino', row.link_category_id, categoryIdOptions(row.link_category_id), { collection: 'banners', index, field: 'link_category_id' }));
      } else {
        fields.append(makeField('ID numérico de categoría', row.link_category_id, { collection: 'banners', index, field: 'link_category_id', maxLength: 19 }));
      }
    }
    if (row.link_type === 'section') fields.append(makeSelect('Bloque de destino', row.link_section_key, VISIBLE_SECTION_KEYS.map(key => ({ value: key, label: SECTION_LABELS[key] })), { collection: 'banners', index, field: 'link_section_key' }));
    if (row.link_type === 'url') fields.append(makeField('URL externa HTTPS', row.external_url, { collection: 'banners', index, field: 'external_url', maxLength: 2048, placeholder: 'https://…' }));
    root.append(fields, makeCheck('Mostrar este banner', row.active, { collection: 'banners', index, field: 'active' }));
    const media = create('div', 'image-tools');
    const desktopPreview = create('div', 'image-preview-device');
    desktopPreview.append(create('span', 'image-preview-caption', 'Vista previa · computador'));
    desktopPreview.append(makeImagePreview(row.image_url, row.alt_text));
    desktopPreview.append(makeImageUpload('banners', index, 'image_url', 'Subir WebP para computador'));
    const mobilePreview = create('div', 'image-preview-device');
    mobilePreview.append(create('span', 'image-preview-caption', 'Vista previa · celular'));
    if (String(row.mobile_image_url || '').trim()) {
      mobilePreview.append(makeImagePreview(row.mobile_image_url, row.alt_text));
    } else {
      mobilePreview.append(create('small', 'image-preview-fallback-note', 'Sin foto propia: se usa la imagen de computador.'));
    }
    mobilePreview.append(makeImageUpload('banners', index, 'mobile_image_url', 'Subir WebP para celular'));
    media.append(desktopPreview, mobilePreview);
    if (row.media_type === 'video') media.append(makeVideoUpload(index, 'video_url', 'Subir video MP4/WebM'));
    root.append(media);
    return root;
  }

  function categoryCard(row, index, total) {
    const root = card(`Categoría ${index + 1}`, 'categories', index, total);
    const wrap = create('div', 'category-tile');
    wrap.append(makeImagePreview(row.image_url, row.alt_text));
    const right = create('div');
    const fields = create('div', 'fields');
    if (!state.localMode && state.catalogCategories.some(category => category.category_id)) {
      fields.append(makeSelect('ID de categoría existente', row.category_id, categoryIdOptions(row.category_id), { collection: 'categories', index, field: 'category_id' }));
    } else {
      fields.append(makeField('ID de categoría existente', row.category_id, {
        collection: 'categories', index, field: 'category_id', maxLength: 19,
        placeholder: 'ID numérico de categories.id',
        help: state.localMode
          ? 'El snapshot local no expone el ID numérico; este borrador de muestra no consulta ni modifica servicios remotos.'
          : 'No hay IDs de categoría disponibles en las RPC; el ID puede escribirse manualmente. No se leen tablas.'
      }));
    }
    const currentName = String(row.display_name ?? '').trim();
    const showName = currentName.length > 0 && currentName !== HIDDEN_CATEGORY_LABEL_SENTINEL;
    const nameField = makeField('Nombre visible (opcional)', showName ? row.display_name : '', { collection: 'categories', index, field: 'display_name', maxLength: 80 });
    const nameInput = nameField.querySelector('input');
    if (nameInput) nameInput.disabled = !showName;
    fields.append(nameField);
    fields.append(makeCheck('Mostrar nombre sobre la imagen', showName, { collection: 'categories', index, field: 'show_name' }));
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

  function productIdOptions(value) {
    const selected = String(value ?? '');
    const options = [{ value: '', label: 'Selecciona un producto…' }];
    const seen = new Set();
    for (const product of state.localProducts) {
      const id = String(product?.id ?? '');
      if (!UUID_RE.test(id) || seen.has(id)) continue;
      seen.add(id);
      const name = String(product.name || 'Producto sin nombre').trim().slice(0, 120);
      const code = String(product.code || '').trim().slice(0, 40);
      const category = String(product.category || '').trim().slice(0, 50);
      const details = [code, category].filter(Boolean).join(' · ');
      options.push({ value: id, label: details ? `${name} · ${details}` : name });
    }
    if (selected && !seen.has(selected)) {
      options.push({ value: selected, label: `Producto conservado; no aparece en el catálogo cargado · ${selected}` });
    }
    return options;
  }
  function categoryIdOptions(value) {
    const selected = String(value ?? '');
    const options = [{ value: '', label: 'Selecciona una categoría…' }];
    const seen = new Set();
    for (const category of state.catalogCategories) {
      const id = String(category.category_id ?? '');
      if (!CATEGORY_ID_RE.test(id) || BigInt(id) > MAX_CATEGORY_ID || seen.has(id)) continue;
      seen.add(id);
      options.push({ value: id, label: `${category.name} · ID ${id}` });
    }
    if (selected && !seen.has(selected)) options.push({ value: selected, label: `ID conservado; no aparece en el catálogo cargado · ${selected}` });
    return options;
  }

  function productIdsControl(row, index) {
    if (state.localProducts.length > 0) {
      const field = create('div', 'field full');
      const authoritativeProductionCatalog = !state.localMode && state.productCatalogSource === 'production-public-catalog';
      field.append(create('span', '', state.localMode
        ? 'Productos de muestra (snapshot local de solo lectura)'
        : 'Productos reales del catálogo Producción (get_public_catalog_readonly)'));
      const select = create('select');
      select.multiple = true;
      select.size = Math.min(8, Math.max(4, state.localProducts.length));
      select.dataset.collection = 'sections';
      select.dataset.index = String(index);
      select.dataset.field = 'product_ids';
      select.setAttribute('aria-label', `Productos para ${SECTION_LABELS[row.key]}`);
      const chosen = new Set(row.product_ids.map(String));
      for (const product of state.localProducts) {
        const option = create('option', '', `${product.name}${product.code ? ` · ${product.code}` : ''}${product.category ? ` · ${product.category}` : ''}`);
        option.value = product.id;
        option.selected = [...chosen].some(id => id.toLowerCase() === String(product.id).toLowerCase());
        select.append(option);
      }
      const missingIds = [...chosen].filter(id => !state.localProducts.some(product => String(product.id).toLowerCase() === id.toLowerCase()));
      for (const id of missingIds) {
        const message = authoritativeProductionCatalog
          ? `Referencia no encontrada; la RPC la rechazará · ${id}`
          : `ID conservado; no aparece en el catálogo cargado · ${id}`;
        const option = create('option', '', message);
        option.value = id;
        option.selected = true;
        select.append(option);
      }
      field.append(select, create('small', '', state.localMode
        ? 'Muestra local de solo lectura: estos productos no se envían al modo conectado.'
        : 'Marca los productos que quieres incluir en este bloque. El límite define cuántos se ven en la portada; “Ver más” abre el resto de los seleccionados.'));
      if (authoritativeProductionCatalog && missingIds.length) {
        const warning = create('div', 'empty-state');
        warning.append(create('small', 'group-help', 'El catálogo de Producción enumera todos los registros de public.products. Estas referencias no corresponden a una fila existente; el servidor las seguirá rechazando. Quita únicamente una referencia que confirmes obsoleta.'));
        for (const id of missingIds) {
          const actions = create('div', 'row-actions');
          actions.append(create('small', '', `Referencia huérfana · ${id}`));
          const remove = makeButton('Quitar del borrador', 'remove-stale-section-product', 'danger', 'Quita solo este UUID del borrador; no cambia Producción hasta Guardar.');
          remove.dataset.index = String(index);
          remove.dataset.productId = id;
          actions.append(remove);
          warning.append(actions);
        }
        field.append(warning);
      }
      return field;
    }
    return makeField('UUID de productos (uno por línea)', row.product_ids, {
      collection: 'sections', index, field: 'product_ids', type: 'textarea', full: true,
      placeholder: 'UUID de un producto existente',
      help: state.localMode
        ? 'No hay productos en el snapshot local; el borrador conserva los UUID introducidos manualmente.'
        : `El catálogo Producción no está disponible${state.catalogLoadWarning ? ` (${state.catalogLoadWarning})` : ''}. Los UUID existentes se conservan; la RPC administrativa validará los que escribas.`
    });
  }

  function moneyForEditor(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0) return 'precio no disponible';
    return new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(amount);
  }

  function comparePricesControl(row, index) {
    if (!['promotions', 'discounts'].includes(row.key)) return null;
    const wrap = create('section', 'discount-prices-editor');
    wrap.append(create('p', 'group-help', 'Precio anterior (tachado) por producto. El precio vigente se toma de sale_price y es el que se cobra. El precio anterior debe ser mayor; el precio promocional solo aparece cuando ambos valores son válidos.'));
    const selected = Array.isArray(row.product_ids) ? row.product_ids : [];
    if (!selected.length) {
      wrap.append(create('p', 'empty-state', `Selecciona primero los productos que quieres mostrar en ${SECTION_LABELS[row.key]}.`));
      return wrap;
    }
    for (const productId of selected) {
      const product = state.localProducts.find(item => item.id === productId);
      const currentPrice = Number(product?.sale_price);
      const label = create('label', 'field discount-price-field');
      label.append(create('span', '', `${product?.name || productId} · precio vigente: ${moneyForEditor(currentPrice)}`));
      const input = create('input');
      input.type = 'number';
      input.min = String(Number.isFinite(currentPrice) ? Math.floor(currentPrice) + 1 : 1);
      input.max = '9999999999';
      input.step = '1';
      input.inputMode = 'numeric';
      input.placeholder = 'Ej. 90000';
      input.value = row.compare_prices?.[productId] == null ? '' : String(row.compare_prices[productId]);
      input.dataset.collection = 'sections';
      input.dataset.index = String(index);
      input.dataset.field = `compare_prices:${productId}`;
      input.setAttribute('aria-label', `Precio anterior tachado para ${product?.name || productId}`);
      label.append(input);
      wrap.append(label);
    }
    return wrap;
  }

  function sectionCard(row, index, visibleIndex, total) {
    const root = card(SECTION_LABELS[row.key], 'sections', index, total, false);
    for (const button of root.querySelectorAll('[data-action]')) button.dataset.index = String(visibleIndex);
    const fields = create('div', 'fields');
    fields.append(makeField('Título visible', row.title, { collection: 'sections', index, field: 'title', maxLength: 80 }));
    fields.append(makeField('Texto si el bloque está vacío', row.empty_message || '', { collection: 'sections', index, field: 'empty_message', maxLength: 160, full: true, placeholder: 'Opcional. Ej. Pronto encontrarás nuevas opciones aquí.' }));
    fields.append(makeField('Cantidad visible en la portada', row.product_limit, { collection: 'sections', index, field: 'product_limit', type: 'number', min: 1, max: 12, help: 'Elige cuántos productos aparecen antes de “Ver más”. Puedes seleccionar más productos abajo para que el cliente los vea al abrir el bloque.' }));
    fields.append(makeSelect('Diseño', row.layout, [{ value: 'rail', label: 'Carrusel' }, { value: 'grid', label: 'Cuadrícula' }], { collection: 'sections', index, field: 'layout' }));
    fields.append(productIdsControl(row, index));
    const compareControl = comparePricesControl(row, index);
    root.append(fields);
    if (compareControl) root.append(compareControl);
    root.append(makeCheck('Visible en portada', row.active, { collection: 'sections', index, field: 'active' }), makeCheck('Mostrar enlace “Ver más”', row.show_view_more, { collection: 'sections', index, field: 'show_view_more' }));
    return root;
  }

  function renderGroup(title, help, rows, renderer, addText = '', addAction = '', addOptions = null) {
    const group = create('fieldset', 'editor-group');
    const legend = create('legend', '', title);
    if (addText && Array.isArray(addOptions) && addOptions.length) {
      const controls = create('div', 'category-add-controls');
      controls.style.display = 'flex';
      controls.style.alignItems = 'end';
      controls.style.gap = '8px';
      controls.style.flexWrap = 'wrap';
      controls.style.margin = '0 0 12px';
      const label = create('label', 'field');
      label.style.minWidth = 'min(100%, 280px)';
      label.append(create('span', '', state.localMode ? 'Categoría de muestra local' : 'Categoría existente del catálogo Producción'));
      const select = create('select');
      select.dataset.categoryAddSelect = 'true';
      select.setAttribute('aria-label', state.localMode ? 'Seleccionar categoría de muestra local' : 'Seleccionar categoría existente del catálogo Producción');
      select.append(create('option', '', 'Selecciona una categoría…'));
      select.options[0].value = '';
      const existingNames = new Set(state.data.categories.map(row => String(row.display_name || '').trim().toLocaleLowerCase()));
      for (const [optionIndex, category] of addOptions.entries()) {
        const option = create('option', '', `${category.name}${category.category_id ? ` · ID ${category.category_id}` : ''}`);
        option.value = String(optionIndex);
        option.disabled = existingNames.has(category.name.toLocaleLowerCase())
          || (!!category.category_id && state.data.categories.some(row => String(row.category_id) === category.category_id));
        select.append(option);
      }
      label.append(select);
      const add = makeButton('＋ Usar seleccionada', 'add-category-selected', 'inline-button');
      controls.append(label, add);
      group.append(legend, create('p', 'group-help', help), controls);
    } else {
      if (addText) {
      const add = makeButton(addText, addAction, 'inline-button');
      add.classList.add('group-add');
      legend.append(' ', add);
      }
      group.append(legend, create('p', 'group-help', help));
    }
    const cards = create('div', 'cards');
    if (rows.length) rows.forEach((row, visibleIndex) => cards.append(renderer(row, visibleIndex, rows.length)));
    else cards.append(create('div', 'empty-state', 'Aún no hay elementos configurados. Agrega uno y completa los campos requeridos antes de guardar.'));
    group.append(cards);
    return group;
  }

  const CTA_STYLE_SAVE_GUIDANCE = 'La configuración de colores está instalada en Producción. Los cambios se guardan mediante Guardar Producción y se verifican con una lectura posterior.';

  function ctaStylePreviewNode(kind, label) {
    const button = create('span', 'cta-style-preview-button', label);
    button.setAttribute('aria-hidden', 'true');
    button.dataset.ctaStylePreview = kind;
    button.style.display = 'inline-flex';
    button.style.alignItems = 'center';
    button.style.minHeight = '40px';
    button.style.padding = '0 18px';
    button.style.borderRadius = '999px';
    button.style.fontWeight = '700';
    button.style.fontSize = '14px';
    button.style.color = '#fff';
    button.style.whiteSpace = 'nowrap';
    return button;
  }

  function ctaStyleFieldRow(style, key, label) {
    const row = create('div', 'cta-style-field');
    row.dataset.ctaStyle = key;
    row.style.display = 'flex';
    row.style.alignItems = 'center';
    row.style.gap = '10px';
    row.style.flexWrap = 'wrap';
    row.style.margin = '6px 0';
    const text = create('label', '', label);
    text.style.minWidth = '90px';
    const color = create('input');
    color.type = 'color';
    color.value = style[key];
    color.dataset.ctaStyleColor = key;
    color.setAttribute('aria-label', `${label}: selector de color`);
    color.style.width = '48px';
    color.style.height = '32px';
    color.style.padding = '2px';
    color.style.border = '1px solid #cbb98f';
    color.style.borderRadius = '8px';
    color.style.background = '#fff';
    const hex = create('input');
    hex.type = 'text';
    hex.value = style[key];
    hex.dataset.ctaStyleHex = key;
    hex.dataset.collection = 'cta_style';
    hex.dataset.index = '0';
    hex.dataset.field = key;
    hex.maxLength = 7;
    hex.spellcheck = false;
    hex.autocomplete = 'off';
    hex.setAttribute('aria-label', `${label} en HEX (#RRGGBB)`);
    hex.style.width = '110px';
    hex.style.fontFamily = 'ui-monospace, monospace';
    text.htmlFor = hex.id = `ctaStyleHex-${key}`;
    row.append(text, color, hex);
    return row;
  }

  function renderCtaStyleGroup() {
    const style = normalizeCtaStyle(state.data?.cta_style);
    const group = create('section', 'editor-card cta-style-group');
    group.dataset.ctaStyleGroup = '1';
    group.append(create('h2', '', 'Estilo de botones de portada'), create('p', 'group-help', 'Colores del botón del banner principal y del botón de la promoción. Ambos comparten esta configuración; los botones «Ver más» de las colecciones no cambian. El texto siempre es blanco.'));
    const fields = create('div', 'fields cta-style-fields');
    fields.append(ctaStyleFieldRow(style, 'fill', 'Relleno'), ctaStyleFieldRow(style, 'border', 'Borde'));
    // El selector de color se previsualiza en vivo en la tarjeta del grupo;
    // el guardado y el iframe se actualizan al confirmar (change).
    fields.addEventListener('input', event => {
      const colorInput = event.target.closest('input[type="color"][data-cta-style-color]');
      if (colorInput) handleCtaColorInput(colorInput);
    });
    group.append(fields);
    const preview = create('div', 'cta-style-preview');
    preview.dataset.ctaStylePreviewGroup = '1';
    preview.setAttribute('role', 'img');
    preview.setAttribute('aria-label', `Vista previa: relleno ${style.fill}, borde ${style.border}, texto blanco`);
    preview.style.display = 'flex';
    preview.style.gap = '12px';
    preview.style.flexWrap = 'wrap';
    preview.style.padding = '14px';
    preview.style.borderRadius = '12px';
    preview.style.background = 'linear-gradient(135deg, #3a2a22, #6b5446)';
    preview.append(ctaStylePreviewNode('hero', 'Ver colección'), ctaStylePreviewNode('promo', 'Ver promoción'));
    group.append(create('p', 'group-help', 'Vista previa inmediata de los dos botones:'), preview);
    const note = create('p', 'group-help cta-style-storage-note', state.localMode
      ? 'Modo preview-local: los colores se guardan solo en este navegador con el botón de guardado local.'
      : 'Modo conectado: los cambios se guardan en Supabase Producción al pulsar Guardar Producción. El editor verifica el resultado después del guardado.');
    note.dataset.ctaStyleStorage = '1';
    note.style.borderLeft = '3px solid #7b1730';
    note.style.paddingLeft = '10px';
    group.append(note);
    applyCtaStylePreview(group, style);
    return group;
  }

  function applyCtaStylePreview(scope, style) {
    const fill = style?.fill || CTA_STYLE_DEFAULTS.fill;
    const border = style?.border || CTA_STYLE_DEFAULTS.border;
    for (const button of (scope || editorContent).querySelectorAll('[data-cta-style-preview]')) {
      button.style.background = fill;
      button.style.border = `1px solid ${border}`;
      button.style.boxShadow = `0 3px 10px ${border}38`;
    }
    const group = (scope || editorContent).querySelector('[data-cta-style-preview-group]');
    if (group) group.setAttribute('aria-label', `Vista previa: relleno ${fill}, borde ${border}, texto blanco`);
  }

  // Aplica un color validado. Devuelve false (y marca el campo) si el HEX no es válido.
  function setCtaStyleField(field, value, input) {
    if (!Object.hasOwn(CTA_STYLE_FIELDS, field)) return false;
    const normalized = typeof value === 'string' && value.startsWith('#') ? value : `#${String(value ?? '')}`;
    const hexInput = input?.closest?.('.cta-style-field')?.querySelector(`[data-cta-style-hex="${field}"]`);
    if (!HEX_COLOR_RE.test(normalized)) {
      if (hexInput) {
        hexInput.setAttribute('aria-invalid', 'true');
        hexInput.title = 'Usa el formato HEX #RRGGBB, por ejemplo #7b1730.';
      }
      setStatus(`Color ${CTA_STYLE_FIELDS[field]} no válido: usa el formato HEX #RRGGBB. No se cambió la configuración.`, 'error');
      return false;
    }
    const lower = normalized.toLowerCase();
    if (hexInput) {
      hexInput.value = lower;
      hexInput.removeAttribute('aria-invalid');
      hexInput.removeAttribute('title');
    }
    const colorInput = input?.closest?.('.cta-style-field')?.querySelector(`[data-cta-style-color="${field}"]`);
    if (colorInput) colorInput.value = lower;
    state.data.cta_style = { ...normalizeCtaStyle(state.data?.cta_style), [field]: lower };
    applyCtaStylePreview(null, state.data.cta_style);
    markDirty();
    return true;
  }

  function handleCtaColorInput(colorInput) {
    const field = colorInput.dataset.ctaStyleColor;
    if (!Object.hasOwn(CTA_STYLE_FIELDS, field) || !HEX_COLOR_RE.test(colorInput.value)) return;
    const hexInput = colorInput.closest('.cta-style-field')?.querySelector(`[data-cta-style-hex="${field}"]`);
    if (hexInput) { hexInput.value = colorInput.value.toLowerCase(); hexInput.removeAttribute('aria-invalid'); }
    const nextValue = colorInput.value.toLowerCase();
    const current = normalizeCtaStyle(state.data?.cta_style);
    if (current[field] !== nextValue) {
      state.data.cta_style = { ...current, [field]: nextValue };
      // El selector nativo emite input mientras se arrastra, pero el input HEX
      // sincronizado se actualiza por código y no dispara change. Marcar aquí
      // el borrador como modificado habilita Guardar Producción y lo respalda.
      markDirty();
    }
    // Solo la tarjeta de vista previa se redibuja en vivo; markDirty programa
    // también la actualización del iframe conectado.
    applyCtaStylePreview(null, state.data.cta_style);
  }

  function renderEditors() {
    if (!state.data) return;
    const content = document.createDocumentFragment();
    const draftPanel = connectedDraftPanel();
    if (draftPanel) content.append(draftPanel);
    state.data.ticker ||= { enabled: true, messages: ['✦ Envío gratis a todo Cali', '✦ Envío gratis a otras ciudades desde $130.000', '✦ Pago contra entrega en Cali', '✦ Compra segura', '♛ La mejor calidad, tu estilo, nuestra pasión', '♛ Productos en tendencia'] };
    const tickerGroup = create('section', 'editor-card');
    tickerGroup.append(create('h2', '', 'Franja animada de Inicio'), create('p', 'group-help', 'Edita cada mensaje por separado. Usa Agregar, las flechas para cambiar el orden y Quitar para eliminarlo. Admite hasta 10 mensajes de 120 caracteres. La animación continua se conserva y la franja solo aparece en Inicio.'));
    tickerGroup.append(makeCheck('Mostrar la franja animada', state.data.ticker.enabled === true, { collection: 'ticker', index: 0, field: 'enabled' }));
    const tickerMessageList = create('div', 'ticker-message-list');
    const tickerMessages = Array.isArray(state.data.ticker.messages) ? state.data.ticker.messages : [];
    tickerMessages.forEach((message, index) => {
      const row = create('div', 'ticker-message-row');
      row.style.display = 'grid';
      row.style.gridTemplateColumns = 'minmax(0, 1fr) auto';
      row.style.alignItems = 'end';
      row.style.gap = '10px';
      row.style.marginBottom = '10px';
      row.append(makeField(`Mensaje ${index + 1}`, message, { collection: 'ticker', index, field: 'message', maxLength: 120, full: true }));
      const actions = create('div', 'row-actions');
      for (const [label, action, title] of [['↑', 'move-ticker-up', 'Subir mensaje'], ['↓', 'move-ticker-down', 'Bajar mensaje'], ['Quitar', 'remove-ticker-message', 'Eliminar mensaje']]) {
        const button = makeButton(label, action, action === 'remove-ticker-message' ? 'danger' : '', title);
        button.dataset.index = String(index);
        button.disabled = (action === 'move-ticker-up' && index === 0)
          || (action === 'move-ticker-down' && index === tickerMessages.length - 1)
          || (action === 'remove-ticker-message' && state.data.ticker.enabled === true && tickerMessages.length <= 1);
        actions.append(button);
      }
      row.append(actions);
      tickerMessageList.append(row);
    });
    tickerGroup.append(tickerMessageList);
    const addTickerMessage = makeButton('＋ Agregar mensaje', 'add-ticker-message', 'inline-button');
    addTickerMessage.disabled = tickerMessages.length >= 10;
    tickerGroup.append(addTickerMessage);
    content.append(tickerGroup);

    const intervalGroup = create('section', 'editor-card');
    intervalGroup.append(create('h2', '', 'Presentación'), create('p', 'group-help', 'Tiempo entre diapositivas del banner principal.'));
    intervalGroup.append(makeSelect('Intervalo', state.data.slide_interval_ms, SECTION_OPTIONS.map(value => ({ value, label: `${value / 1000} segundos` })), { collection: 'root', index: 0, field: 'slide_interval_ms' }));
    content.append(intervalGroup);

    const labelsGroup = create('section', 'editor-card');
    labelsGroup.append(create('h2', '', 'Textos generales de la portada'), create('p', 'group-help', 'Puedes cambiar también los títulos y textos fijos que aparecen sobre las colecciones y en los botones de los bloques.'));
    const labelsFields = create('div', 'fields');
    labelsFields.append(makeField('Título de las colecciones', state.data.labels?.collections_title || LABEL_DEFAULTS.collections_title, { collection: 'labels', index: 0, field: 'collections_title', maxLength: 80 }));
    labelsFields.append(makeField('Texto del botón de cada bloque', state.data.labels?.view_more_label || LABEL_DEFAULTS.view_more_label, { collection: 'labels', index: 0, field: 'view_more_label', maxLength: 40 }));
    labelsFields.append(makeField('Texto cuando falta una fotografía', state.data.labels?.product_image_placeholder || LABEL_DEFAULTS.product_image_placeholder, { collection: 'labels', index: 0, field: 'product_image_placeholder', maxLength: 40 }));
    labelsGroup.append(labelsFields);
    content.append(labelsGroup);

    content.append(renderCtaStyleGroup());

    const editorialPhotos = create('section', 'editor-card');
    editorialPhotos.append(create('h2', '', 'Fotografías editoriales'), create('p', 'group-help', 'Cuatro fotografías originales, independientes y con prendas opacas. Descarga cada WebP y usa “Subir imagen WebP” en su banner o colección para alojarla en Storage Producción. La descarga no cambia ninguna configuración ni sube archivos. El guardado sigue siendo explícito.'));
    const photoLinks = create('div', 'image-tools');
    for (const [file, label] of [['hero-editorial', 'Portada'], ['collection-corsets', 'Corsets'], ['collection-lingerie', 'Lencería'], ['collection-bodys', 'Bodys']]) {
      const link = create('a', 'inline-button', `Descargar ${label}`);
      link.href = `/assets/editorial/sirevya-${file}.webp`;
      link.download = `sirevya-${file}.webp`;
      photoLinks.append(link);
    }
    editorialPhotos.append(photoLinks);
    content.append(editorialPhotos);

    const bannerRows = [...state.data.banners].sort((a, b) => a.sort_order - b.sort_order);
    content.append(renderGroup('Imagen principal y banners', 'Edita imágenes o videos principales, textos, CTA, destinos y visibilidad. Las imágenes se convierten a WebP; los videos MP4/WebM se suben directamente al Storage Producción (máximo 100 MB).', bannerRows, bannerCard, '＋ Agregar banner', 'add-banner'));

    const categoryRows = [...state.data.categories].sort((a, b) => a.sort_order - b.sort_order);
    const categoryWarning = state.catalogLoadWarning ? ` Aviso: ${state.catalogLoadWarning}.` : '';
    const categoryHelp = state.localMode
      ? 'Preview-local: el selector usa nombres del snapshot local y no consulta servicios remotos. Si agregas un mosaico, completa su ID en el borrador de muestra.'
      : state.catalogCategories.length
        ? `Reordena y activa los mosaicos. Las opciones combinan nombres y orden públicos con IDs devueltos por la RPC administrativa; los IDs existentes que no aparezcan se conservan seleccionados.${categoryWarning}`
        : `Reordena y activa los mosaicos. No hay nombres de categoría disponibles desde las RPC; puedes agregar una por ID numérico, que la RPC administrativa validará sin consultar tablas desde el navegador.${categoryWarning}`;
    const mosaicHelp = ' La primera categoría visible y destacada ocupa todo el ancho; las siguientes se colocan de dos en dos. Para la composición editorial, ordena Corsets, Lencería y Bodys. Cada mosaico abre su propia vista de catálogo con URL independiente; Atrás/Volver al inicio devuelve a la portada. Cada una conserva su fotografía, nombre y categoría de destino, aunque no tenga productos. Solo se incluyen categorías existentes; esta pantalla no crea inventario.';
    content.append(renderGroup('Nuestras Colecciones', categoryHelp + mosaicHelp, categoryRows, categoryCard, state.catalogCategories.length ? '＋ Agregar categoría existente' : '＋ Agregar categoría por ID manual', 'add-category', state.catalogCategories));

    const visible = state.data.sections.filter(row => VISIBLE_SECTION_KEYS.includes(row.key)).sort((a, b) => a.sort_order - b.sort_order);
    const sectionCards = visible.map((row, visibleIndex) => sectionCard(row, state.data.sections.findIndex(item => item.key === row.key), visibleIndex, visible.length));
    content.append(renderGroup('Vitrinas de la portada', 'Configura en orden independiente Promociones, Descuentos, Ofertas especiales y Nuestra selección. Cada bloque admite título, productos, formato, orden y visibilidad. En Descuentos también defines el precio anterior que aparecerá tachado; el precio vigente siempre viene del catálogo y es el que utiliza el checkout.', sectionCards, (node) => node));
    editorContent.replaceChildren(content);
    updateButtons();
    if (state.localMode) previewCaption.textContent = 'Preview-local separado: muestra estática en el mismo origen; el borrador local solo se guarda con el botón explícito y localStorage.';
    else scheduleConnectedPreview();
  }

  function makeDefaultLocalDraft(products = []) {
    const image = '/hero-sirevya.webp';
    const ids = products.map(row => row.id);
    return {
      version: 1, slide_interval_ms: 7000,
      labels: { ...LABEL_DEFAULTS },
      cta_style: { ...CTA_STYLE_DEFAULTS },
      banners: [{ id: '11111111-1111-4111-8111-111111111111', title: 'Nueva colección', subtitle: 'Descubre prendas y accesorios para tu estilo', image_url: image, mobile_image_url: '', media_type: 'image', video_url: '', alt_text: 'Imagen de portada de Sirevya', button_label: 'Ver colección', link_type: 'catalog', link_product_id: null, link_category_id: null, link_section_key: null, external_url: '', sort_order: 0, active: true }],
      categories: [{ category_id: '1', display_name: 'Novedades', image_url: image, alt_text: 'Categoría Novedades', is_featured: true, sort_order: 0, active: true }],
      sections: [
        { key: 'best_sellers', title: 'Más vendidos', active: true, product_limit: 8, show_view_more: true, sort_order: 0, layout: 'rail', product_ids: ids.slice(0, 4), empty_message: '' },
        { key: 'promotions', title: 'Promociones', active: true, product_limit: 8, show_view_more: true, sort_order: 1, layout: 'grid', product_ids: ids.slice(4, 8), empty_message: '' },
        { key: 'discounts', title: 'Descuentos', active: true, product_limit: 8, show_view_more: true, sort_order: 2, layout: 'grid', product_ids: [], compare_prices: {}, empty_message: 'Pronto encontrarás aquí descuentos especiales.' },
        { key: 'special_offers', title: 'Ofertas especiales', active: true, product_limit: 8, show_view_more: true, sort_order: 2, layout: 'rail', product_ids: ids.slice(8, 12), empty_message: '' }
      ]
    };
  }

  function normalizeLocalDraft(raw, products = []) {
    const fallback = makeDefaultLocalDraft(products);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== 1 || !Array.isArray(raw.banners) || !Array.isArray(raw.categories) || !Array.isArray(raw.sections)) return fallback;
    const clone = JSON.parse(JSON.stringify(raw));
    clone.labels = { ...LABEL_DEFAULTS, ...(clone.labels && typeof clone.labels === 'object' && !Array.isArray(clone.labels) ? clone.labels : {}) };
    clone.cta_style = normalizeCtaStyle(clone.cta_style);
    clone.slide_interval_ms = SECTION_OPTIONS.includes(Number(clone.slide_interval_ms)) ? Number(clone.slide_interval_ms) : 7000;
    clone.banners = clone.banners.slice(0, 20).map((row, index) => ({ ...fallback.banners[0], ...row, id: UUID_RE.test(String(row?.id || '')) ? String(row.id) : fallback.banners[0].id, sort_order: index }));
    clone.presentation = normalizePresentation(clone.presentation, clone.banners);
    clone.categories = clone.categories.slice(0, 1000).map((row, index) => ({ ...fallback.categories[0], ...row, sort_order: index }));
    const legacySections = clone.sections.map(row => row?.key === 'favorites' ? { ...row, key: 'discounts', title: 'Descuentos', active: true, sort_order: 1, compare_prices: {} } : row);
    const byKey = new Map(legacySections.filter(row => SECTION_KEYS.includes(row?.key)).map(row => [row.key, row]));
    clone.sections = SECTION_KEYS.map(key => ({
      ...fallback.sections.find(row => row.key === key),
      ...(byKey.get(key) || {}), key,
      product_ids: Array.isArray(byKey.get(key)?.product_ids) ? byKey.get(key).product_ids.map(String) : [],
      compare_prices: ['promotions','discounts'].includes(key) && byKey.get(key)?.compare_prices && typeof byKey.get(key).compare_prices === 'object' && !Array.isArray(byKey.get(key).compare_prices) ? { ...byKey.get(key).compare_prices } : {},
      sort_order: Number(byKey.get(key)?.sort_order ?? VISIBLE_SECTION_KEYS.indexOf(key)),
      active: byKey.get(key)?.active === true,
      show_view_more: byKey.get(key)?.show_view_more === true,
      empty_message: typeof byKey.get(key)?.empty_message === 'string' ? byKey.get(key).empty_message : (key === 'discounts' ? 'Pronto encontrarás aquí descuentos especiales.' : '')
    }));
    clone.sections.sort((a, b) => a.sort_order - b.sort_order).forEach((row, index) => { row.sort_order = index; });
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
      .map(row => ({
        id: String(row.id), code: String(row.code || ''), name: String(row.name),
        category: String(row.category || ''), quantity: Number(row.quantity) || 0,
        sale_price: Number(row.sale_price) || 0, image_url: String(row.image_url || '')
      }));
  }

  function normalizeCatalogCategories(data) {
    const rows = Array.isArray(data) ? data : [];
    const byName = new Map();
    rows.forEach((row, index) => {
      if (!row || typeof row !== 'object') return;
      const name = String(row.name ?? row.category_name ?? row.category ?? '').trim();
      if (!name) return;
      const rawId = row.category_id ?? row.id;
      const id = CATEGORY_ID_RE.test(String(rawId ?? '')) && BigInt(String(rawId)) <= MAX_CATEGORY_ID ? String(rawId) : '';
      const rawOrder = Number(row.sort_order);
      const sortOrder = Number.isInteger(rawOrder) && rawOrder >= 0 ? rawOrder : index + 1;
      const key = canonicalCategoryName(name);
      const prior = byName.get(key);
      if (!prior || (id && !prior.category_id)) byName.set(key, { name, category_id: id, sort_order: sortOrder });
    });
    return [...byName.values()].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'es'));
  }

  function canonicalCategoryName(value) {
    return String(value ?? '').trim().normalize('NFC').toLocaleLowerCase();
  }

  function normalizeAdminCategoryOptions(data) {
    if (!Array.isArray(data)) throw new Error('admin_get_homepage_category_options no devolvió una lista.');
    return normalizeCatalogCategories(data).filter(category => !!category.category_id);
  }

  function mergeCatalogCategories(publicData, adminData) {
    const publicCategories = normalizeCatalogCategories(publicData);
    const adminCategories = normalizeAdminCategoryOptions(adminData);
    const adminByName = new Map(adminCategories.map(category => [canonicalCategoryName(category.name), category]));
    const usedNames = new Set();
    const merged = publicCategories.map(category => {
      const key = canonicalCategoryName(category.name);
      const adminCategory = adminByName.get(key);
      if (adminCategory) usedNames.add(key);
      return {
        name: category.name,
        category_id: adminCategory?.category_id || category.category_id,
        sort_order: category.sort_order
      };
    });
    for (const category of adminCategories) {
      const key = canonicalCategoryName(category.name);
      if (usedNames.has(key)) continue;
      merged.push({ ...category, sort_order: merged.length });
    }
    return merged.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'es'));
  }

  function categoriesFromProducts(products) {
    return normalizeCatalogCategories([...new Set((Array.isArray(products) ? products : []).map(row => String(row?.category || '').trim()).filter(Boolean))]
      .map((name, index) => ({ name, sort_order: index + 1 })));
  }

  async function callPublicCatalogRpc(name) {
    if (!['get_public_catalog_readonly', 'get_public_category_order'].includes(name)) throw new Error('RPC pública no admitida por el editor.');
    if (!state.serverAuthorized || !state.loaded || !activeRemoteContext()) throw new Error('El catálogo público solo se consulta después de autorizar admin_get_homepage_config_v2.');
    assertProductionTarget();
    const response = await state.client.rpc(name);
    assertProductionTarget();
    if (response?.error) throw response.error;
    return response?.data;
  }

  async function callAdminCategoryOptionsRpc() {
    if (!state.serverAuthorized || !state.loaded || !activeRemoteContext()) throw new Error('Las opciones administrativas de categoría requieren autorización previa de admin_get_homepage_config_v2.');
    assertProductionTarget();
    const response = await state.client.rpc(CATEGORY_OPTIONS_RPC);
    assertProductionTarget();
    if (response?.error) throw response.error;
    return response?.data;
  }

  async function loadRemoteCatalogOptions(generation, expectedUser) {
    state.localProducts = [];
    state.catalogCategories = [];
    state.adminCategoryOptions = [];
    state.productCatalogSource = '';
    state.categoryCatalogSource = '';
    state.catalogLoadWarning = '';
    const [productsResult, categoriesResult, adminCategoriesResult] = await Promise.allSettled([
      callPublicCatalogRpc('get_public_catalog_readonly'),
      callPublicCatalogRpc('get_public_category_order'),
      callAdminCategoryOptionsRpc()
    ]);
    if (generation !== state.generation || expectedUser !== state.userId || !activeRemoteContext()) return false;

    if (productsResult.status === 'fulfilled') {
      state.localProducts = normalizePreviewProducts(productsResult.value);
      state.productCatalogSource = 'production-public-catalog';
    } else {
      state.catalogLoadWarning = 'No se pudo cargar get_public_catalog_readonly';
    }
    let publicCategories = [];
    if (categoriesResult.status === 'fulfilled') {
      publicCategories = normalizeCatalogCategories(categoriesResult.value);
      if (publicCategories.length) state.categoryCatalogSource = 'get_public_category_order';
    }
    if (!publicCategories.length) {
      publicCategories = categoriesFromProducts(state.localProducts);
      if (publicCategories.length) state.categoryCatalogSource = 'get_public_catalog_readonly';
      else if (categoriesResult.status === 'rejected') state.catalogLoadWarning = [state.catalogLoadWarning, 'get_public_category_order no disponible'].filter(Boolean).join('; ');
    }
    if (adminCategoriesResult.status === 'fulfilled') {
      try {
        state.adminCategoryOptions = normalizeAdminCategoryOptions(adminCategoriesResult.value);
      } catch (error) {
        state.catalogLoadWarning = [state.catalogLoadWarning, String(error?.message || error)].filter(Boolean).join('; ');
      }
    } else {
      state.catalogLoadWarning = [state.catalogLoadWarning, 'admin_get_homepage_category_options no disponible; se conservan las opciones públicas y el ingreso manual'].filter(Boolean).join('; ');
    }
    state.catalogCategories = mergeCatalogCategories(publicCategories, state.adminCategoryOptions);
    if (state.adminCategoryOptions.length) {
      state.categoryCatalogSource = [state.categoryCatalogSource, 'admin_get_homepage_category_options'].filter(Boolean).join(' + ');
    }
    return true;
  }

  async function loadLocalProductSnapshot(sharedProducts) {
    if (Array.isArray(sharedProducts) && sharedProducts.length) {
      state.localProducts = normalizePreviewProducts(sharedProducts);
      state.productCatalogSource = 'local-preview-snapshot';
      state.catalogCategories = categoriesFromProducts(state.localProducts);
      state.categoryCatalogSource = state.catalogCategories.length ? 'local-preview-snapshot' : '';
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
      state.productCatalogSource = 'local-preview-snapshot';
      state.catalogCategories = categoriesFromProducts(state.localProducts);
      state.categoryCatalogSource = state.catalogCategories.length ? 'local-preview-snapshot' : '';
    } catch (error) {
      state.localProducts = [];
      state.productCatalogSource = '';
      state.catalogCategories = [];
      state.categoryCatalogSource = '';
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
    state.adminCategoryOptions = [];
    updateEditorModeMarker();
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
    lastConnectedPreviewSignature = '';
    if (previewSendTimer) {
      window.clearTimeout(previewSendTimer);
      previewSendTimer = 0;
    }
    state.generation += 1;
    state.sessionEpoch += 1;
    state.data = null;
    state.localProducts = [];
    state.catalogCategories = [];
    state.adminCategoryOptions = [];
    state.productCatalogSource = '';
    state.categoryCatalogSource = '';
    state.catalogLoadWarning = '';
    state.remoteDraftRecord = null;
    state.remoteDraftBackupCurrent = false;
    state.remoteDraftBackupPersistent = false;
    state.remoteDraftBackupStorage = '';
    state.remoteDraftPendingRestore = false;
    state.remoteDraftBackupError = '';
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
    assertProductionTarget();
    if (state.saving || state.uploading > 0 || state.loading) {
      setStatus('Espera a que termine el guardado o la carga de imagen antes de recargar.', 'error');
      return;
    }
    if (state.dirty && !discard && !confirmDiscard()) return;
    if (!activeRemoteContext()) throw new Error('La sesión Producción ya no está activa. Inicia sesión nuevamente.');
    const generation = ++state.generation;
    const expectedUser = state.userId;
    state.loading = true;
    state.loaded = false;
    state.serverAuthorized = false;
    updateButtons();
    setStatus('Consultando la configuración con admin_get_homepage_config_v2 en Producción…', 'working');
    try {
      assertProductionTarget();
      const response = await state.client.rpc('admin_get_homepage_config_v2');
      assertProductionTarget();
      if (generation !== state.generation || expectedUser !== state.userId || !activeRemoteContext()) return;
      if (response?.error) throw response.error;
      const config = normalizeRemoteConfig(response?.data);
      state.data = config;
      state.loaded = true;
      state.serverAuthorized = true;
      state.dirty = false;
      state.remoteDraftRecord = readRemoteDraftRecord();
      state.remoteDraftPendingRestore = remoteDraftNeedsRestore(state.remoteDraftRecord);
      const catalogLoaded = await loadRemoteCatalogOptions(generation, expectedUser);
      if (!catalogLoaded) return;
      renderEditors();
      setStatus(`Configuración autorizada por admin_get_homepage_config_v2. Catálogo público Producción: ${state.localProducts.length} productos reales y ${state.catalogCategories.length} categorías disponibles.`, '');
    } catch (error) {
      if (generation !== state.generation) return;
      state.data = null;
      state.loaded = false;
      state.serverAuthorized = false;
      editorContent.replaceChildren(create('div', 'empty-state', `La RPC admin_get_homepage_config_v2 no autorizó o no pudo cargar la configuración. No se consultaron tablas. Detalle: ${String(error?.message || error)}`));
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
      setStatus('Guardar Producción no está disponible desde el modo local.', 'error');
      return;
    }
    if (state.saving || state.loading || state.uploading > 0) {
      setStatus('Espera a que finalice la carga o guardado actual.', 'error');
      return;
    }
    assertProductionTarget();
    if (!state.serverAuthorized || !state.loaded || !activeRemoteContext()) {
      setStatus('El guardado requiere una sesión autenticada que haya superado admin_get_homepage_config_v2.', 'error');
      return;
    }
    if (state.remoteDraftPendingRestore) {
      setStatus('Antes de guardar, elige reaplicar el respaldo anterior o conservar lo cargado y renovar el respaldo.', 'error');
      return;
    }
    if (!state.dirty) {
      setStatus('No hay cambios pendientes para guardar.', 'working');
      return;
    }
    let payload, submitted;
    try {
      payload = buildRemotePayload();
      submitted = normalizeRemoteConfig(payload);
    }
    catch (error) { setStatus(String(error?.message || error), 'error'); return; }
    const generation = state.generation;
    const user = state.userId;
    const epoch = state.sessionEpoch;
    const revision = state.revision;
    state.saving = true;
    updateButtons();
    setStatus('Enviando la portada mediante admin_save_homepage_config y verificando después la lectura…', 'working');
    try {
      assertProductionTarget();
      const saved = await state.client.rpc('admin_save_homepage_config', { p_config: payload });
      assertProductionTarget();
      if (generation !== state.generation || user !== state.userId || epoch !== state.sessionEpoch || !activeRemoteContext()) return;
      if (saved?.error) throw saved.error;
      const savedData = saved?.data;
      if (savedData && typeof savedData === 'object' && savedData.success === false) throw new Error(String(savedData.message || 'El servidor no confirmó el guardado.'));
      let returned;
      try { returned = normalizeRemoteConfig(savedData); }
      catch (error) { throw new Error(`La RPC admin_save_homepage_config devolvió una respuesta inválida: ${String(error?.message || error)}`); }
      if (JSON.stringify(returned) !== JSON.stringify(submitted)) {
        throw new Error('La respuesta de admin_save_homepage_config no coincide con la configuración enviada. Los cambios locales se conservaron.');
      }
      const verified = await state.client.rpc('admin_get_homepage_config_v2');
      assertProductionTarget();
      if (generation !== state.generation || user !== state.userId || epoch !== state.sessionEpoch || !activeRemoteContext()) return;
      if (verified?.error) throw verified.error;
      const persisted = normalizeRemoteConfig(verified?.data);
      if (JSON.stringify(persisted) !== JSON.stringify(submitted)) throw new Error('La lectura posterior no coincide con el borrador enviado. Los cambios locales se conservaron.');
      if (state.revision !== revision) {
        state.dirty = true;
        setStatus('La versión enviada quedó verificada; hay cambios nuevos que todavía no se guardan.', 'working');
        return;
      }
      state.data = persisted;
      state.dirty = false;
      state.remoteDraftPendingRestore = false;
      persistRemoteDraft(true);
      renderEditors();
      setStatus('Portada guardada y verificada mediante RPC administrativas de Producción.', '');
    } catch (error) {
      if (generation === state.generation) {
        const detail = String(error?.message || error);
        const invalidReference = /STORE_?FRONT_HOMEPAGE_SECTION_PRODUCT_REFERENCE_INVALID/i.test(detail);
        const ctaPendingMigration = /STOREFRONT_HOMEPAGE_(CONFIG_INVALID_ROOT|CTA_STYLE_\w+_INVALID)/i.test(detail);
        const guidance = invalidReference
          ? ' La validación de seguridad se mantiene; revisa las referencias marcadas y quita solo la que confirmes obsoleta.'
          : ctaPendingMigration
            ? ` ${CTA_STYLE_SAVE_GUIDANCE} El servidor rechazó el formato o contrato enviado; conserva el borrador y revisa la respuesta de la RPC antes de volver a guardar.`
            : '';
        const backup = state.remoteDraftBackupCurrent && !state.remoteDraftPendingRestore
          ? ' El borrador también quedó respaldado en este navegador.'
          : ' No hay una copia local vigente confirmada; descarga el borrador visible antes de cerrar la página.';
        setStatus(`No se confirmó el guardado: ${detail}${guidance}${backup}. El borrador permanece en pantalla.`, 'error');
      }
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
      updateEditorModeMarker();
      authPanel.hidden = false;
      setStatus('Inicia sesión con la cuenta autorizada de Supabase Producción.', '');
      return;
    }
    const userId = String(session.user.id);
    const userChanged = state.userId !== userId;
    if (state.userId && userChanged) clearRemoteState();
    state.session = session;
    state.userId = userId;
    if (userChanged || state.sessionEpoch === 0) state.sessionEpoch += 1;
    updateEditorModeMarker();
    authPanel.hidden = true;
    editorPanel.hidden = false;
    previewPanel.hidden = false;
    previewCaption.textContent = 'Vista previa de la tienda oficial. Los cambios se publican únicamente al guardar la configuración.';
    previewFrame.title = 'Vista previa conectada Producción';
    previewFrame.onload = () => { lastConnectedPreviewSignature = ''; sendConnectedPreview(); };
    const previewUrl = '/?editor-preview=1';
    if (previewFrame.getAttribute('src') !== previewUrl) previewFrame.src = previewUrl;
    else if (state.loaded) sendConnectedPreview();
    modeNote.hidden = false;
    modeNote.textContent = `Modo Producción · URL fijada a ${EXPECTED_SUPABASE_URL}. Solo RPC administrativas y Storage RLS; no hay lecturas directas de tablas.`;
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
      if (!(blob instanceof Blob) || blob.type !== 'image/webp' || blob.size <= 0) throw new Error('La conversión no produjo un Blob WebP válido.');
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
      setStatus('Los archivos no se suben en preview-local. Usa una URL local o vuelve al modo autenticado Producción.', 'error');
      input.value = '';
      return;
    }
    assertProductionTarget();
    if (!state.serverAuthorized || !state.loaded || !activeRemoteContext()) throw new Error('Primero carga la configuración con una sesión que haya sido autorizada por la RPC administrativa.');
    if (state.saving || state.loading) throw new Error('Espera a que finalice la operación de guardado o carga.');
    if (!window.crypto?.randomUUID) throw new Error('Este navegador no ofrece UUID criptográfico; no se subió ningún archivo.');
    const file = input.files?.[0];
    if (!file) return;
    const collection = input.dataset.uploadCollection;
    const index = Number(input.dataset.uploadIndex);
    const field = input.dataset.uploadField;
    const row = state.data?.[collection]?.[index];
    const isVideo = input.dataset.uploadVideo === 'true';
    if (!row || (isVideo ? collection !== 'banners' || field !== 'video_url' || row.media_type !== 'video' : !['image_url', 'mobile_image_url'].includes(field) || (collection === 'categories' && field !== 'image_url'))) throw new Error('No se encontró el campo de archivo permitido para este banner.');
    const userId = state.userId;
    const sessionGeneration = state.generation;
    const sessionEpoch = state.sessionEpoch;
    const initialValue = String(row[field] || '');
    state.uploading += 1;
    updateButtons();
    setStatus(isVideo ? 'Validando y subiendo video a Storage Producción…' : 'Convirtiendo a WebP y subiendo a Storage Producción con la sesión autenticada…', 'working');
    try {
      assertProductionTarget();
      let blob, extension, contentType;
      if (isVideo) {
        const name = String(file.name || '').toLowerCase();
        extension = name.endsWith('.mp4') ? 'mp4' : name.endsWith('.webm') ? 'webm' : '';
        contentType = extension === 'mp4' ? 'video/mp4' : extension === 'webm' ? 'video/webm' : '';
        if (!extension || file.size <= 0 || file.size > MAX_VIDEO_BYTES) throw new Error('El video debe ser MP4 o WebM y pesar máximo 100 MB.');
        if (file.type && file.type !== contentType) throw new Error('La extensión y el tipo MIME del video no coinciden.');
        const signature = new Uint8Array(await file.slice(0, 12).arrayBuffer());
        const isMp4 = extension === 'mp4' && signature.length >= 8 && String.fromCharCode(...signature.slice(4, 8)) === 'ftyp';
        const isWebm = extension === 'webm' && signature.length >= 4 && signature[0] === 0x1A && signature[1] === 0x45 && signature[2] === 0xDF && signature[3] === 0xA3;
        if (!isMp4 && !isWebm) throw new Error('El archivo no tiene la firma interna esperada de MP4/WebM.');
        blob = file;
      } else {
        blob = await makeWebp(file);
        extension = 'webp';
        contentType = 'image/webp';
      }
      if (sessionGeneration !== state.generation || userId !== state.userId || sessionEpoch !== state.sessionEpoch || !activeRemoteContext()) throw new Error('La sesión cambió durante la preparación; se canceló la carga.');
      assertProductionTarget();
      const objectPath = `homepage/${userId}/${window.crypto.randomUUID()}.${extension}`;
      const storageBucket = isVideo ? VIDEO_STORAGE_BUCKET : STORAGE_BUCKET;
      const storage = state.client.storage.from(storageBucket);
      const uploaded = await storage.upload(objectPath, blob, { upsert: false, contentType, cacheControl: '3600' });
      assertProductionTarget();
      if (sessionGeneration !== state.generation || userId !== state.userId || sessionEpoch !== state.sessionEpoch || !activeRemoteContext()) throw new Error('La sesión cambió durante la carga. El objeto ya recibido no se elimina automáticamente.');
      if (!uploaded || uploaded.error) throw uploaded?.error || new Error('Storage no devolvió confirmación de la carga.');
      if (String(row[field] || '') !== initialValue) throw new Error('La URL se editó mientras se subía el archivo. El archivo quedó sin asociar; no se eliminará automáticamente.');
      const result = storage.getPublicUrl(objectPath);
      const publicUrl = httpsUrl(result?.data?.publicUrl);
      const publicPath = new URL(publicUrl || 'https://invalid.example').pathname;
      if (!publicUrl || new URL(publicUrl).origin !== EXPECTED_SUPABASE_URL || !publicPath.includes(`/storage/v1/object/public/${storageBucket}/homepage/${userId}/`) || (isVideo && !safeVideoUrl(publicUrl))) throw new Error('Storage no devolvió una URL pública del archivo en el bucket Producción esperado.');
      row[field] = publicUrl;
      markDirty();
      renderEditors();
      setStatus(isVideo ? 'Video subido a homepage-media. Guarda la configuración para publicarlo en la portada.' : 'Imagen WebP subida a product-images. Guarda la configuración con la RPC para asociar la URL.', '');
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
    const id = window.crypto.randomUUID();
    state.data.banners.push({ id, title: '', subtitle: '', image_url: '', mobile_image_url: '', media_type: 'image', video_url: '', alt_text: '', button_label: '', link_type: 'none', link_product_id: null, link_category_id: null, link_section_key: null, external_url: '', sort_order: state.data.banners.length, active: false });
    state.data.presentation ||= {};
    state.data.presentation[id] = normalizePresentation(null, [{id}])[id];
    markDirty();
    renderEditors();
  }

  function newCategory(existingCategory = null) {
    if (state.data.categories.length >= 1000) return setStatus('El editor admite hasta 1000 categorías destacadas.', 'error');
    const possibleId = String(existingCategory?.category_id || '').trim();
    const categoryId = CATEGORY_ID_RE.test(possibleId) && BigInt(possibleId) <= MAX_CATEGORY_ID ? possibleId : '';
    if (possibleId && !categoryId) return setStatus('La categoría seleccionada no tiene un ID numérico válido; no se agregó.', 'error');
    state.data.categories.push({
      category_id: categoryId, display_name: String(existingCategory?.name || ''),
      image_url: '', alt_text: '', is_featured: false,
      sort_order: state.data.categories.length, active: false
    });
    markDirty();
    renderEditors();
  }

  function parseProductIds(value) {
    return Array.isArray(value) ? value.map(String) : String(value || '').split(/[\s,;]+/).map(item => item.trim()).filter(Boolean);
  }

  function removeStaleSectionProduct(index, productId) {
    const row = state.data?.sections?.[index];
    const id = String(productId || '');
    if (state.localMode || state.productCatalogSource !== 'production-public-catalog'
        || !row || !UUID_RE.test(id) || !Array.isArray(row.product_ids) || !row.product_ids.includes(id)
        || state.localProducts.some(product => String(product.id).toLowerCase() === id.toLowerCase())) return false;
    if (!window.confirm(`¿Quitar únicamente la referencia ${id} de ${SECTION_LABELS[row.key] || row.key}? Solo se quitará del borrador; Producción no cambiará hasta que pulses Guardar.`)) return false;
    row.product_ids = row.product_ids.filter(value => value !== id);
    if (row.compare_prices && Object.hasOwn(row.compare_prices, id)) delete row.compare_prices[id];
    markDirty();
    renderEditors();
    setStatus(`Se quitó ${id} únicamente del borrador de ${SECTION_LABELS[row.key] || row.key}. Revisa los demás cambios; nada se envió a Producción.`, 'working');
    return true;
  }

  function refreshDependentBannerCard(input) {
    const collection = input.dataset.collection;
    const field = input.dataset.field;
    if (collection !== 'banners' || !['media_type', 'link_type'].includes(field)) return;
    const index = Number(input.dataset.index);
    const row = state.data?.banners?.[index];
    const currentCard = input.closest('article.editor-card');
    if (!row || !currentCard) return;
    const replacement = bannerCard(row, index, state.data.banners.length);
    currentCard.replaceWith(replacement);
    const nextControl = [...replacement.querySelectorAll('[data-field]')].find(control =>
      control.dataset.collection === collection
      && control.dataset.index === String(index)
      && control.dataset.field === field
    );
    nextControl?.focus({ preventScroll: true });
  }

  function refreshSectionComparePrices(input) {
    if (input.dataset.collection !== 'sections' || input.dataset.field !== 'product_ids') return;
    const index = Number(input.dataset.index);
    const row = state.data?.sections?.[index];
    const currentCard = input.closest('article.editor-card');
    if (!row || !currentCard || !['promotions', 'discounts'].includes(row.key)) return;

    // Keep the native multiple select mounted; only refresh its dependent price fields.
    const currentPanel = currentCard.querySelector('.discount-prices-editor');
    const nextPanel = comparePricesControl(row, index);
    if (currentPanel && nextPanel) currentPanel.replaceWith(nextPanel);
    else if (currentPanel) currentPanel.remove();
    else if (nextPanel) currentCard.append(nextPanel);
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
    else if (collection === 'ticker') {
      state.data.ticker ||= { enabled: true, messages: [] };
      if (input.dataset.field === 'enabled') state.data.ticker.enabled = value === true;
      else if (input.dataset.field === 'message' && Number.isInteger(index) && index >= 0 && index < state.data.ticker.messages.length) state.data.ticker.messages[index] = String(value);
    } else if (collection === 'labels') {
      state.data.labels ||= { ...LABEL_DEFAULTS };
      state.data.labels[input.dataset.field] = value;
    } else if (collection === 'cta_style') {
      if (!setCtaStyleField(input.dataset.field, value, input)) return;
    } else if (collection === 'presentation') {
      const banner = state.data?.banners?.[index];
      const [device, prop] = String(input.dataset.field || '').split('.');
      if (!banner || !['desktop','mobile'].includes(device) || !['aspect_ratio','object_fit','object_position'].includes(prop)) return;
      state.data.presentation ||= normalizePresentation(null, state.data.banners);
      state.data.presentation[banner.id][device][prop] = value;
    } else {
      const row = state.data?.[collection]?.[index];
      if (!row) return;
      if (collection === 'sections' && input.dataset.field === 'product_ids') {
        row.product_ids = parseProductIds(value);
        row.compare_prices ||= {};
        for (const productId of Object.keys(row.compare_prices)) if (!row.product_ids.includes(productId)) delete row.compare_prices[productId];
      } else if (collection === 'sections' && String(input.dataset.field || '').startsWith('compare_prices:')) {
        const productId = String(input.dataset.field).slice('compare_prices:'.length);
        if (!UUID_RE.test(productId)) return;
        row.compare_prices ||= {};
        if (value === '') delete row.compare_prices[productId];
        else row.compare_prices[productId] = value;
      } else if (collection === 'categories' && input.dataset.field === 'show_name') {
        if (value === true) {
          if (row.display_name === HIDDEN_CATEGORY_LABEL_SENTINEL || !String(row.display_name ?? '').trim()) {
            const catalogCategory = [...(state.catalogCategories || []), ...(state.adminCategoryOptions || [])]
              .find(category => String(category?.category_id ?? '') === String(row.category_id ?? ''));
            row.display_name = String(catalogCategory?.name ?? catalogCategory?.category_name ?? '').trim();
          }
        } else row.display_name = HIDDEN_CATEGORY_LABEL_SENTINEL;
        const card = input.closest('article.editor-card');
        const nameInput = card?.querySelector('[data-collection="categories"][data-field="display_name"]');
        if (nameInput) { nameInput.disabled = value !== true; nameInput.value = value === true && row.display_name !== HIDDEN_CATEGORY_LABEL_SENTINEL ? String(row.display_name ?? '') : ''; }
      } else if (collection === 'categories' && input.dataset.field === 'display_name') {
        row.display_name = String(value ?? '');
        const toggle = input.closest('article.editor-card')?.querySelector('[data-collection="categories"][data-field="show_name"]');
        if (toggle) toggle.checked = row.display_name.trim().length > 0 && row.display_name !== HIDDEN_CATEGORY_LABEL_SENTINEL;
      } else row[input.dataset.field] = value;
      if (collection === 'banners' && input.dataset.field === 'media_type' && value === 'image') row.video_url = '';
      if (collection === 'banners' && input.dataset.field === 'link_type') {
        if (value !== 'product') row.link_product_id = null;
        if (value !== 'category') row.link_category_id = null;
        if (value !== 'section') row.link_section_key = null;
        if (value !== 'url') row.external_url = '';
      }
    }
    markDirty();
    refreshDependentBannerCard(input);
    refreshSectionComparePrices(input);
  }

  function handleEditorClick(event) {
    const button = event.target.closest('button[data-action]');
    if (!button || button.disabled) return;
    const action = button.dataset.action;
    const collection = button.dataset.collection;
    const index = Number(button.dataset.index);
    if (action === 'download-remote-draft') return downloadRemoteDraft();
    if (action === 'download-saved-remote-draft') return downloadRemoteDraft(state.remoteDraftRecord);
    if (action === 'restore-remote-draft') return restoreRemoteDraft();
    if (action === 'keep-loaded-config-replace-draft') return keepLoadedConfigAndReplaceRemoteDraft();
    if (action === 'remove-stale-section-product') return removeStaleSectionProduct(index, button.dataset.productId);
    if (action === 'add-ticker-message') {
      state.data.ticker ||= { enabled: true, messages: [] };
      if (state.data.ticker.messages.length >= 10) return setStatus('La franja admite hasta 10 mensajes.', 'error');
      state.data.ticker.messages.push('Nuevo mensaje');
      markDirty();
      renderEditors();
      return;
    }
    if (action === 'move-ticker-up' || action === 'move-ticker-down') {
      const messages = state.data?.ticker?.messages;
      if (!Array.isArray(messages) || !Number.isInteger(index)) return;
      const next = index + (action === 'move-ticker-up' ? -1 : 1);
      if (next < 0 || next >= messages.length) return;
      [messages[index], messages[next]] = [messages[next], messages[index]];
      markDirty();
      renderEditors();
      return;
    }
    if (action === 'remove-ticker-message') {
      const ticker = state.data?.ticker;
      if (!ticker || !Array.isArray(ticker.messages) || !Number.isInteger(index)) return;
      if (ticker.enabled === true && ticker.messages.length <= 1) return setStatus('Para eliminar el último mensaje, desactiva primero la franja animada.', 'error');
      ticker.messages.splice(index, 1);
      markDirty();
      renderEditors();
      return;
    }
    if (action === 'add-banner') return newBanner();
    if (action === 'add-category') return newCategory();
    if (action === 'add-category-selected') {
      const selector = editorContent.querySelector('[data-category-add-select]');
      const selected = selector && selector.value !== '' ? state.catalogCategories[Number(selector.value)] : null;
      if (!selected) return setStatus(state.localMode ? 'Selecciona primero una categoría de muestra local.' : 'Selecciona primero una categoría real del catálogo Producción.', 'working');
      return newCategory(selected);
    }
    if (action === 'move-up') return moveRow(collection, index, -1);
    if (action === 'move-down') return moveRow(collection, index, 1);
    if (action === 'remove-row') {
      if (!['banners', 'categories'].includes(collection) || !state.data[collection]?.[index]) return;
      const target = state.data[collection][index];
      const kind = collection === 'banners' ? 'banner' : 'colección';
      const label = String(collection === 'banners' ? target.title : target.display_name || target.category_name || '').trim();
      const description = label ? `“${label}”` : `esta ${kind}`;
      if (!window.confirm(`¿Quitar ${description} de la portada? El cambio solo se aplicará cuando pulses Guardar.`)) return;
      const removed = state.data[collection].splice(index, 1)[0];
      if (collection === 'banners' && state.data.presentation) delete state.data.presentation[removed.id];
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
      setStatus(`No se subió el archivo: ${String(error?.message || error)}. Las políticas Storage/RLS deben autorizar la inserción.`, 'error');
    }
  }

  function bindEvents() {
    $('login-form').addEventListener('submit', async event => {
      event.preventDefault();
      if (state.localMode) return setStatus('El modo preview-local no admite inicio de sesión.', 'error');
      try {
        assertProductionTarget();
        if (!state.client) throw new Error('Cliente Producción no inicializado.');
        const email = $('login-email').value.trim();
        const password = $('login-password').value;
        setStatus('Autenticando exclusivamente contra Supabase Producción…', 'working');
        const { data, error } = await state.client.auth.signInWithPassword({ email, password });
        assertProductionTarget();
        if (error) throw error;
        await syncSession(data.session);
        $('login-password').value = '';
      } catch (error) {
        setStatus(`No se inició sesión en Producción: ${String(error?.message || error)}`, 'error');
      }
    });
    // Text fields update the preview once when the field is committed (change/blur),
    // not on every keystroke. This prevents rebuilding hero media while typing.
    editorContent.addEventListener('change', event => {
      if (event.target.matches('input[type="file"][data-upload-collection]')) void handleUploadChange(event);
      else handleEditorInput(event);
    });
    // El selector de color se previsualiza en vivo mientras se arrastra; el
    // campo HEX solo se aplica al confirmar (change) y si es válido.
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
      if (blockLogoutWithoutDraftBackup()) return;
      try {
        assertProductionTarget();
        await state.client.auth.signOut({ scope: 'local' });
      } catch (error) {
        setStatus(`No se pudo cerrar la sesión Producción: ${String(error?.message || error)}`, 'error');
      }
    });
    window.addEventListener('beforeunload', event => {
      if (!state.dirty) return;
      event.preventDefault();
      event.returnValue = '';
    });
  }

  async function bootRemote() {
    if (!isProductionTarget()) {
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
      assertProductionTarget();
      state.client = window.supabase.createClient(pageUrl, publicAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'sb-hnlbbtnfmbnbkcgegufa-auth-token' }
      });
      assertProductionTarget();
      state.client.auth.onAuthStateChange((_event, session) => {
        window.setTimeout(() => { void syncSession(session).catch(error => setStatus(String(error?.message || error), 'error')); }, 0);
      });
      const { data, error } = await state.client.auth.getSession();
      assertProductionTarget();
      if (error) throw error;
      await syncSession(data?.session || null);
    } catch (error) {
      authPanel.hidden = false;
      setStatus(`No se pudo preparar la sesión Producción. No se hizo fallback a otro proyecto: ${String(error?.message || error)}`, 'error');
    }
  }

  bindEvents();
  if (requestedLocalPreview && !previewBuildMarked) {
    authPanel.hidden = true;
    editorPanel.hidden = true;
    setStatus('Vista local deshabilitada en Producción. No se creó cliente ni sesión local.', 'error');
    return;
  }
  if (localPreview) {
    void bootLocalPreview();
  } else {
    void bootRemote();
  }
})();
