(function attachSirevyaCatalogPriceFilterIntegration(global) {
  'use strict';

  if (!global || global.__sirevyaPriceFilterIntegration) return;

  const document = global.document;
  const environment = document?.querySelector('meta[name="sirevya-environment"]')?.content;
  if (environment !== 'sandbox') return;

  const api = global.SirevyaCatalogPriceFilter;
  const panel = document.getElementById('filterPanel');
  const originalCommercialFilter = global.productMatchesCommercialFilters;
  if (!api || typeof api.create !== 'function' || !panel
      || typeof originalCommercialFilter !== 'function') {
    if (global.console && typeof global.console.warn === 'function') {
      global.console.warn('Sirevya COP price filter was not mounted: Sandbox catalog hooks are unavailable.');
    }
    return;
  }

  const filter = api.create({
    getPrice(product) {
      const regular = product?.sale_price;
      if (regular === null || regular === undefined || regular === '') return null;
      const numericRegular = Number(regular);
      if (!Number.isSafeInteger(numericRegular) || numericRegular < 0) return null;

      const publicPrice = typeof global.productPublicUnitPrice === 'function'
        ? global.productPublicUnitPrice(product)
        : numericRegular;
      const numericPublic = Number(publicPrice);
      return Number.isSafeInteger(numericPublic) && numericPublic >= 0
        ? numericPublic
        : null;
    },
    onChange() {
      if (typeof global.render === 'function') global.render();
    }
  });

  // The existing catalog renderer already calls this predicate for each product.
  // Wrap it instead of rewriting the large storefront render function.
  global.productMatchesCommercialFilters = function productMatchesCommercialFiltersWithPrice(product) {
    return originalCommercialFilter.call(this, product) && filter.matches(product);
  };

  const mounted = filter.mount(panel);
  if (!mounted) {
    global.productMatchesCommercialFilters = originalCommercialFilter;
    return;
  }

  global.__sirevyaPriceFilterIntegration = Object.freeze({
    filter,
    mounted,
    destroy() {
      mounted.destroy();
      if (global.productMatchesCommercialFilters === global.__sirevyaPriceFilterIntegration.wrapper) {
        global.productMatchesCommercialFilters = originalCommercialFilter;
      }
      delete global.__sirevyaPriceFilterIntegration;
    },
    wrapper: global.productMatchesCommercialFilters
  });
})(typeof window !== 'undefined' ? window : null);
