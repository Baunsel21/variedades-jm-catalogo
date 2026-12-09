/* Live homepage composition from the official public catalog.
   No sample products, prices, images, or categories are created here. */
(function () {
  'use strict';

  function make(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = String(text);
    return element;
  }

  function scrollToCatalog() {
    const target = document.getElementById('catalogo');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function openProduct(productId, event) {
    if (typeof window.openProductDetail === 'function') {
      window.openProductDetail(productId, event);
      return;
    }
    scrollToCatalog();
  }

  function addProductTile(parent, product, modifier) {
    const button = make('button', 'sirevya-home-product ' + modifier);
    button.type = 'button';
    button.setAttribute('aria-label', 'Ver producto ' + product.name);
    button.addEventListener('click', function (event) {
      openProduct(product.id, event);
    });

    const image = make('img');
    image.src = product.image;
    image.alt = product.name;
    image.loading = modifier.includes('--main') ? 'eager' : 'lazy';
    image.decoding = 'async';
    image.addEventListener('error', function () { button.remove(); });
    button.appendChild(image);

    const caption = make('span', 'sirevya-home-product-caption');
    caption.appendChild(make('strong', '', product.name));
    const supporting = [product.category, product.price].filter(Boolean).join(' · ');
    if (supporting) caption.appendChild(make('small', '', supporting));
    button.appendChild(caption);
    parent.appendChild(button);
  }

  function renderHero(products) {
    const root = document.getElementById('sirevyaLiveHomepageHero');
    if (!root) return;
    const candidates = products.filter(function (item) {
      return item && item.id && item.name && item.image;
    }).slice(0, 3);
    if (!candidates.length || suppressHero) {
      root.hidden = true;
      return;
    }

    root.hidden = false;
    root.replaceChildren();
    const hero = make('div', 'sirevya-home-hero');

    const copy = make('div', 'sirevya-home-copy');
    copy.appendChild(make('p', 'sirevya-home-kicker', 'SIREVYA · MODA FEMENINA'));
    const heading = make('h2', 'sirevya-home-title');
    heading.appendChild(document.createTextNode('Tu estilo, '));
    const emphasis = make('em', '', 'en cada detalle.');
    heading.appendChild(emphasis);
    copy.appendChild(heading);
    copy.appendChild(make('p', 'sirevya-home-description',
      'Explora el catálogo, descubre prendas y elige las combinaciones que mejor expresan tu estilo.'));
    const actions = make('div', 'sirevya-home-actions');
    const primary = make('a', 'sirevya-home-cta', 'Explorar catálogo');
    primary.href = '#catalogo';
    primary.addEventListener('click', function (event) {
      event.preventDefault();
      scrollToCatalog();
    });
    actions.appendChild(primary);
    const secondary = make('a', 'sirevya-home-cta sirevya-home-cta--secondary', 'Ver categorías');
    secondary.href = '#sirevyaCategoryShowcase';
    secondary.addEventListener('click', function (event) {
      event.preventDefault();
      document.getElementById('sirevyaCategoryShowcase')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    actions.appendChild(secondary);
    copy.appendChild(actions);
    hero.appendChild(copy);

    const visuals = make('div', 'sirevya-home-visuals');
    addProductTile(visuals, candidates[0], 'sirevya-home-product--main');
    if (candidates[1]) addProductTile(visuals, candidates[1], 'sirevya-home-product--side');
    if (candidates[2]) addProductTile(visuals, candidates[2], 'sirevya-home-product--side');
    hero.appendChild(visuals);
    root.appendChild(hero);
  }

  function renderCategories(products, configuredOrder = []) {
    const root = document.getElementById('sirevyaCategoryShowcase');
    if (!root) return;
    const categories = new Map();
    products.forEach(function (item) {
      const name = String(item?.category || '').trim();
      if (!name) return;
      const key = name.normalize('NFC').toLocaleLowerCase('es-CO');
      if (!categories.has(key)) categories.set(key, { name, image: item.image || '' });
      else if (!categories.get(key).image && item.image) categories.get(key).image = item.image;
    });
    const orderMap = new Map((Array.isArray(configuredOrder) ? configuredOrder : []).map(function (name, index) {
      return [String(name || '').normalize('NFC').toLocaleLowerCase('es-CO'), index];
    }));
    const entries = [...categories.values()].sort(function (left, right) {
      const leftKey = left.name.normalize('NFC').toLocaleLowerCase('es-CO');
      const rightKey = right.name.normalize('NFC').toLocaleLowerCase('es-CO');
      const leftOrder = orderMap.has(leftKey) ? orderMap.get(leftKey) : Number.MAX_SAFE_INTEGER;
      const rightOrder = orderMap.has(rightKey) ? orderMap.get(rightKey) : Number.MAX_SAFE_INTEGER;
      return leftOrder - rightOrder || left.name.localeCompare(right.name, 'es-CO', { sensitivity: 'base' });
    }).slice(0, 8);
    if (!entries.length || suppressCategories) {
      root.hidden = true;
      return;
    }

    root.hidden = false;
    root.replaceChildren();
    const heading = make('div', 'sirevya-category-showcase-head');
    heading.appendChild(make('h2', '', 'Explora por categoría'));
    heading.appendChild(make('p', '', 'Categorías disponibles en el catálogo actual'));
    root.appendChild(heading);

    const grid = make('div', 'sirevya-category-grid');
    entries.forEach(function (entry) {
      const button = make('button', 'sirevya-category-card' + (entry.image ? '' : ' sirevya-category-card--text-only'));
      button.type = 'button';
      button.setAttribute('aria-label', 'Ver categoría ' + entry.name);
      if (entry.image) {
        const image = make('img');
        image.src = entry.image;
        image.alt = '';
        image.loading = 'lazy';
        image.decoding = 'async';
        image.addEventListener('error', function () {
          image.remove();
          button.classList.add('sirevya-category-card--text-only');
        });
        button.appendChild(image);
      }
      button.appendChild(make('span', '', entry.name));
      button.addEventListener('click', function () {
        if (typeof window.selectCategory === 'function') window.selectCategory(entry.name);
        else scrollToCatalog();
      });
      grid.appendChild(button);
    });
    root.appendChild(grid);
  }

  let lastCatalogSignature = '';
  let lastProducts = [];
  let lastCategoryOrder = [];
  let suppressHero = false;
  let suppressCategories = false;
  window.renderSirevyaOfficialHomepage = function (products) {
    const normalized = Array.isArray(products) ? products : [];
    const configuredOrder = Array.isArray(window.__sirevyaHomepageCategoryOrder)
      ? window.__sirevyaHomepageCategoryOrder.map(name => String(name || ''))
      : [];
    lastProducts = normalized;
    lastCategoryOrder = configuredOrder;
    const signature = JSON.stringify({
      products: normalized.map(function (item) {
        return [String(item?.id || ''), String(item?.name || ''), String(item?.category || ''), String(item?.price || ''), String(item?.image || '')];
      }),
      categoryOrder: configuredOrder
    });
    if (signature === lastCatalogSignature) return;
    lastCatalogSignature = signature;
    renderHero(normalized);
    renderCategories(normalized, configuredOrder);
  };

  window.setSirevyaOfficialHomepageVisibility = function (visibility = {}) {
    const nextHero = visibility.hero === true;
    const nextCategories = visibility.categories === true;
    if (nextHero === suppressHero && nextCategories === suppressCategories) return;
    suppressHero = nextHero;
    suppressCategories = nextCategories;
    renderHero(lastProducts);
    renderCategories(lastProducts, lastCategoryOrder);
  };

  if (Array.isArray(window.__sirevyaHomepagePendingProducts)) {
    window.renderSirevyaOfficialHomepage(window.__sirevyaHomepagePendingProducts);
    delete window.__sirevyaHomepagePendingProducts;
  }

  // Load personal favorites independently from the catalog renderer. The hearts are
  // attached after each render, so the commerce card template and checkout stay untouched.
  if (!document.querySelector('script[data-sirevya-customer-favorites]')) {
    const favoritesCss = document.createElement('link');
    favoritesCss.rel = 'stylesheet';
    favoritesCss.href = '/sirevya-customer-favorites.css?v=20261209';
    favoritesCss.dataset.sirevyaCustomerFavorites = 'styles';
    document.head.appendChild(favoritesCss);

    const favoritesScript = document.createElement('script');
    favoritesScript.src = '/sirevya-customer-favorites.js?v=20261209';
    favoritesScript.defer = true;
    favoritesScript.dataset.sirevyaCustomerFavorites = 'script';
    document.head.appendChild(favoritesScript);
  }
}());
