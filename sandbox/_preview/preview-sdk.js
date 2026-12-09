(() => {
  'use strict';
  const STORAGE_KEY = 'sirevya-homepage-preview-v1';
  const nativeFetch = window.fetch.bind(window);
  const rowsPromise = nativeFetch('/preview-catalog.json', { cache: 'no-store' }).then(response => {
    if (!response.ok) throw new Error('No se pudo cargar la instantánea pública local.');
    return response.json();
  });
  const categoryLabel = name => ({ CORSET: 'Corsets', CAMISONES: 'Camisones', CINTURILLA: 'Cinturillas', 'CADENA DE CUERPO': 'Cadenas de cuerpo' })[name] || name;
  const image = row => /^https:\/\//.test(row.image_url || '') ? row.image_url : 'https://sirevya-images.variedadesjm99.workers.dev/' + String(row.image_url || '').split('/').map(encodeURIComponent).join('/');
  function defaults(rows) {
    const categories = [...new Set(rows.map(row => row.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    const featured = categories.map((name, index) => {
      const row = rows.find(item => item.category === name && Number(item.quantity) > 0 && item.image_url);
      return { category_id: String(index + 1), category_name: name, display_name: categoryLabel(name), image_url: row ? image(row) : '', alt_text: categoryLabel(name), is_featured: true, sort_order: index, active: Boolean(row) };
    });
    const available = rows.filter(row => Number(row.quantity) > 0 && row.image_url);
    const selected = [];
    for (let offset = 0; offset < available.length; offset++) {
      const category = categories[offset % categories.length];
      const candidate = available.find(row => row.category === category && !selected.includes(row));
      if (candidate) selected.push(candidate);
    }
    const keys = ['best_sellers', 'promotions', 'special_offers'];
    const titles = ['Más vendidos', 'Promociones', 'Ofertas especiales'];
    const sections = keys.map((key, index) => ({ key, title: titles[index], active: true, sort_order: index, layout: 'rail', product_limit: 6, show_view_more: true, product_ids: selected.slice(index * 6, index * 6 + 6).map(row => row.id) }));
    sections.push({ key: 'favorites', title: '', active: false, sort_order: 99, layout: 'rail', product_limit: 8, show_view_more: false, product_ids: [] });
    return { version: 1, slide_interval_ms: 7000, banners: [{ id: 'dec09202-6120-4000-8000-000000000001', title: 'Siéntete increíble.', subtitle: 'Lencería, corsets y detalles para expresar tu estilo.', image_url: '/assets/sirevya-home-hero.webp', mobile_image_url: '/assets/sirevya-home-hero.webp', media_type: 'image', video_url: '', alt_text: 'Colección Sirevya en rubí y rosa blush', button_label: 'Descubre la colección', link_type: 'catalog', link_product_id: null, link_category_id: null, link_section_key: null, external_url: '', sort_order: 0, active: true }], categories: featured, sections };
  }
  const configPromise = rowsPromise.then(rows => {
    window.__SIREVYA_PREVIEW_PRODUCTS = rows;
    window.__SIREVYA_PREVIEW_DEFAULT_CONFIG = defaults(rows);
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (_) {}
    const config = saved && saved.version === 1 ? saved : window.__SIREVYA_PREVIEW_DEFAULT_CONFIG;
    window.__SIREVYA_HOMEPAGE_PREVIEW_CONFIG = config;
    window.dispatchEvent(new Event('sirevya:preview-config-ready'));
    return config;
  });
  const denied = () => ({ data: null, error: { code: 'PREVIEW_WRITE_DISABLED', message: 'Revisión local: no se envían escrituras, pedidos ni pagos a ningún servidor.' } });
  class LocalQuery {
    constructor(promise) { this.promise = promise; this.start = null; this.end = null; }
    range(start, end) { this.start = start; this.end = end; return this; }
    limit(count) { this.start = 0; this.end = count - 1; return this; }
    abortSignal() { return this; }
    select() { return this; }
    order() { return this; }
    eq() { return this; }
    in() { return this; }
    single() { return this; }
    maybeSingle() { return this; }
    then(resolve, reject) { return this.promise.then(result => {
      if (this.start !== null && Array.isArray(result.data)) return { ...result, data: result.data.slice(this.start, this.end + 1) };
      return result;
    }).then(resolve, reject); }
  }
  function rpc(name) {
    if (!/^get_public_|^get_online_payment_status$/.test(name)) return new LocalQuery(Promise.resolve(denied()));
    const promise = (async () => {
      const rows = await rowsPromise;
      if (name === 'get_public_catalog') return { data: rows, error: null };
      if (name === 'get_public_homepage_config') return { data: await configPromise, error: null };
      if (name === 'get_public_category_order') return { data: [...new Set(rows.map(row => row.category))].map((name, index) => ({ name, sort_order: 100 + index })), error: null };
      if (name === 'get_public_storefront_coupon_settings') return { data: [{ success: true, coupons_enabled: false }], error: null };
      if (/online_payment|payment_enabled/.test(name)) return { data: [{ online_payment_enabled: false, enabled: false }], error: null };
      if (/promotion|combo/.test(name)) return { data: [], error: null };
      return { data: [], error: null };
    })();
    return new LocalQuery(promise);
  }
  const channel = { on() { return this; }, subscribe() { return this; }, unsubscribe() {} };
  window.supabase = { createClient() { return {
    rpc, from() { return { select() { return new LocalQuery(Promise.resolve(denied())); }, insert: denied, update: denied, delete: denied }; },
    channel() { return Object.create(channel); }, removeChannel() { return Promise.resolve(); },
    auth: { getSession: async () => ({ data: { session: null }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    functions: { invoke: async () => denied() }, storage: { from: () => ({ upload: async () => denied(), remove: async () => denied() }) }
  }; } };
  // Read-only defense in depth: all cross-origin fetch transport is disabled for the local storefront.
  window.fetch = (input, options) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (url.origin !== location.origin) return Promise.reject(new Error('Revisión local: solicitudes externas deshabilitadas.'));
    return nativeFetch(input, options);
  };
  window.__SIREVYA_PREVIEW_DATA_READY = configPromise;
})();
