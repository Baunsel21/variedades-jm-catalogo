(function attachSirevyaLiveCatalogAdapter(global) {
  'use strict';
  if (!global || global.SirevyaLiveCatalogAdapter) return;

  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const first = (...values) => values.find(value => value !== null && value !== undefined && value !== '');
  const number = value => {
    if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
    if (typeof value !== 'string') return null;
    let normalized = value.trim().replace(/[^\d.,-]/g, '');
    if (!normalized || normalized.startsWith('-') || !/^[\d.,]+$/.test(normalized)) return null;
    const lastDot = normalized.lastIndexOf('.');
    const lastComma = normalized.lastIndexOf(',');
    const decimalSeparator = Math.max(lastDot, lastComma);
    const trailingDigits = decimalSeparator >= 0 ? normalized.length - decimalSeparator - 1 : 0;
    const hasBothSeparators = lastDot >= 0 && lastComma >= 0;
    if (hasBothSeparators) {
      const thousandsSeparator = lastDot > lastComma ? ',' : '.';
      normalized = normalized.split(thousandsSeparator).join('');
      const decimal = Math.max(normalized.lastIndexOf('.'), normalized.lastIndexOf(','));
      normalized = decimal >= 0 && normalized.length - decimal - 1 <= 2
        ? normalized.slice(0, decimal).replace(/[.,]/g, '') + '.' + normalized.slice(decimal + 1)
        : normalized.replace(/[.,]/g, '');
    } else if (trailingDigits > 0 && trailingDigits <= 2) {
      normalized = normalized.replace(/[.,]/g, '.');
      const decimal = normalized.lastIndexOf('.');
      normalized = normalized.slice(0, decimal).replace(/\./g, '') + normalized.slice(decimal);
    } else {
      normalized = normalized.replace(/[.,]/g, '');
    }
    if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  };
  const safeImage = value => {
    const url = clean(value);
    if (!url || url.startsWith('//') || /[\\\u0000-\u001f]/.test(url)) return '';
    if (/^https:\/\//i.test(url)) {
      try {
        const parsed = new URL(url);
        return parsed.protocol === 'https:' && parsed.hostname && !parsed.username && !parsed.password ? parsed.href : '';
      } catch (_) { return ''; }
    }
    if (/^data:image\/(?:png|jpe?g|webp|avif|gif);base64,/i.test(url)) return url;
    if (/^(?:\.?\.?\/|assets\/|storage\/)/i.test(url) && !/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
    return '';
  };
  const imageCandidates = product => {
    const raw = [product.image_url, product.image_path, product.main_image, product.photo_url,
      product.cover_image, product.image, product.images, product.gallery, product.product_images];
    const found = [];
    const visit = value => {
      if (typeof value === 'string') {
        const text = clean(value);
        if (!text) return;
        if ((text[0] === '[' || text[0] === '{') && text.length < 100000) {
          try { visit(JSON.parse(text)); return; } catch (_) {}
        }
        const accepted = safeImage(text);
        if (accepted) found.push(accepted);
      } else if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(first(value.url, value.image_url, value.image_path, value.path, value.src));
    };
    raw.forEach(visit);
    return [...new Set(found)];
  };
  function normalizeProduct(product, index = 0) {
    if (!product || typeof product !== 'object') return null;
    const id = clean(first(product.id, product.product_id, product.uuid, product.reference, product.sku));
    const name = clean(first(product.name, product.product_name, product.title));
    const categoryValue = first(product.category_name, product.category?.name, product.category, product.category_id);
    const category = clean(typeof categoryValue === 'object' ? first(categoryValue.name, categoryValue.title, categoryValue.slug) : categoryValue);
    const regular = number(first(product.price, product.regular_price, product.base_price));
    const sale = number(first(product.sale_price, product.offer_price, product.promo_price, product.discounted_price));
    const price = sale !== null && sale > 0 ? sale : regular;
    const stockRaw = first(product.availableQuantity, product.available_stock, product.quantity, product.stock);
    const stock = stockRaw === undefined ? null : number(stockRaw);
    const images = imageCandidates(product);
    return Object.freeze({
      id: id || 'unidentified-' + index,
      name: name || 'Producto sin nombre',
      category: category || 'Sin categoría',
      price,
      regularPrice: regular,
      isOnSale: price !== null && regular !== null && price < regular,
      image: images[0] || '',
      images: Object.freeze(images),
      stock,
      stockKnown: stock !== null,
      sourceIndex: index
    });
  }
  function mapProducts(products) {
    return (Array.isArray(products) ? products : [])
      .map(normalizeProduct)
      .filter(Boolean);
  }
  function filterProducts(products, filters = {}) {
    const query = clean(filters.query).toLocaleLowerCase('es-CO');
    const category = clean(filters.category).toLocaleLowerCase('es-CO');
    const min = filters.minPrice === '' || filters.minPrice == null ? null : number(filters.minPrice);
    const max = filters.maxPrice === '' || filters.maxPrice == null ? null : number(filters.maxPrice);
    const favorites = filters.favorites instanceof Set ? filters.favorites : new Set(filters.favorites || []);
    return (Array.isArray(products) ? products : []).filter(item => {
      if (!item || typeof item !== 'object') return false;
      if (query && !(item.name + ' ' + item.category).toLocaleLowerCase('es-CO').includes(query)) return false;
      if (category && item.category.toLocaleLowerCase('es-CO') !== category) return false;
      if (min !== null && (item.price === null || item.price < min)) return false;
      if (max !== null && (item.price === null || item.price > max)) return false;
      if (filters.favoritesOnly === true && !favorites.has(item.id)) return false;
      if (filters.inStockOnly === true && (item.stockKnown !== true || item.stock <= 0)) return false;
      return true;
    });
  }
  function formatCOP(value) {
    const amount = number(value);
    if (amount === null) return 'Consultar';
    return '$' + new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(amount);
  }
  const api = Object.freeze({ normalizeProduct, mapProducts, filterProducts, formatCOP, safeImage });
  global.SirevyaLiveCatalogAdapter = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
