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
    url.searchParams.delete('producto');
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
    window.returnSirevyaHome = goHome;

    document.addEventListener('click', function (event) {
      const homeLink = event.target?.closest?.('.mainNav a[href="#inicio"], #mobileMenu a[href="#inicio"]');
      if (!homeLink) return;
      event.preventDefault();
      event.stopImmediatePropagation();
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
    syncFromLocation();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', install, { once: true });
  } else {
    install();
  }
}());
