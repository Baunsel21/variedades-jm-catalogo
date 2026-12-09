(() => {
  'use strict';
  const syntheticQa = window.__SIREVYA_SYNTHETIC_QA === true;
  const editorialDesign = syntheticQa && window.__SIREVYA_EDITORIAL_DESIGN === true;
  const STORAGE_KEY = editorialDesign ? 'sirevya-editorial-design-homepage-v1' : syntheticQa ? 'sirevya-synthetic-qa-homepage-v1' : 'sirevya-homepage-preview-v1';
  const nativeFetch = window.fetch.bind(window);
  const rowsPromise = nativeFetch(syntheticQa ? '/sandbox/qa/catalog.json' : '/preview-catalog.json', { cache: 'no-store' }).then(response => {
    if (!response.ok) throw new Error('No se pudo cargar la instantánea pública local.');
    return response.json();
  }).then(rows => {
    if (!syntheticQa) return rows;
    // Only the dedicated local QA route enables this mode. Never seed remote catalog data.
    const absolute = value => value ? new URL(value, location.origin).href : '';
    if (editorialDesign) {
      const collections = {
        'PRUEBA VARIANTES': ['CORSETS', 'Corset rubí', 'corsets'],
        'PRUEBA SELECCIÓN': ['LENCERÍA', 'Conjunto rubí', 'lingerie'],
        'PRUEBA PROMOCIÓN': ['BODYS', 'Body editorial', 'bodys']
      };
      rows = rows.map((row, index) => {
        const [category, name, photo] = collections[row.category];
        const imageUrl = `/assets/editorial/sirevya-collection-${photo}.webp`;
        return { ...row, category, name: `${name}${index > 2 ? ' · selección' : ''} — muestra`,
          image_url: imageUrl, image_paths: [imageUrl],
          variants: row.variants.map(variant => ({ ...variant, image_path: imageUrl })) };
      });
    }
    return rows.map(row => ({ ...row, image_url: absolute(row.image_url),
      image_paths: (row.image_paths || []).map(absolute),
      variants: (row.variants || []).map(variant => ({ ...variant, image_path: absolute(variant.image_path) })) }));
  });
  const categoryLabel = name => ({ CORSET: 'Corsets', CAMISONES: 'Camisones', CINTURILLA: 'Cinturillas', 'CADENA DE CUERPO': 'Cadenas de cuerpo' })[name] || name;
  const image = row => syntheticQa || /^https:\/\//.test(row.image_url || '') ? row.image_url : 'https://sirevya-images.variedadesjm99.workers.dev/' + String(row.image_url || '').split('/').map(encodeURIComponent).join('/');
  function defaults(rows) {
    const categories = editorialDesign ? ['CORSETS', 'LENCERÍA', 'BODYS']
      : [...new Set(rows.map(row => row.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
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
    const sectionSize = syntheticQa ? 2 : 6;
    const sections = keys.map((key, index) => ({ key, title: titles[index], active: true, sort_order: index, layout: 'rail', product_limit: sectionSize, show_view_more: true, product_ids: selected.slice(index * sectionSize, index * sectionSize + sectionSize).map(row => row.id) }));
    sections.push({ key: 'favorites', title: '', active: false, sort_order: 99, layout: 'rail', product_limit: 8, show_view_more: false, product_ids: [] });
    const heroPath = editorialDesign ? '/assets/editorial/sirevya-hero-editorial.webp' : '/assets/sirevya-home-hero.webp';
    const hero = syntheticQa ? new URL(heroPath, location.origin).href : heroPath;
    const id = 'dec09202-6120-4000-8000-000000000001';
    const presentation = editorialDesign ? { [id]: {
      desktop: { aspect_ratio: 'landscape', object_fit: 'contain', object_position: '85% 50%' },
      mobile: { aspect_ratio: 'portrait', object_fit: 'cover', object_position: '65% 50%' }
    } } : {};
    return { version: 1, slide_interval_ms: 7000, banners: [{ id, title: editorialDesign ? 'Elegancia que se siente.' : 'Siéntete increíble.', subtitle: editorialDesign ? 'Corsets, lencería y bodys. Diseñados para acompañar tu estilo.' : 'Lencería, corsets y detalles para expresar tu estilo.', image_url: hero, mobile_image_url: hero, media_type: 'image', video_url: '', alt_text: 'Modelo adulta con corset rubí opaco y pantalón vino en estudio editorial', button_label: 'Descubre la colección', link_type: 'catalog', link_product_id: null, link_category_id: null, link_section_key: null, external_url: '', sort_order: 0, active: true }], categories: featured, sections, presentation };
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
      if (syntheticQa && name === 'get_public_catalog_multifotos') return { data: rows.map(row => ({ id: row.id, image_paths: row.image_paths })), error: null };
      if (syntheticQa && name === 'get_public_product_commercial_attributes') return { data: rows.map(row => ({
        id: row.id, is_featured: true, is_new: true, promo_price: row.promo_price || null,
        // Only the fictional design fixture has an always-current promotion window.
        // The connected Sandbox continues to use its real commercial RPC unchanged.
        promo_starts_at: editorialDesign && row.promo_price ? '2020-01-01T00:00:00Z' : null,
        promo_ends_at: editorialDesign && row.promo_price ? '2099-12-31T23:59:59Z' : null, last_units_threshold: 3,
        available_stock: row.variants.length ? row.variants.reduce((sum, variant) => sum + variant.stock, 0) : row.quantity,
        available_variants: row.variants.length ? row.variants.map(variant => ({ color: variant.color, size: variant.size, available_stock: variant.stock })) : null,
        stock_reliable: true
      })), error: null };
      if (name === 'get_public_category_order') return { data: [...new Set(rows.map(row => row.category))].map((name, index) => ({ name, sort_order: 100 + index })), error: null };
      if (name === 'get_public_storefront_coupon_settings') return { data: [{ success: true, coupons_enabled: false }], error: null };
      // Fictional read-only settings exist only in the isolated QA/design copies.
      // Their checkout submit handlers are independently guarded by the builder.
      if (syntheticQa && name === 'get_public_storefront_cod_settings') return { data: [{ enabled: true, allowed_cities: ['cali', '__other__'] }], error: null };
      if (syntheticQa && name === 'get_public_storefront_shipping_settings') return { data: [{ success: true, national_shipping_cost: 15000, free_shipping_threshold: 130000, free_shipping_in_cali: true, destination_rules: [] }], error: null };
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
