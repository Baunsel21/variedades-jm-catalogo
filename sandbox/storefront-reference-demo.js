(function applySirevyaReferenceDemo() {
  'use strict';

  const HOMEPAGE_PREVIEW_SETTINGS_KEY = 'sirevya.homepage-config-preview.v1';
  const SAFE_DEMO_IMAGES = new Set([
    '/assets/homepage-demo-hero.webp',
    '/assets/reference-demo/category-product-atlas.webp'
  ]);

  function readLocalHomepageSettings() {
    try {
      const raw = window.localStorage?.getItem(HOMEPAGE_PREVIEW_SETTINGS_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  function isSandboxDemo() {
    const marker = document.querySelector('meta[name="sirevya-environment"]')?.getAttribute('content');
    if (marker !== 'sandbox') return false;
    const host = String(window.location?.hostname || '');
    const query = new URLSearchParams(String(window.location?.search || ''));
    return host === 'sandbox-preview.sirevya-sandbox-preview.pages.dev'
      || query.get('visual-demo') === '1';
  }

  function setHeading(node, first, second) {
    if (!node) return;
    const lead = document.createElement('span');
    lead.className = 'homepage-demo-heading-lead';
    lead.textContent = first;
    const accent = document.createElement('span');
    accent.className = 'homepage-demo-heading-accent';
    accent.textContent = second;
    node.replaceChildren(lead, document.createElement('br'), accent);
  }

  function setDemoStatus(root, message) {
    const status = root?.querySelector('#homepageDemoStatus');
    if (status) status.textContent = message;
  }

  function applyDemoFilters(root) {
    const search = root?.querySelector('#homepageDemoSearch');
    const term = String(search?.value || '').trim().toLocaleLowerCase('es-CO');
    const activeCategory = root?.dataset.demoActiveCategory || '';
    const favoritesOnly = root?.dataset.demoFavoritesOnly === 'true';
    let visibleCards = 0;
    let visibleCategories = 0;
    root.querySelectorAll('.homepage-demo-product-card').forEach(card => {
      const copy = (card.querySelector('.homepage-demo-product-copy')?.textContent || '').toLocaleLowerCase('es-CO');
      const categoryMatch = !activeCategory || card.dataset.demoProductCategory === activeCategory;
      const searchMatch = !term || copy.includes(term);
      const favoriteMatch = !favoritesOnly || card.querySelector('[data-demo-favorite][aria-pressed="true"]');
      const section = card.closest('[data-home-section]');
      const allowedCategories = String(section?.dataset.demoProductCategories || '').split(',').filter(Boolean);
      const sectionMatch = !section || !section.hidden;
      const curatedMatch = !allowedCategories.length || allowedCategories.includes(card.dataset.demoProductCategory || '');
      const visible = categoryMatch && searchMatch && !!favoriteMatch && sectionMatch && curatedMatch;
      card.hidden = !visible;
      if (visible) visibleCards += 1;
    });
    root.querySelectorAll('.homepage-demo-category-tile').forEach(tile => {
      const copy = (tile.textContent || '').toLocaleLowerCase('es-CO');
      const visible = tile.dataset.demoCategoryEnabled !== 'false' && (!term || copy.includes(term));
      tile.hidden = !visible;
      tile.classList.toggle('is-active', tile.dataset.homeDemoCategoryKey === activeCategory);
      tile.setAttribute('aria-pressed', String(tile.dataset.homeDemoCategoryKey === activeCategory));
      if (visible) visibleCategories += 1;
    });
    const clear = root.querySelector('[data-demo-search-clear]');
    if (clear) clear.hidden = !term;
    const favoritesButton = root.querySelector('[data-demo-header-favorites]');
    if (favoritesButton) favoritesButton.setAttribute('aria-pressed', String(favoritesOnly));
    let empty = root.querySelector('#homepageDemoNoResults');
    if (!empty) {
      empty = document.createElement('p');
      empty.id = 'homepageDemoNoResults';
      empty.className = 'homepage-demo-no-results';
      empty.setAttribute('role', 'status');
      empty.textContent = 'No encontramos tarjetas de demostración con esos filtros.';
      const editorial = root.querySelector('#homepageEditorialSections');
      if (editorial) editorial.insertAdjacentElement('afterend', empty);
      else root.appendChild(empty);
    }
    const hasActiveFilter = !!term || !!activeCategory || favoritesOnly;
    empty.hidden = !hasActiveFilter || visibleCards > 0;
    return { visibleCards, visibleCategories, term, activeCategory, favoritesOnly };
  }

  function addDemoHeader(root) {
    if (!root || root.querySelector('.homepage-demo-header')) return;
    const header = document.createElement('header');
    header.className = 'homepage-demo-header';
    header.innerHTML = [
      '<button type="button" class="homepage-demo-menu-toggle" data-demo-header-menu aria-label="Abrir navegación" aria-expanded="false"><span></span><span></span><span></span></button>',
      '<a class="homepage-demo-header-brand" href="#inicio" aria-label="Sirevya, inicio">',
      '<span class="homepage-demo-brand-bow" aria-hidden="true">∞</span><strong>SIREVYA</strong><small>Lencería &amp; Moda</small></a>',
      '<div class="homepage-demo-header-actions">',
      '<button type="button" class="homepage-demo-search-toggle" data-demo-search-focus aria-label="Buscar"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"></circle><path d="m16 16 5 5"></path></svg></button>',
      '<button type="button" data-demo-header-favorites aria-label="Ver favoritos de demostración" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 8.8c0 5.2-8.8 11-8.8 11s-8.8-5.8-8.8-11A4.7 4.7 0 0 1 12 6.4a4.7 4.7 0 0 1 8.8 2.4Z"></path></svg><span id="demoFavoriteCount">0</span></button>',
      '<button type="button" data-demo-header-cart aria-label="Carrito de demostración"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.2 11.2a2 2 0 0 0 2 1.6h8.6a2 2 0 0 0 1.9-1.4L22 8H6"></path><circle cx="10" cy="20" r="1.2"></circle><circle cx="18" cy="20" r="1.2"></circle></svg><span>0</span></button>',
      '</div>',
      '<label class="homepage-demo-header-search"><span class="sr-only">Buscar tarjetas de muestra</span>',
      '<input type="search" id="homepageDemoSearch" placeholder="Buscar en la muestra..." autocomplete="off" aria-label="Buscar en la vista previa">',
      '<button type="button" class="homepage-demo-search-clear" data-demo-search-clear aria-label="Limpiar búsqueda" hidden>×</button></label>'
    ].join('');
    const notice = root.querySelector('#homepageVisualDemoNotice');
    if (notice) root.insertBefore(header, notice);
    else root.insertBefore(header, root.firstChild);

    const search = header.querySelector('#homepageDemoSearch');
    search?.addEventListener('input', () => {
      const result = applyDemoFilters(root);
      setDemoStatus(root, result.term
        ? result.visibleCards + ' tarjetas y ' + result.visibleCategories + ' categorías ilustrativas coinciden con la búsqueda. No son productos de inventario.'
        : result.activeCategory
          ? 'Mostrando tarjetas ilustrativas de ' + result.activeCategory + '. El catálogo comercial se conectará desde el administrador.'
          : result.favoritesOnly
            ? 'Mostrando tus favoritos temporales de esta vista. No se guardan en tu cuenta.'
            : 'Vista de diseño de referencia. El catálogo comercial se conectará desde el administrador.');
    });
    header.addEventListener('click', event => {
      const searchButton = event.target.closest('[data-demo-search-focus]');
      if (searchButton) {
        root.classList.add('is-search-open');
        search?.focus();
        return;
      }
      const menuButton = event.target.closest('[data-demo-header-menu]');
      if (menuButton) {
        const open = !root.classList.contains('is-menu-open');
        root.classList.toggle('is-menu-open', open);
        menuButton.setAttribute('aria-expanded', String(open));
        menuButton.setAttribute('aria-label', open ? 'Cerrar navegación' : 'Abrir navegación');
        return;
      }
      if (event.target.closest('[data-demo-search-clear]')) {
        if (search) {
          search.value = '';
          search.dispatchEvent(new Event('input', { bubbles: true }));
          root.classList.remove('is-search-open');
        }
        return;
      }
      if (event.target.closest('[data-demo-header-favorites]')) {
        const count = root.querySelectorAll('[data-demo-favorite][aria-pressed="true"]').length;
        if (!count) {
          root.dataset.demoFavoritesOnly = 'false';
          applyDemoFilters(root);
          setDemoStatus(root, 'Todavía no tienes favoritos en esta vista previa. Prueba los corazones de las tarjetas.');
          return;
        }
        root.dataset.demoFavoritesOnly = root.dataset.demoFavoritesOnly === 'true' ? 'false' : 'true';
        if (root.dataset.demoFavoritesOnly === 'true') {
          const search = root.querySelector('#homepageDemoSearch');
          if (search) search.value = '';
          root.dataset.demoActiveCategory = '';
        }
        const result = applyDemoFilters(root);
        const favoriteCard = root.querySelector('.homepage-demo-product-card [data-demo-favorite][aria-pressed="true"]')?.closest('.homepage-demo-product-card');
        if (root.dataset.demoFavoritesOnly === 'true') favoriteCard?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
        setDemoStatus(root, root.dataset.demoFavoritesOnly === 'true'
          ? result.visibleCards + ' favoritos temporales. No se guardan en tu cuenta.'
          : 'Mostrando todas las tarjetas de demostración.');
        return;
      }
      if (event.target.closest('[data-demo-header-cart]')) {
        setDemoStatus(root, 'El carrito se activará cuando el catálogo comercial y el inventario estén conectados.');
      }
    });
  }

  function updateDemoTicker() {
    const lines = [
      'Compra segura',
      'Envíos a toda Colombia',
      'Pago contra entrega en ciudades habilitadas'
    ];
    document.querySelectorAll('.jmTickerSequence').forEach(sequence => {
      sequence.replaceChildren(...lines.map(label => {
        const span = document.createElement('span');
        span.textContent = label;
        return span;
      }));
    });
  }

  function addTopNavigation(root) {
    if (!root || root.querySelector('.homepage-demo-top-nav')) return;
    const nav = document.createElement('nav');
    nav.className = 'homepage-demo-top-nav';
    nav.setAttribute('aria-label', 'Navegación de la portada');
    nav.innerHTML = [
      '<button type="button" class="homepage-demo-category-jump" data-demo-top-target="homepageFeaturedCategories"><span aria-hidden="true">☰</span> Categorías</button>',
      '<div class="homepage-demo-top-links">',
      '<button type="button" data-demo-top-target="homepageSlider" aria-current="page">Inicio</button>',
      '<button type="button" data-demo-top-target="homepage-section-new_arrivals">Novedades</button>',
      '<button type="button" data-demo-top-target="homepage-section-promotions">Promociones</button>',
      '<button type="button" data-demo-top-target="homepage-section-special_offers">Ofertas</button>',
      '</div>'
    ].join('');
    const header = root.querySelector('.homepage-demo-header');
    if (header) header.insertAdjacentElement('afterend', nav);
    else root.insertBefore(nav, root.firstChild);
    nav.addEventListener('click', event => {
      const button = event.target.closest('[data-demo-top-target]');
      if (!button) return;
      const target = document.getElementById(button.dataset.demoTopTarget);
      if (target) target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      nav.querySelectorAll('[data-demo-top-target]').forEach(item => {
        item.removeAttribute('aria-current');
      });
      button.setAttribute('aria-current', 'page');
    });
  }

  function addTrustStrip(root, editorial) {
    if (!root || root.querySelector('.homepage-demo-trust-strip')) return;
    const strip = document.createElement('section');
    strip.className = 'homepage-demo-trust-strip';
    strip.setAttribute('aria-label', 'Beneficios de compra');
    const items = [
      { icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h11v11H3zM14 10h4l3 3v5h-7zM7 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm11 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z"/></svg>', title: 'Envíos', detail: 'A toda Colombia' },
      { icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M3 9h18M7 15h4"/></svg>', title: 'Pagos', detail: 'Seguros y confiables' },
      { icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8 20 6v5.2c0 5-3.3 8.2-8 10-4.7-1.8-8-5-8-10V6z"/><path d="m8.5 12 2.2 2.2 4.8-5"/></svg>', title: 'Compra segura', detail: 'Tu información protegida' },
      { icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13v-2a8 8 0 0 1 16 0v2"/><path d="M4 13H2v5h5v-5H4Zm16 0h2v5h-5v-5h3ZM12 21h3"/></svg>', title: 'Atención', detail: 'Asesoría personalizada' }
    ];
    strip.innerHTML = items.map(item => '<article class="homepage-demo-trust-item"><span class="homepage-demo-trust-icon">' + item.icon + '</span><span><strong>' + item.title + '</strong><small>' + item.detail + '</small></span></article>').join('');
    if (editorial?.parentNode) editorial.insertAdjacentElement('afterend', strip);
    else root.appendChild(strip);
  }

  function addSectionNav(root, editorial) {
    if (!root || !editorial || root.querySelector('.homepage-demo-section-nav')) return;
    const nav = document.createElement('nav');
    nav.className = 'homepage-demo-section-nav';
    nav.setAttribute('aria-label', 'Explorar secciones de la portada');
    const entries = [
      ['Más vendidos', 'homepage-section-best_sellers'],
      ['Promociones', 'homepage-section-promotions'],
      ['Favoritos', 'homepage-section-favorites'],
      ['Ofertas', 'homepage-section-special_offers']
    ];
    for (const [label, target] of entries) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.dataset.demoSectionTarget = target;
      button.setAttribute('aria-label', 'Ver sección ' + label);
      nav.appendChild(button);
    }
    editorial.parentNode.insertBefore(nav, editorial);
    nav.addEventListener('click', event => {
      const button = event.target.closest('[data-demo-section-target]');
      if (!button) return;
      const section = document.getElementById(button.dataset.demoSectionTarget);
      if (section) section.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      nav.querySelectorAll('button').forEach(item => {
        item.classList.toggle('is-active', item === button);
        item.setAttribute('aria-current', item === button ? 'location' : 'false');
      });
    });
  }

  function addNewArrivalsSection(editorial) {
    if (!editorial || document.getElementById('homepage-section-new_arrivals')) return;
    const section = document.createElement('section');
    section.id = 'homepage-section-new_arrivals';
    section.className = 'homepage-editorial-section homepage-demo-editorial homepage-demo-new-arrivals';
    section.dataset.homeSection = 'new_arrivals';
    section.innerHTML = [
      '<div class="homepage-section-heading"><div><span class="homepage-demo-eyebrow">RECIÉN LLEGADOS</span><h2>Novedades</h2></div><span class="homepage-demo-pending-label">Contenido por vincular</span></div>',
      '<p class="homepage-demo-section-description">Las nuevas referencias aparecerán aquí cuando se publiquen desde el catálogo.</p>',
      '<div class="homepage-product-list homepage-product-list--rail homepage-demo-product-list">',
      Array.from({ length: 4 }, (_, index) => '<article class="homepage-demo-product-card"><span class="homepage-demo-product-art homepage-demo-product-art--new-' + index + '" role="img" aria-label="Espacio de fotografía pendiente"></span><span class="homepage-demo-product-copy"><strong>Nueva referencia</strong><small>Fotografía pendiente</small><span>Precio por configurar</span></span></article>').join(''),
      '</div>'
    ].join('');
    const offers = document.getElementById('homepage-section-special_offers');
    if (offers) editorial.insertBefore(section, offers);
    else editorial.appendChild(section);
  }

  function addFavoritesSection(editorial) {
    if (!editorial || document.getElementById('homepage-section-favorites')) return;
    const section = document.createElement('section');
    section.id = 'homepage-section-favorites';
    section.className = 'homepage-editorial-section homepage-demo-editorial homepage-demo-favorites-showcase';
    section.dataset.homeSection = 'favorites';
    section.innerHTML = [
      '<div class="homepage-section-heading"><div><span class="homepage-demo-eyebrow">SELECCIÓN DE LA CASA</span><h2>Favoritos</h2></div><span class="homepage-demo-pending-label">Contenido por vincular</span></div>',
      '<p class="homepage-demo-section-description">Una selección ilustrativa; los productos reales se vincularán después.</p>',
      '<div class="homepage-product-list homepage-product-list--rail homepage-demo-product-list">',
      Array.from({ length: 3 }, (_, index) => '<article class="homepage-demo-product-card"><span class="homepage-demo-product-art homepage-demo-product-art--reference-' + index + '" role="img" aria-label="Imagen de referencia; producto por vincular"></span><span class="homepage-demo-product-copy"><strong>Favorito por vincular</strong><small>Imagen de referencia · sin inventario</small><span>Precio por configurar</span></span></article>').join(''),
      '</div>'
    ].join('');
    const offers = document.getElementById('homepage-section-special_offers');
    if (offers) editorial.insertBefore(section, offers);
    else editorial.appendChild(section);
  }

  function completeProductRails(root) {
    if (!root) return;
    const sampleNames = {
      best_sellers: ['Corset moldeador', 'Lencería encaje', 'Body control', 'Conjunto rubí'],
      promotions: ['Corset encaje', 'Lencería especial', 'Body de temporada', 'Conjunto Sirevya'],
      favorites: ['Favorito de referencia', 'Selección por vincular', 'Prenda destacada', 'Favorito de referencia'],
      new_arrivals: ['Corset nuevo', 'Lencería nueva', 'Body nuevo', 'Conjunto nuevo'],
      special_offers: ['Corset selección', 'Lencería rubí', 'Body destacado', 'Conjunto especial']
    };
    root.querySelectorAll('.homepage-demo-product-list').forEach(list => {
      const first = list.querySelector('.homepage-demo-product-card');
      if (!first) return;
      const sectionKey = list.closest('[data-home-section]')?.dataset.homeSection || 'best_sellers';
      const names = sampleNames[sectionKey] || sampleNames.best_sellers;
      while (list.children.length < 3) list.appendChild(first.cloneNode(true));
      Array.from(list.children).slice(0, 3).forEach((card, index) => {
        card.dataset.demoProductCategory = ['bodys', 'corsets', 'conjuntos'][index];
        const art = card.querySelector('.homepage-demo-product-art');
        if (art) {
          art.className = 'homepage-demo-product-art homepage-demo-product-art--reference-' + (index % 4);
          art.setAttribute('aria-label', 'Imagen de referencia de moda íntima; no representa inventario disponible');
        }
        const copy = card.querySelector('.homepage-demo-product-copy');
        if (copy) {
          const strong = copy.querySelector('strong');
          const small = copy.querySelector('small');
          const price = copy.querySelector('span');
          if (strong) strong.textContent = names[index];
          if (small) small.textContent = 'Imagen de referencia · producto por vincular';
          if (price) price.textContent = 'Precio por configurar';
        }
      });
    });
  }

  function addCatalogToolbar(root, editorial) {
    if (!root || !editorial || root.querySelector('.homepage-demo-catalog-toolbar')) return;
    const toolbar = document.createElement('section');
    toolbar.className = 'homepage-demo-catalog-toolbar';
    toolbar.setAttribute('aria-label', 'Controles del catálogo de demostración');
    toolbar.innerHTML = [
      '<button type="button" class="homepage-demo-toolbar-toggle" data-demo-toolbar-toggle aria-expanded="false">☷ Filtrar y ordenar</button>',
      '<div class="homepage-demo-toolbar-controls" data-demo-toolbar-controls hidden>',
      '<div class="homepage-demo-toolbar-heading"><strong>Explora la muestra</strong><small>Filtros de vista previa · sin inventario</small></div>',
      '<label><span>Categoría</span><select data-demo-toolbar-category><option value="">Todas</option><option value="corsets">Corsets</option><option value="lenceria">Lencería</option><option value="bodys">Bodys</option><option value="conjuntos">Conjuntos</option></select></label>',
      '<label><span>Ordenar</span><select data-demo-toolbar-sort><option value="featured">Destacados</option><option value="name-asc">Nombre: A a Z</option><option value="name-desc">Nombre: Z a A</option><option value="category">Por categoría</option></select></label>',
      '<button type="button" data-demo-clear-filters>Limpiar filtros</button>',
      '<output data-demo-toolbar-count aria-live="polite">Tarjetas de muestra</output></div>'
    ].join('');
    const sectionNav = root.querySelector('.homepage-demo-section-nav');
    if (sectionNav) sectionNav.insertAdjacentElement('afterend', toolbar);
    else editorial.insertAdjacentElement('beforebegin', toolbar);

    const categorySelect = toolbar.querySelector('[data-demo-toolbar-category]');
    const sortSelect = toolbar.querySelector('[data-demo-toolbar-sort]');
    const countOutput = toolbar.querySelector('[data-demo-toolbar-count]');
    const cards = () => [...root.querySelectorAll('.homepage-demo-product-card')];
    const controls = toolbar.querySelector('[data-demo-toolbar-controls]');

    toolbar.querySelector('[data-demo-toolbar-toggle]')?.addEventListener('click', event => {
      const button = event.currentTarget;
      const open = controls?.hidden !== false;
      if (controls) controls.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      button.textContent = open ? '× Cerrar filtros' : '☷ Filtrar y ordenar';
    });

    function sortCards() {
      const mode = sortSelect?.value || 'featured';
      root.querySelectorAll('.homepage-demo-product-list').forEach(list => {
        const items = [...list.querySelectorAll('.homepage-demo-product-card')];
        items.sort((a, b) => {
          const nameA = a.querySelector('.homepage-demo-product-copy strong')?.textContent.trim() || '';
          const nameB = b.querySelector('.homepage-demo-product-copy strong')?.textContent.trim() || '';
          const categoryA = a.dataset.demoProductCategory || '';
          const categoryB = b.dataset.demoProductCategory || '';
          if (mode === 'name-asc') return nameA.localeCompare(nameB, 'es');
          if (mode === 'name-desc') return nameB.localeCompare(nameA, 'es');
          if (mode === 'category') return categoryA.localeCompare(categoryB, 'es') || nameA.localeCompare(nameB, 'es');
          return Number(a.dataset.demoOriginalOrder || 0) - Number(b.dataset.demoOriginalOrder || 0);
        });
        items.forEach(item => list.appendChild(item));
      });
    }

    function updateCount() {
      const visible = cards().filter(card => !card.hidden && !card.closest('[data-home-section]')?.hidden).length;
      if (countOutput) countOutput.textContent = visible + ' tarjetas visibles · demostración';
    }

    categorySelect?.addEventListener('change', () => {
      root.dataset.demoActiveCategory = categorySelect.value;
      root.dataset.demoFavoritesOnly = 'false';
      const search = root.querySelector('#homepageDemoSearch');
      if (search) search.value = '';
      applyDemoFilters(root);
      updateCount();
      setDemoStatus(root, categorySelect.value
        ? 'Filtro de categoría aplicado a tarjetas ilustrativas. No representa disponibilidad comercial.'
        : 'Mostrando todas las categorías de demostración.');
    });
    sortSelect?.addEventListener('change', () => {
      sortCards();
      updateCount();
      setDemoStatus(root, 'Orden visual actualizado. Las tarjetas siguen siendo ilustrativas y no representan inventario.');
    });
    toolbar.querySelector('[data-demo-clear-filters]')?.addEventListener('click', () => {
      const search = root.querySelector('#homepageDemoSearch');
      if (search) search.value = '';
      if (categorySelect) categorySelect.value = '';
      if (sortSelect) sortSelect.value = 'featured';
      root.dataset.demoActiveCategory = '';
      root.dataset.demoFavoritesOnly = 'false';
      applyDemoFilters(root);
      sortCards();
      updateCount();
      setDemoStatus(root, 'Filtros limpiados. Mostrando todas las tarjetas ilustrativas.');
    });

    cards().forEach((card, index) => {
      if (!card.dataset.demoOriginalOrder) card.dataset.demoOriginalOrder = String(index);
    });
    if (window.MutationObserver) {
      const observer = new window.MutationObserver(updateCount);
      observer.observe(root, { attributes: true, attributeFilter: ['hidden'], subtree: true });
    }
    root.addEventListener('sirevya:demo-filters-updated', updateCount);
    updateCount();
  }

  function addBackToTop(root) {
    if (!root || root.querySelector('[data-demo-back-to-top]')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'homepage-demo-back-to-top';
    button.dataset.demoBackToTop = 'true';
    button.setAttribute('aria-label', 'Volver al inicio');
    button.textContent = '↑';
    button.hidden = true;
    root.appendChild(button);
    button.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
    window.addEventListener('scroll', () => {
      button.hidden = window.scrollY < 480;
    }, { passive: true });
  }

  function addSectionMoreButtons(root) {
    root?.querySelectorAll('.homepage-demo-editorial').forEach(section => {
      const heading = section.querySelector('.homepage-section-heading');
      if (!heading || heading.querySelector('[data-demo-more-section]')) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'homepage-demo-section-more';
      button.dataset.demoMoreSection = section.dataset.homeSection || '';
      button.textContent = 'Ver más ›';
      button.setAttribute('aria-label', 'Ver más de ' + (heading.querySelector('h2')?.textContent || 'esta sección'));
      heading.appendChild(button);
      button.addEventListener('click', () => {
        setDemoStatus(root, 'El catálogo de esta sección se completará al vincular productos reales.');
      });
    });
  }

  function applyLocalHomepageSettings(root) {
    const settings = readLocalHomepageSettings();
    if (!settings) return;

    const theme = settings.theme && typeof settings.theme === 'object' ? settings.theme : {};
    const safeColor = value => /^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value) : '';
    const ruby = safeColor(theme.ruby);
    const blush = safeColor(theme.blush);
    if (ruby) root.style.setProperty('--reference-ruby', ruby);
    if (blush) root.style.setProperty('--reference-blush', blush);

    const banners = Array.isArray(settings.banners) ? settings.banners : null;
    const heroConfig = banners?.find(item => item && item.enabled !== false);
    const bannerRegion = root.querySelector('#homepageBannerRegion');
    const hero = root.querySelector('.homepage-demo-slide');
    if (banners && bannerRegion) bannerRegion.hidden = !heroConfig;
    if (heroConfig && hero) {
      const image = hero.querySelector('.homepage-demo-hero-image');
      const heroImage = SAFE_DEMO_IMAGES.has(heroConfig.image) ? heroConfig.image : '/assets/homepage-demo-hero.webp';
      if (image) image.src = heroImage;
      setHeading(hero.querySelector('.homepage-slide-copy h2'),
        String(heroConfig.titleFirst || 'Siéntete').slice(0, 60),
        String(heroConfig.titleSecond || 'Increíble').slice(0, 60));
      const paragraph = hero.querySelector('.homepage-slide-copy p');
      const cta = hero.querySelector('.homepage-cta');
      if (paragraph) paragraph.textContent = String(heroConfig.body || '').slice(0, 240);
      if (cta) cta.textContent = String(heroConfig.cta || 'Descubrir colección').slice(0, 60);
      const eyebrow = hero.querySelector('.homepage-demo-eyebrow');
      if (eyebrow) eyebrow.textContent = String(heroConfig.eyebrow || 'SIREVYA · MODA ÍNTIMA').slice(0, 60);
    }

    const categoryGrid = root.querySelector('#homepageCategoryTiles');
    if (categoryGrid && Array.isArray(settings.categories)) {
      const byKey = new Map([...categoryGrid.querySelectorAll('.homepage-demo-category-tile')]
        .map(tile => [tile.dataset.homeDemoCategoryKey, tile]));
      const orderedTiles = [];
      settings.categories.forEach(item => {
        if (!item || !byKey.has(item.key)) return;
        const tile = byKey.get(item.key);
        const name = String(item.name || '').trim().slice(0, 48);
        tile.dataset.demoCategoryEnabled = String(item.enabled !== false);
        if (name) {
          tile.dataset.homeDemoCategory = name;
          tile.setAttribute('aria-label', name + ' — categoría de muestra, aún no vinculada');
          const label = tile.querySelector('.homepage-demo-category-copy strong');
          if (label) label.textContent = name;
        }
        if (orderedTiles.includes(tile) === false) orderedTiles.push(tile);
      });
      byKey.forEach(tile => { if (!orderedTiles.includes(tile)) orderedTiles.push(tile); });
      orderedTiles.forEach(tile => categoryGrid.appendChild(tile));
    }

    const editorial = root.querySelector('#homepageEditorialSections');
    if (editorial && Array.isArray(settings.sections)) {
      const byKey = new Map([...editorial.querySelectorAll('[data-home-section]')]
        .map(section => [section.dataset.homeSection, section]));
      const orderedSections = [];
      settings.sections.forEach(item => {
        if (!item || !byKey.has(item.key)) return;
        const section = byKey.get(item.key);
        section.hidden = item.enabled === false;
        section.dataset.demoProductCategories = Array.isArray(item.categories)
          ? item.categories.filter(key => ['corsets', 'lenceria', 'bodys', 'conjuntos'].includes(key)).join(',')
          : '';
        const label = String(item.name || '').trim().slice(0, 48);
        const title = section.querySelector('.homepage-section-heading h2');
        if (title && label) title.textContent = label;
        if (!orderedSections.includes(section)) orderedSections.push(section);
      });
      byKey.forEach(section => { if (!orderedSections.includes(section)) orderedSections.push(section); });
      orderedSections.forEach(section => editorial.appendChild(section));
    }
    root.dataset.homepageSettingsApplied = 'true';
  }

  function addDemoFavorites(root) {
    if (!root) return;
    root.querySelectorAll('.homepage-demo-product-card').forEach((card, index) => {
      if (!card.querySelector('[data-demo-favorite]')) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'homepage-demo-favorite';
        button.dataset.demoFavorite = String(index + 1);
        button.setAttribute('aria-label', 'Agregar a favoritos de demostración');
        button.setAttribute('aria-pressed', 'false');
        button.textContent = '♡';
        card.appendChild(button);
      }
      const copy = card.querySelector('.homepage-demo-product-copy');
      if (copy && !copy.querySelector('[data-demo-view-product]')) {
        const view = document.createElement('button');
        view.type = 'button';
        view.className = 'homepage-demo-view-details';
        view.dataset.demoViewProduct = 'true';
        view.textContent = 'Ver detalle';
        copy.appendChild(view);
      }
    });

    let dialog = root.querySelector('#homepageDemoProductDialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'homepageDemoProductDialog';
      dialog.className = 'homepage-demo-product-dialog';
      dialog.setAttribute('aria-labelledby', 'homepageDemoDialogTitle');
      const shell = document.createElement('div');
      shell.className = 'homepage-demo-dialog-shell';
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'homepage-demo-dialog-close';
      close.setAttribute('aria-label', 'Cerrar detalle');
      close.textContent = '×';
      const image = document.createElement('div');
      image.className = 'homepage-demo-dialog-image homepage-demo-product-art--reference-0';
      image.setAttribute('role', 'img');
      image.setAttribute('aria-label', 'Imagen ilustrativa de referencia');
      const content = document.createElement('div');
      content.className = 'homepage-demo-dialog-content';
      const eyebrow = document.createElement('span');
      eyebrow.className = 'homepage-demo-eyebrow';
      eyebrow.textContent = 'SIREVYA · VISTA PREVIA';
      const title = document.createElement('h2');
      title.id = 'homepageDemoDialogTitle';
      title.textContent = 'Producto de referencia';
      const note = document.createElement('p');
      note.className = 'homepage-demo-dialog-note';
      note.textContent = 'Esta tarjeta es ilustrativa. La fotografía comercial, variantes, disponibilidad y precio se mostrarán cuando el producto real quede conectado al catálogo.';
      const status = document.createElement('p');
      status.className = 'homepage-demo-dialog-status';
      status.setAttribute('role', 'status');
      status.textContent = 'No disponible para compra en la vista de demostración.';
      content.append(eyebrow, title, note, status);
      shell.append(close, image, content);
      dialog.appendChild(shell);
      root.appendChild(dialog);
      dialog.addEventListener('click', event => {
        if (event.target === dialog || event.target.closest('.homepage-demo-dialog-close')) dialog.close();
      });
      dialog.addEventListener('close', () => {
        const opener = dialog._sirevyaOpener;
        if (opener && opener.isConnected) opener.focus();
        dialog._sirevyaOpener = null;
      });
    }

    if (root.dataset.demoFavoritesBound === 'true') return;
    root.dataset.demoFavoritesBound = 'true';
    root.addEventListener('click', event => {
      const view = event.target.closest('[data-demo-view-product]');
      if (view) {
        const card = view.closest('.homepage-demo-product-card');
        const title = card?.querySelector('.homepage-demo-product-copy strong')?.textContent || 'Producto de referencia';
        const art = card?.querySelector('.homepage-demo-product-art');
        const dialogImage = dialog.querySelector('.homepage-demo-dialog-image');
        const dialogTitle = dialog.querySelector('#homepageDemoDialogTitle');
        if (dialogImage && art) {
          dialogImage.className = 'homepage-demo-dialog-image ' + [...art.classList].filter(name => name.startsWith('homepage-demo-product-art--reference-')).join(' ');
        }
        if (dialogTitle) dialogTitle.textContent = title;
        dialog._sirevyaOpener = view;
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
        return;
      }
      const favorite = event.target.closest('[data-demo-favorite]');
      if (!favorite) return;
      const active = favorite.getAttribute('aria-pressed') !== 'true';
      favorite.setAttribute('aria-pressed', String(active));
      favorite.textContent = active ? '♥' : '♡';
      favorite.setAttribute('aria-label', active ? 'Quitar de favoritos de demostración' : 'Agregar a favoritos de demostración');
      const count = root.querySelectorAll('[data-demo-favorite][aria-pressed="true"]').length;
      const countNode = root.querySelector('#demoFavoriteCount');
      if (countNode) countNode.textContent = String(count);
      applyDemoFilters(root);
      setDemoStatus(root, active
        ? 'Agregaste esta tarjeta a los favoritos temporales de la vista previa.'
        : 'Quitaste esta tarjeta de los favoritos temporales de la vista previa.');
    });
  }

  function apply() {
    if (!isSandboxDemo()) return;
    const root = document.getElementById('storefrontHomepage');
    if (!root || !root.classList.contains('homepage-visual-demo')) return;
    if (root.dataset.referenceLayoutApplied === 'true') return;
    root.dataset.referenceLayoutApplied = 'true';
    document.body.classList.add('sirevya-reference-layout');
    updateDemoTicker();
    addDemoHeader(root);
    addTopNavigation(root);

    const hero = root.querySelector('.homepage-demo-slide');
    if (hero) {
      const heroImage = hero.querySelector('.homepage-demo-hero-image');
      if (heroImage) heroImage.src = '/assets/homepage-demo-hero.webp';
      const heading = hero.querySelector('.homepage-slide-copy h2');
      setHeading(heading, 'Siéntete', 'Increíble');
      const paragraph = hero.querySelector('.homepage-slide-copy p');
      if (paragraph) paragraph.textContent = 'Corsets, bodys, conjuntos y más para resaltar tu estilo.';
      const cta = hero.querySelector('.homepage-cta');
      if (cta) cta.textContent = 'Descubrir colección';
      const index = hero.querySelector('.homepage-demo-hero-index');
      if (index) index.remove();
      const eyebrow = hero.querySelector('.homepage-demo-eyebrow');
      if (eyebrow) eyebrow.textContent = 'SIREVYA · MODA ÍNTIMA';
    }

    const categories = [
      { key: 'bodys', name: 'Bodys', art: 'bodys', enabled: true },
      { key: 'corsets', name: 'Corsets', art: 'corsets', enabled: true },
      { key: 'conjuntos', name: 'Conjuntos', art: 'conjuntos', enabled: true },
      { key: 'lenceria', name: 'Lencería', art: 'lenceria', enabled: false }
    ];
    root.querySelectorAll('.homepage-demo-category-tile').forEach((tile, index) => {
      const item = categories[index];
      if (!item) return;
      tile.dataset.homeDemoCategory = item.name;
      tile.dataset.homeDemoCategoryKey = item.key;
      tile.dataset.demoCategoryEnabled = String(item.enabled);
      tile.setAttribute('aria-pressed', 'false');
      tile.setAttribute('aria-label', item.name + ' — categoría de muestra, aún no vinculada');
      const art = tile.querySelector('.homepage-demo-category-art');
      if (art) {
        art.classList.remove('homepage-demo-art--corsets', 'homepage-demo-art--cinturillas', 'homepage-demo-art--cadenas', 'homepage-demo-art--camisones');
        art.classList.add('homepage-demo-art--' + item.art);
        art.setAttribute('aria-label', 'Imagen ilustrativa de ' + item.name);
      }
      const title = tile.querySelector('.homepage-demo-category-copy strong');
      if (title) title.textContent = item.name;
      const note = tile.querySelector('.homepage-demo-category-copy small');
      if (note) note.textContent = 'Explora la colección';
      const link = tile.querySelector('.homepage-demo-category-link');
      if (link) link.textContent = 'Ver colección →';
    });

    const categoryIntro = root.querySelector('.homepage-demo-section-intro');
    if (categoryIntro) {
      const title = categoryIntro.querySelector('h2');
      if (title) title.textContent = 'Explora por Categoría';
      const text = categoryIntro.querySelector('p');
      if (text) text.textContent = 'Encuentra las prendas que van contigo.';
    }

    root.querySelectorAll('.homepage-demo-editorial .homepage-section-heading h2').forEach(heading => {
      if (heading.textContent.trim() === 'Promociones') heading.textContent = 'Promociones para ti';
    });
    const editorial = document.getElementById('homepageEditorialSections');
    addFavoritesSection(editorial);
    addSectionNav(root, editorial);
    completeProductRails(root);
    addDemoFavorites(root);
    addCatalogToolbar(root, editorial);
    addSectionMoreButtons(root);
    addBackToTop(root);
    addTrustStrip(root, editorial);
    applyLocalHomepageSettings(root);
    applyDemoFilters(root);

    const status = root.querySelector('#homepageDemoStatus');
    if (status) status.textContent = 'Imágenes y tarjetas ilustrativas; productos, disponibilidad y precios reales aún no están conectados.';
    root.addEventListener('click', event => {
      const category = event.target.closest('[data-home-demo-category]');
      if (category) {
        const search = root.querySelector('#homepageDemoSearch');
        if (search) search.value = '';
        root.dataset.demoActiveCategory = root.dataset.demoActiveCategory === category.dataset.homeDemoCategoryKey ? '' : category.dataset.homeDemoCategoryKey;
        root.dataset.demoFavoritesOnly = 'false';
        const categorySelect = root.querySelector('[data-demo-toolbar-category]');
        if (categorySelect) categorySelect.value = root.dataset.demoActiveCategory;
        const result = applyDemoFilters(root);
        const first = root.querySelector('.homepage-demo-product-card:not([hidden])');
        if (first && root.dataset.demoActiveCategory) first.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
        setDemoStatus(root, result.activeCategory
          ? 'Mostrando la colección ilustrativa ' + category.dataset.homeDemoCategory + '. No representa inventario disponible.'
          : 'Mostrando todas las categorías de demostración.');
        return;
      }
    });
  }

  if (document.readyState === 'loading' || document.readyState === 'interactive') {
    document.addEventListener('DOMContentLoaded', apply, { once: true });
  } else {
    apply();
  }
})();
