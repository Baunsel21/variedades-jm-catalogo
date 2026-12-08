(function attachSirevyaStorefrontLiveCatalogAdapter(global) {
  'use strict';

  if (!global || global.SirevyaStorefrontLiveCatalogAdapter) return;

  // Selective PR #171 port: its first-value helper is retained for bounded
  // compatibility aliases. Its lossy normalized product shape, guessed
  // category/name/price fallbacks, and standalone renderer are deliberately
  // not imported into the existing commercial storefront.
  const first = (...values) => values.find(value => value !== null && value !== undefined && value !== '');

  // The public Sandbox RPC currently exposes products with these canonical
  // database columns. The aliases below are compatibility-only: canonical
  // values always win, and every unrecognized field remains on the row.
  const ALIASES = Object.freeze({
    id: ['product_id'],
    code: ['product_code', 'sku'],
    name: ['product_name'],
    category: ['category_name'],
    quantity: ['stock_quantity'],
    sale_price: ['price'],
    image_url: ['image'],
    description: ['product_description']
  });

  function hasValue(value) {
    return value !== undefined && value !== null;
  }

  function adaptProduct(row) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
    // get_public_catalog is the public/active boundary. If an upstream RPC
    // includes an explicit inactive marker, do not reintroduce that record.
    if (row.active === false || row.is_active === false) return null;

    const product = { ...row };
    for (const [canonical, aliases] of Object.entries(ALIASES)) {
      if (hasValue(row[canonical])) continue;
      const value = first(...aliases.map(alias => row[alias]));
      if (value !== undefined) product[canonical] = value;
    }

    // These are authoritative Sandbox schema properties. In particular,
    // promo_enabled/promo_price/promo_starts_at/promo_ends_at are deliberately
    // not recalculated, renamed, clamped, or replaced by a client-side price.
    // The existing commercial RPC remains responsible for current promotions.
    return product;
  }

  function adaptRows(rows) {
    if (!Array.isArray(rows)) {
      throw new TypeError('get_public_catalog must return an array of public products.');
    }
    return rows.map(adaptProduct).filter(Boolean);
  }

  const api = Object.freeze({
    adaptProduct,
    adaptRows,
    // Compatibility names from the PR adapter; semantics stay lossless.
    normalizeProduct: adaptProduct,
    mapProducts: adaptRows,
    source: 'get_public_catalog',
    canonicalFields: Object.freeze([
      'id', 'code', 'name', 'category', 'quantity', 'sale_price', 'colors', 'sizes',
      'variants', 'image_url', 'description', 'size_guide', 'size_guide_image',
      'promo_enabled', 'promo_price', 'promo_starts_at', 'promo_ends_at'
    ])
  });
  global.SirevyaLiveCatalogAdapter = api;
  global.SirevyaStorefrontLiveCatalogAdapter = api;
})(typeof window !== 'undefined' ? window : globalThis);
