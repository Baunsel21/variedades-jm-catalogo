/* Sirevya category/catalog view router.
   Keeps the existing catalog, filters, cart, product detail and checkout handlers.
   Home -> category/catalog listing is a URL-backed view change, not a long-page scroll. */
(function () {
  'use strict';

  const ROUTE_CLASS = 'sirevya-category-view';
  let originalSelectCategory = null;

  function categorySlug(value) {
    return String(value || '').normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/&/g, ' y ')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 72)
      .replace(/-+$/g, '');
  }

  function categoryFromPathSlug(slug) {
    const state = history.state && typeof history.state === 'object' ? history.state : null;
    if (state?.sirevyaView === 'category' && categorySlug(state.category) === slug) {
      return String(state.category || '').trim();
    }

    // A refresh creates a new document and may not retain history.state.
    // Resolve the canonical slug against the real category labels rendered by
    // the storefront instead of depending on transient navigation metadata.
    const candidates = [];
    const select = document.getElementById('category');
    if (select?.options) {
      for (const option of Array.from(select.options)) {
        if (option.value) candidates.push(String(option.value));
      }
    }
    if (typeof document.querySelectorAll === 'function') {
      for (const node of document.querySelectorAll('.categoryBtn,[data-home-category]')) {
        const value = node?.dataset?.category || node?.dataset?.homeCategory || '';
        if (value) candidates.push(String(value));
      }
    }
    const match = candidates.find(value => categorySlug(value) === slug);
    if (match) return match;

    // The route remains identifiable while the catalog data is still loading.
    try {
      return decodeURIComponent(slug).split('-').filter(Boolean)
        .map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
    } catch {
      return String(slug || '').replace(/-/g, ' ');
    }
  }

  function currentRoute() {
    const params = new URLSearchParams(window.location.search);
    const pathMatch = window.location.pathname.match(/^\/categorias\/([^/]+)\/?$/);
    const pathCategory = !!pathMatch;
    const category = String(pathCategory
      ? categoryFromPathSlug(pathMatch[1])
      : params.get('categoria') || '').trim();
    const collection = !pathCategory ? String(params.get('coleccion') || '').trim() : '';
    const catalog = !pathCategory && (params.get('catalogo') === '1' || !!collection);
    return { category, catalog, collection, pathCategory, active: !!category || catalog };
  }

  function ensureCategoryRouteHeader() {
    let header = document.getElementById('sirevyaCategoryRouteHeader');
    if (header) return header;

    const searchRow = document.getElementById('catalogSearchRow');
    if (!searchRow || !searchRow.parentNode || typeof document.createElement !== 'function') return null;

    header = document.createElement('section');
    header.id = 'sirevyaCategoryRouteHeader';
    header.className = 'sirevya-category-route-header';
    header.setAttribute('aria-label', 'Colección seleccionada');
    header.hidden = true;

    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'sirevya-category-route-back';
    back.setAttribute('aria-label', 'Volver a la portada');
    back.textContent = '← Volver al inicio';
    back.addEventListener('click', function () {
      if (typeof window.closeProductDetail === 'function') window.closeProductDetail();
      goHome();
    });

    const copy = document.createElement('div');
    copy.className = 'sirevya-category-route-copy';

    const eyebrow = document.createElement('p');
    eyebrow.className = 'sirevya-category-route-eyebrow';
    eyebrow.id = 'sirevyaCategoryRouteEyebrow';

    const title = document.createElement('h1');
    title.className = 'sirevya-category-route-title';
    title.id = 'sirevyaCategoryRouteTitle';

    copy.append(eyebrow, title);
    header.append(back, copy);
    searchRow.parentNode.insertBefore(header, searchRow);
    return header;
  }

  function renderCategoryRouteHeader(route) {
    const header = ensureCategoryRouteHeader();
    if (!header) return;
    header.hidden = !route.active;
    if (!route.active) return;

    const eyebrow = document.getElementById('sirevyaCategoryRouteEyebrow');
    const title = document.getElementById('sirevyaCategoryRouteTitle');
    if (eyebrow) eyebrow.textContent = route.category || route.collection ? 'COLECCIÓN' : 'CATÁLOGO';
    const collectionFallbacks = { best_sellers: 'Nuestra selección', promotions: 'Promociones', discounts: 'Descuentos', special_offers: 'Ofertas especiales' };
    if (title) title.textContent = route.category
      || (route.collection ? String(window.__SIREVYA_HOMEPAGE_SECTION_VIEW_TITLE || collectionFallbacks[route.collection] || 'Nuestra selección') : 'Todos los productos');
  }

  function setRoute(route) {
    document.body.classList.toggle(ROUTE_CLASS, !!route.active);
    // A category-page refresh first hands off to the storefront shell. Remove
    // the bootstrap guard only after the real URL-backed category view is live.
    if (route.pathCategory && document.documentElement?.classList) {
      document.documentElement.classList.remove('sirevya-category-route-bootstrap');
    }
    // The old category panel is intentionally hidden on every view.
    const catalogPanel = document.getElementById('catalogo');
    if (catalogPanel) catalogPanel.hidden = true;
    renderCategoryRouteHeader(route);
  }

  // The legacy selector calls history.replaceState(null, ...) while applying a
  // category. Keep the route entry created above (and any product-detail state)
  // without undoing the URL change made by that selector.
  function applyOriginalSelectCategory(category, preserveRouteUrl = false) {
    if (typeof originalSelectCategory !== 'function') return;

    // Update the legacy selector and product grid without triggering its old
    // scroll animation. Canonical /categorias/<slug>/ routes keep their path.
    const state = history.state ?? null;
    const select = document.getElementById('category');
    if (select) select.value = category;

    if (!preserveRouteUrl && typeof window.updateCategoryUrl === 'function') {
      window.updateCategoryUrl(category);
    }
    if (typeof window.updateCategoryButtons === 'function') window.updateCategoryButtons();
    if (typeof window.render === 'function') window.render();

    const currentUrl = window.location.pathname + window.location.search + window.location.hash;
    history.replaceState(state, '', currentUrl);
  }

  function makeUrl(category, catalog, forceRootPath = false) {
    const url = new URL(window.location.href);
    if (forceRootPath) url.pathname = '/';
    url.searchParams.delete('categoria');
    url.searchParams.delete('catalogo');
    url.searchParams.delete('producto');
    url.searchParams.delete('coleccion');
    if (category) url.searchParams.set('categoria', category);
    else if (catalog) url.searchParams.set('catalogo', '1');
    url.hash = '';
    return url.pathname + (url.search ? url.search : '');
  }

  function scrollToViewTop() {
    window.requestAnimationFrame(function () {
      window.scrollTo({ top: 0, behavior: 'auto' });
    });
  }

  function restoreSavedRouteScroll(event) {
    const state = history.state && typeof history.state === 'object' ? history.state : null;
    const saved = Number(state?.sirevyaSavedScrollY);
    const isHistoryReturn = event?.type === 'popstate' || event?.type === 'pageshow';
    if (!isHistoryReturn || !Number.isFinite(saved) || saved < 0) {
      scrollToViewTop();
      return false;
    }

    // Wait until the category selection and product grid are restored, then
    // return to the exact listing position rather than the top of the page.
    window.requestAnimationFrame(function () {
      window.requestAnimationFrame(function () {
        const root = document.documentElement;
        const previousBehavior = root?.style?.scrollBehavior ?? '';
        if (root?.style) root.style.scrollBehavior = 'auto';
        window.scrollTo({ top: saved, behavior: 'auto' });
        window.requestAnimationFrame(function () {
          if (root?.style) root.style.scrollBehavior = previousBehavior;
        });
      });
    });
    return true;
  }

  function categoryPagePath(category) {
    const slug = String(category || '').normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/&/g, ' y ')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 72)
      .replace(/-+$/g, '');
    return slug ? '/categorias/' + slug + '/' : '';
  }

  function makeCategoryRouteUrl(category) {
    // Change only the path so campaign and other unrelated query parameters survive.
    const url = new URL(window.location.href);
    url.pathname = categoryPagePath(category);
    url.searchParams.delete('categoria');
    url.searchParams.delete('catalogo');
    url.searchParams.delete('producto');
    url.searchParams.delete('coleccion');
    url.searchParams.delete('__sirevya_category_path');
    url.hash = '';
    return url.pathname + (url.search ? url.search : '');
  }

  function clearEditorialCollectionState() {
    const hadFilter = Array.isArray(window.__SIREVYA_HOMEPAGE_PRODUCT_ID_FILTER);
    delete window.__SIREVYA_HOMEPAGE_PRODUCT_ID_FILTER;
    delete window.__SIREVYA_HOMEPAGE_SECTION_VIEW_TITLE;
    return hadFilter;
  }

  function navigateCategory(category) {
    const clean = String(category || '').trim();
    if (!clean) return navigateCatalog();
    const categoryPath = categoryPagePath(clean);
    const isolatedPreview = window.__SIREVYA_SYNTHETIC_QA === true
      || window.__SIREVYA_EDITORIAL_DESIGN === true;

    // Keep the public SEO URL, but switch views inside the already-loaded store.
    // This avoids a full document reload when shoppers move between collections.
    if (!isolatedPreview && categoryPath) {
      const next = makeCategoryRouteUrl(clean);
      const current = window.location.pathname + window.location.search;
      if (current !== next) {
        history.pushState({ sirevyaView: 'category', category: clean }, '', next);
      }
      clearEditorialCollectionState();
      setRoute({ active: true, category: clean, catalog: false, collection: '' });
      applyOriginalSelectCategory(clean, true);
      scrollToViewTop();
      return true;
    }

    // Isolated previews and labels without a public slug keep their query route.
    const next = makeUrl(clean, false, !isolatedPreview);
    if (window.location.pathname + window.location.search !== next) {
      history.pushState({ sirevyaView: 'category', category: clean }, '', next);
    }
    clearEditorialCollectionState();
    setRoute({ active: true, category: clean, catalog: false, collection: '' });
    applyOriginalSelectCategory(clean);
    scrollToViewTop();
    return true;
  }

  function navigateCatalog() {
    clearEditorialCollectionState();
    const isolatedPreview = window.__SIREVYA_SYNTHETIC_QA === true
      || window.__SIREVYA_EDITORIAL_DESIGN === true;
    const next = makeUrl('', true, !isolatedPreview);
    if (window.location.pathname + window.location.search !== next) {
      history.pushState({ sirevyaView: 'catalog' }, '', next);
    }
    setRoute({ active: true, category: '', catalog: true });
    applyOriginalSelectCategory('');
    scrollToViewTop();
  }

  function navigateCollection(key, productIds, title) {
    const cleanKey = String(key || '').trim();
    const allowedKeys = new Set(['best_sellers', 'promotions', 'discounts', 'special_offers']);
    const ids = Array.isArray(productIds)
      ? [...new Set(productIds.map(id => String(id || '').trim()).filter(Boolean))].slice(0, 100)
      : [];
    if (!allowedKeys.has(cleanKey) || !ids.length) return false;

    const isolatedPreview = window.__SIREVYA_SYNTHETIC_QA === true
      || window.__SIREVYA_EDITORIAL_DESIGN === true;
    const url = new URL(makeUrl('', true, !isolatedPreview), window.location.href);
    url.searchParams.set('coleccion', cleanKey);
    const next = url.pathname + (url.search ? url.search : '');
    window.__SIREVYA_HOMEPAGE_PRODUCT_ID_FILTER = ids;
    window.__SIREVYA_HOMEPAGE_SECTION_VIEW_TITLE = String(title || '').trim();
    if (window.location.pathname + window.location.search !== next) {
      history.pushState({ sirevyaView: 'collection', collection: cleanKey }, '', next);
    }
    setRoute({ active: true, category: '', catalog: true, collection: cleanKey, pathCategory: false });
    applyOriginalSelectCategory('', true);
    scrollToViewTop();
    return true;
  }

  function goHome() {
    clearEditorialCollectionState();
    const isolatedPreview = window.__SIREVYA_SYNTHETIC_QA === true
      || window.__SIREVYA_EDITORIAL_DESIGN === true;
    const next = makeUrl('', false, !isolatedPreview);
    if (window.location.pathname + window.location.search !== next) {
      history.pushState({ sirevyaView: 'home' }, '', next);
    }
    setRoute({ active: false, category: '', catalog: false });
    applyOriginalSelectCategory('');
    scrollToViewTop();
  }

  function returnSirevyaCategory(category) {
    const clean = String(category || '').trim();
    if (!clean) return false;
    const next = makeCategoryRouteUrl(clean);
    const currentState = history.state && typeof history.state === 'object' && !Array.isArray(history.state)
      ? { ...history.state }
      : {};
    delete currentState.sirevyaProductDetailOpen;
    delete currentState.sirevyaProductDetailId;
    delete currentState.sirevyaProductDetailDirectLink;
    delete currentState.sirevyaProductReturnUrl;
    delete currentState.sirevyaProductReturnState;
    currentState.sirevyaView = 'category';
    currentState.category = clean;
    history.replaceState(currentState, '', next);
    clearEditorialCollectionState();
    const route = { active: true, category: clean, catalog: false, collection: '', pathCategory: true };
    setRoute(route);
    applyOriginalSelectCategory(clean, true);
    restoreSavedRouteScroll({ type: 'popstate' });
    runRequestedCategoryAction(route);
    return true;
  }

  function runRequestedCategoryAction(route) {
    if (!route.category || !route.active) return;
    const params = new URLSearchParams(window.location.search);
    const action = ['abrirFiltro', 'abrirBusqueda', 'abrirCarrito', 'abrirMenu']
      .find(key => params.get(key) === '1');
    if (!action) return;

    params.delete(action);
    const query = params.toString();
    const cleanUrl = window.location.pathname + (query ? '?' + query : '') + window.location.hash;
    history.replaceState(history.state ?? null, '', cleanUrl);

    window.requestAnimationFrame(function () {
      if (!document.body.classList.contains(ROUTE_CLASS)) return;
      if (action === 'abrirFiltro') window.toggleFilterPanel?.(true);
      else if (action === 'abrirBusqueda') window.toggleHeaderSearch?.();
      else if (action === 'abrirCarrito') window.toggleCart?.();
      else if (action === 'abrirMenu') window.openMobileMenu?.();
    });
  }

  function syncFromLocation(event) {
    const route = currentRoute();
    if (route.collection) window.restoreSirevyaEditorialCollection?.();
    else clearEditorialCollectionState();
    setRoute(route);
    if (typeof originalSelectCategory === 'function') {
      const select = document.getElementById('category');
      const selected = String(select?.value || '').trim();
      if (selected !== route.category) applyOriginalSelectCategory(route.category, route.pathCategory);
      else if (!route.active && selected) applyOriginalSelectCategory('');
      else if (route.collection) window.render?.();
    }
    restoreSavedRouteScroll(event);
    runRequestedCategoryAction(route);
  }


  function setHomePromotion(config) {
    let section = document.getElementById('sirevyaHomePromotion');
    if (!config || config.enabled !== true) {
      if (section) section.remove();
      return;
    }
    const categories = document.getElementById('sirevyaCategoryShowcase');
    if (!categories || !categories.parentNode) return;
    if (!section) {
      section = document.createElement('section');
      section.id = 'sirevyaHomePromotion';
      section.className = 'sirevya-home-promotion';
    }
    const heading = document.createElement('h2');
    heading.className = 'sirevya-home-promotion-heading';
    heading.textContent = 'Promociones y descuentos';
    const card = document.createElement('div');
    card.className = 'sirevya-home-promotion-card';
    const eyebrow = document.createElement('p');
    eyebrow.className = 'sirevya-home-promotion-eyebrow';
    eyebrow.textContent = String(config.eyebrow || 'SIREVYA · PROMOCIÓN ACTIVA').slice(0, 48);
    const title = document.createElement('h3');
    title.textContent = String(config.title || 'Promoción Sirevya').slice(0, 90);
    const message = document.createElement('p');
    message.className = 'sirevya-home-promotion-message';
    message.textContent = String(config.message || '').slice(0, 240);
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'sirevya-home-promotion-action';
    action.textContent = String(config.button_label || 'Ver promoción').slice(0, 32);
    action.addEventListener('click', function () {
      if (typeof window.openSirevyaCurrentPromotion === 'function') window.openSirevyaCurrentPromotion();
    });
    card.append(eyebrow, title, message, action);
    section.replaceChildren(heading, card);
    categories.insertAdjacentElement('afterend', section);
  }
  window.setSirevyaHomePromotion = setHomePromotion;

  function install() {
    originalSelectCategory = typeof window.selectCategory === 'function'
      ? window.selectCategory.bind(window)
      : null;

    if (originalSelectCategory) {
      window.selectCategory = function (category) {
        return navigateCategory(category);
      };
    }
    // Public entry point for homepage tiles and banners. This avoids the legacy
    // selector's automatic scroll-to-grid behavior and keeps a stable category URL.
    window.navigateSirevyaCategory = navigateCategory;
    window.navigateSirevyaCollection = navigateCollection;
    window.refreshSirevyaCategoryRouteHeader = function () { renderCategoryRouteHeader(currentRoute()); };

    if (typeof window.showAllCatalog === 'function') {
      window.showAllCatalog = navigateCatalog;
    }
    window.returnSirevyaHome = goHome;
    // Product detail opened from a standalone SEO/direct URL can return to the
    // exact canonical category path instead of leaving /?categoria=... at root.
    window.returnSirevyaCategory = returnSirevyaCategory;
    window.getSirevyaCurrentCategory = function () { return currentRoute().category; };

    document.addEventListener('click', function (event) {
      const homeLink = event.target?.closest?.('.brandWordmark[href="#inicio"], .mainNav a[href="#inicio"], #mobileMenu a[href="#inicio"]');
      if (!homeLink) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (typeof window.returnToCatalogHome === 'function') {
        window.returnToCatalogHome(event);
        return;
      }
      if (typeof window.closeProductDetail === 'function') {
        window.closeProductDetail(null, { skipHistory: true, restoreFocus: false });
      }
      if (typeof window.closeMobileMenu === 'function') window.closeMobileMenu();
      goHome();
    }, true);

    document.addEventListener('click', function (event) {
      const catalogLink = event.target?.closest?.('.mainNav a[href="#catalogo"], #mobileMenu a[href="#catalogo"]');
      if (!catalogLink) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (typeof window.closeMobileMenu === 'function') window.closeMobileMenu();
      navigateCatalog();
    }, true);

    document.addEventListener('click', function (event) {
      const explore = event.target?.closest?.('.sirevya-home-cta[href="#catalogo"]');
      if (!explore) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      navigateCatalog();
    }, true);

    window.addEventListener('popstate', syncFromLocation);
    // Browsers may restore a tab from the back-forward cache without a reload.
    // Reapply the URL-backed view when that happens.
    window.addEventListener('pageshow', function (event) {
      if (event && event.persisted) syncFromLocation(event);
    });
    syncFromLocation();

    // If category labels arrive after the first storefront render, resolve the
    // same canonical URL again once the hidden selector/category buttons exist.
    if (typeof MutationObserver === 'function') {
      const routeObserver = new MutationObserver(function () {
        if (currentRoute().pathCategory) syncFromLocation();
      });
      const categorySelect = document.getElementById('category');
      const categoryButtons = document.getElementById('categoryButtons');
      if (categorySelect) routeObserver.observe(categorySelect, { childList: true, subtree: true });
      if (categoryButtons) routeObserver.observe(categoryButtons, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', install, { once: true });
  } else {
    install();
  }
}());
