/* SIREVYA — isolated storefront routes.
   Keeps the existing catalog, cart, detail and checkout handlers; only changes
   which customer-facing view is visible and how category cards navigate. */
(function () {
  'use strict';

  const CATEGORY_PARAM = 'categoria';
  const HOME_CLASS = 'sirevya-route-home';
  const CATEGORY_CLASS = 'sirevya-route-category';
  let observer = null;
  let lastAppliedCategory = null;
  let pendingUrlResolution = false;

  const byId = (id) => document.getElementById(id);

  function normalize(value) {
    return String(value ?? '').trim().normalize('NFC').toLocaleLowerCase('es-CO');
  }

  function categorySelect() {
    return byId('category');
  }

  function ensureCategoryHeader() {
    const panel = byId('catalogo');
    if (!panel || byId('sirevyaCategoryPageHeader')) return;

    const header = document.createElement('div');
    header.id = 'sirevyaCategoryPageHeader';
    header.className = 'sirevya-category-route-head';

    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'sirevya-category-back';
    back.setAttribute('aria-label', 'Volver al inicio');
    back.textContent = '← Inicio';
    back.addEventListener('click', goHome);

    const copy = document.createElement('div');
    copy.className = 'sirevya-category-route-copy';

    const breadcrumb = document.createElement('p');
    breadcrumb.className = 'sirevya-category-breadcrumb';
    breadcrumb.textContent = 'Sirevya  /  Catálogo';

    const title = document.createElement('h1');
    title.id = 'sirevyaCategoryPageTitle';
    title.textContent = 'Categoría';

    const subtitle = document.createElement('p');
    subtitle.className = 'sirevya-category-route-subtitle';
    subtitle.textContent = 'Explora las prendas disponibles en esta colección.';

    copy.append(breadcrumb, title, subtitle);
    header.append(back, copy);
    panel.prepend(header);

    const oldTitle = panel.querySelector('.categoryTitle');
    const oldHint = panel.querySelector('.categoryHint');
    const oldButtons = byId('categoryButtons');
    if (oldTitle) oldTitle.hidden = true;
    if (oldHint) oldHint.hidden = true;
    if (oldButtons) oldButtons.hidden = true;
  }

  function setCategoryHeading(category) {
    const title = byId('sirevyaCategoryPageTitle');
    const breadcrumb = document.querySelector('.sirevya-category-breadcrumb');
    if (title) title.textContent = category || 'Categoría';
    if (breadcrumb) breadcrumb.textContent = category ? 'Inicio  /  ' + category : 'Sirevya  /  Catálogo';
    document.title = category ? category + ' | Sirevya' : 'Sirevya | Lencería y Moda';
  }

  function setVisibleView(category) {
    const isCategory = Boolean(category);
    document.body.classList.toggle(HOME_CLASS, !isCategory);
    document.body.classList.toggle(CATEGORY_CLASS, isCategory);
    document.body.dataset.sirevyaView = isCategory ? 'category' : 'home';
    setCategoryHeading(category);
  }

  function canonicalCategory(value) {
    const select = categorySelect();
    if (!select) return String(value || '').trim();
    const options = [...select.options].map((option) => option.value).filter(Boolean);
    return options.find((option) => normalize(option) === normalize(value)) || '';
  }

  function writeUrl(category, mode) {
    const url = new URL(window.location.href);
    if (category) url.searchParams.set(CATEGORY_PARAM, category);
    else url.searchParams.delete(CATEGORY_PARAM);
    const nextState = Object.assign({}, history.state || {}, {
      sirevyaView: category ? 'category' : 'home',
      sirevyaCategory: category || ''
    });
    if (mode === 'push') history.pushState(nextState, '', url.href);
    else history.replaceState(nextState, '', url.href);
  }

  function applyCategory(category, options) {
    const opts = options || {};
    const select = categorySelect();
    const matched = canonicalCategory(category);

    if (category && select && select.options.length > 1 && !matched) {
      setVisibleView('');
      return false;
    }

    const value = matched || '';
    if (select) select.value = value;
    const filterSelect = byId('filterCategory');
    if (filterSelect && value) filterSelect.value = '';

    setVisibleView(value);
    lastAppliedCategory = value;

    if (opts.writeUrl) writeUrl(value, opts.push === false ? 'replace' : 'push');
    if (opts.render !== false && typeof window.render === 'function') window.render();
    if (opts.scroll !== false) window.scrollTo({ top: 0, behavior: 'auto' });
    return true;
  }

  function openCategory(category) {
    const name = String(category ?? '').trim();
    if (!name) return goHome();
    ensureCategoryHeader();
    applyCategory(name, { writeUrl: true, push: true, render: true, scroll: true });
  }

  function goHome() {
    ensureCategoryHeader();
    applyCategory('', { writeUrl: true, push: true, render: true, scroll: true });
  }

  function syncFromLocation(options) {
    const opts = options || {};
    ensureCategoryHeader();

    const requested = new URL(window.location.href).searchParams.get(CATEGORY_PARAM) || '';
    if (!requested) {
      applyCategory('', { render: opts.render !== false, scroll: opts.scroll === true });
      return;
    }

    const select = categorySelect();
    if (select && select.options.length > 1) {
      const matched = canonicalCategory(requested);
      if (!matched) {
        applyCategory('', { render: opts.render !== false, scroll: opts.scroll === true });
        return;
      }
      applyCategory(matched, { render: opts.render !== false, scroll: opts.scroll === true });
    } else {
      pendingUrlResolution = true;
      setVisibleView(requested);
      lastAppliedCategory = requested;
    }
  }

  function setHomePromotion(config) {
    let section = byId('sirevyaHomePromotion');
    if (!config || config.enabled !== true) {
      if (section) section.remove();
      return;
    }

    const categories = byId('sirevyaCategoryShowcase');
    if (!categories || !categories.parentNode) return;
    if (!section) {
      section = document.createElement('section');
      section.id = 'sirevyaHomePromotion';
      section.className = 'sirevya-home-promotion';
    }

    const sectionTitle = document.createElement('h2');
    sectionTitle.className = 'sirevya-home-promotion-heading';
    sectionTitle.textContent = 'Promociones y descuentos';

    const eyebrow = document.createElement('p');
    eyebrow.className = 'sirevya-home-promotion-eyebrow';
    eyebrow.textContent = String(config.eyebrow || 'SIREVYA  ·  PROMOCIÓN ACTIVA').slice(0, 48);

    const title = document.createElement('h3');
    title.textContent = String(config.title || 'Promoción Sirevya').slice(0, 90);

    const message = document.createElement('p');
    message.className = 'sirevya-home-promotion-message';
    message.textContent = String(config.message || '').slice(0, 240);

    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'sirevya-home-promotion-action';
    action.textContent = String(config.button_label || 'Ver promoción').slice(0, 32);
    action.addEventListener('click', () => {
      if (typeof window.openSirevyaCurrentPromotion === 'function') {
        window.openSirevyaCurrentPromotion();
      }
    });

    const card = document.createElement('div');
    card.className = 'sirevya-home-promotion-card';
    card.append(eyebrow, title, message, action);
    section.replaceChildren(sectionTitle, card);
    categories.insertAdjacentElement('afterend', section);
  }

  window.setSirevyaHomePromotion = setHomePromotion;
  window.openSirevyaCategoryView = openCategory;
  window.returnSirevyaHome = goHome;
  window.syncSirevyaNavigationFromUrl = function () {
    syncFromLocation({ render: false, scroll: false });
  };

  function init() {
    ensureCategoryHeader();
    syncFromLocation({ render: false, scroll: false });

    const select = categorySelect();
    if (select && typeof MutationObserver === 'function') {
      observer = new MutationObserver(() => {
        if (select.options.length > 1 && pendingUrlResolution) {
          pendingUrlResolution = false;
          syncFromLocation({ render: true, scroll: false });
        }
      });
      observer.observe(select, { childList: true });
    }

    window.addEventListener('popstate', () => {
      // Product detail owns its own history entry; let the existing detail
      // controller close it, then restore the category/home state underneath.
      if (history.state?.sirevyaProductDetailOpen === true) return;
      syncFromLocation({ render: true, scroll: true });
    });

    // Category links cloned into the mobile drawer must use the same route.
    document.addEventListener('click', (event) => {
      const button = event.target?.closest?.('#mobileMenuCategories [data-category]');
      if (!button) return;
      const category = button.dataset.category;
      if (!category) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (typeof window.closeMobileMenu === 'function') window.closeMobileMenu();
      openCategory(category);
    }, true);

    // Top navigation links use the same single-page views instead of scrolling
    // to a hidden legacy catalog section.
    document.addEventListener('click', (event) => {
      const link = event.target?.closest?.('#mobileMenu a[href="#inicio"], .mainNav a[href="#inicio"]');
      if (!link) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (typeof window.closeMobileMenu === 'function') window.closeMobileMenu();
      goHome();
    }, true);
    document.addEventListener('click', (event) => {
      const link = event.target?.closest?.('#mobileMenu a[href="#catalogo"], .mainNav a[href="#catalogo"]');
      if (!link) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (typeof window.closeMobileMenu === 'function') window.closeMobileMenu();
      goHome();
      document.getElementById('sirevyaCategoryShowcase')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, true);

    // The category selector inside the filter drawer must not fall back to
    // the legacy scroll-to-grid behavior either.
    document.addEventListener('change', (event) => {
      const select = event.target;
      if (select?.id !== 'filterCategory') return;
      event.stopImmediatePropagation();
      const category = String(select.value || '').trim();
      if (typeof window.closeMobileMenu === 'function') window.closeMobileMenu();
      if (category) openCategory(category);
      else goHome();
    }, true);

    window.addEventListener('pageshow', () => syncFromLocation({ render: false, scroll: false }));
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
}());
