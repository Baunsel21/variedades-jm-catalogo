/* Sirevya category/catalog view router.
   Keeps the existing catalog, filters, cart, product detail and checkout handlers.
   Home -> category/catalog listing is a URL-backed view change, not a long-page scroll. */
(function () {
  'use strict';

  const ROUTE_CLASS = 'sirevya-category-view';
  let originalSelectCategory = null;
  let routeHeader = null;
  let routeTitle = null;

  function currentRoute() {
    const params = new URLSearchParams(window.location.search);
    const category = String(params.get('categoria') || '').trim();
    const catalog = params.get('catalogo') === '1';
    return { category, catalog, active: !!category || catalog };
  }

  function ensureHeader() {
    if (routeHeader && routeHeader.isConnected) return;
    const searchRow = document.getElementById('catalogSearchRow');
    if (!searchRow || !searchRow.parentNode) return;
    routeHeader = document.createElement('section');
    routeHeader.id = 'sirevyaCategoryRouteHeader';
    routeHeader.hidden = true;
    routeHeader.setAttribute('aria-label', 'Catálogo');
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'sirevya-route-back';
    back.textContent = 'Volver al inicio';
    back.addEventListener('click', goHome);
    const copy = document.createElement('div');
    copy.className = 'sirevya-route-copy';
    routeTitle = document.createElement('h1');
    routeTitle.id = 'sirevyaCategoryRouteTitle';
    const subtitle = document.createElement('p');
    subtitle.textContent = 'Explora los productos disponibles y elige tus favoritos.';
    copy.append(routeTitle, subtitle);
    routeHeader.append(back, copy);
    searchRow.parentNode.insertBefore(routeHeader, searchRow);
  }

  function setRoute(route) {
    ensureHeader();
    document.body.classList.toggle(ROUTE_CLASS, !!route.active);
    if (!routeHeader) return;
    routeHeader.hidden = !route.active;
    if (routeTitle) {
      routeTitle.textContent = route.category || 'Todos los productos';
    }
  }

  function makeUrl(category, catalog) {
    const url = new URL(window.location.href);
    url.searchParams.delete('categoria');
    url.searchParams.delete('catalogo');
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

  function navigateCategory(category) {
    const clean = String(category || '').trim();
    if (!clean) return goHome();
    const next = makeUrl(clean, false);
    if (window.location.pathname + window.location.search !== next) {
      history.pushState({ sirevyaView: 'category', category: clean }, '', next);
    }
    setRoute({ active: true, category: clean, catalog: false });
    if (typeof originalSelectCategory === 'function') originalSelectCategory(clean);
    scrollToViewTop();
  }

  function navigateCatalog() {
    const next = makeUrl('', true);
    if (window.location.pathname + window.location.search !== next) {
      history.pushState({ sirevyaView: 'catalog' }, '', next);
    }
    setRoute({ active: true, category: '', catalog: true });
    if (typeof originalSelectCategory === 'function') originalSelectCategory('');
    scrollToViewTop();
  }

  function goHome() {
    const next = makeUrl('', false);
    if (window.location.pathname + window.location.search !== next) {
      history.pushState({ sirevyaView: 'home' }, '', next);
    }
    setRoute({ active: false, category: '', catalog: false });
    if (typeof originalSelectCategory === 'function') originalSelectCategory('');
    scrollToViewTop();
  }

  function syncFromLocation() {
    const route = currentRoute();
    setRoute(route);
    if (typeof originalSelectCategory === 'function') {
      const select = document.getElementById('category');
      const selected = String(select?.value || '').trim();
      if (selected !== route.category) originalSelectCategory(route.category);
      else if (!route.active && selected) originalSelectCategory('');
    }
    scrollToViewTop();
  }

  function install() {
    ensureHeader();
    originalSelectCategory = typeof window.selectCategory === 'function'
      ? window.selectCategory.bind(window)
      : null;

    if (originalSelectCategory) {
      window.selectCategory = function (category) {
        return navigateCategory(category);
      };
    }

    if (typeof window.showAllCatalog === 'function') {
      window.showAllCatalog = navigateCatalog;
    }

    document.addEventListener('click', function (event) {
      const explore = event.target?.closest?.('.sirevya-home-cta[href="#catalogo"]');
      if (!explore) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      navigateCatalog();
    }, true);

    window.addEventListener('popstate', syncFromLocation);
    setRoute(currentRoute());
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', install, { once: true });
  } else {
    install();
  }
}());
