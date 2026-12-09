(function attachSirevyaCommercialCatalog(global) {
  'use strict';

  if (!global || global.SirevyaCommercialCatalog) return;

  const nonCommercialProductCodes = new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002']);

  function isCommercialProduct(product) {
    if (!product || typeof product !== 'object' || Array.isArray(product)) return false;
    const code = String(product.code ?? product.product_code ?? product.sku ?? '').trim().toUpperCase();
    return !nonCommercialProductCodes.has(code);
  }

  function products(rows) {
    return Array.isArray(rows) ? rows.filter(isCommercialProduct) : [];
  }

  function categories(rows) {
    const unique = new Map();
    products(rows).forEach((product) => {
      const name = String(product.category ?? product.category_name ?? '').trim();
      if (!name) return;
      const key = name.normalize('NFC').toLocaleLowerCase('es-CO');
      if (!unique.has(key)) unique.set(key, name);
    });
    return [...unique.values()];
  }

  global.SirevyaCommercialCatalog = Object.freeze({
    nonCommercialProductCodes,
    isCommercialProduct,
    products,
    categories
  });
})(typeof window !== 'undefined' ? window : globalThis);
