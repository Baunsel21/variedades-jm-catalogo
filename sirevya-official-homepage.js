/* Official Sirevya editorial homepage.
   The public collection links are resolved from the live catalog only. */
(function () {
  'use strict';

  const CATEGORY_DEFINITIONS = [
    { key: 'corsets', label: 'Corsets', aliases: ['corset', 'corsets', 'corseteria'],
      image: '/assets/editorial/sirevya-collection-corsets.webp', alt: 'Colección de corsets Sirevya' },
    { key: 'lingerie', label: 'Lencería', aliases: ['lenceria', 'lingerie', 'ropa interior', 'brasier', 'brassier'],
      image: '/assets/editorial/sirevya-collection-lingerie.webp', alt: 'Colección de lencería Sirevya' },
    { key: 'bodys', label: 'Bodys', aliases: ['body', 'bodys', 'bodysuit', 'body cadenas'],
      image: '/assets/editorial/sirevya-collection-bodys.webp', alt: 'Colección de bodys Sirevya' }
  ];

  function make(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = String(text);
    return element;
  }

  function normalize(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .trim().toLocaleLowerCase('es-CO');
  }

  function scrollToCatalog() {
    const target = document.getElementById('catalogo');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function findCatalogCategory(products, definition) {
    const found = new Map();
    (Array.isArray(products) ? products : []).forEach(function (product) {
      const name = String(product && product.category || '').trim();
      const key = normalize(name);
      if (!key || found.has(key)) return;
      if (definition.aliases.some(function (alias) {
        const candidate = normalize(alias);
        return key === candidate || key.includes(candidate);
      })) found.set(key, name);
    });
    return [...found.values()].sort(function (a, b) {
      return a.localeCompare(b, 'es-CO', { sensitivity: 'base' });
    })[0] || '';
  }

  function renderHero() {
    const root = document.getElementById('sirevyaLiveHomepageHero');
    if (!root) return;
    if (heroSlideTimer) { window.clearInterval(heroSlideTimer); heroSlideTimer = null; }
    root.replaceChildren();
    const hero = make('div', 'sirevya-home-hero');
    const visuals = make('div', 'sirevya-home-visuals');
    const cover = make('div', 'sirevya-home-cover-art');
    const coverImage = make('img', 'sirevya-home-cover-image');
    const configuredBanners = (Array.isArray(activeHomepageConfig?.banners) ? activeHomepageConfig.banners : [])
      .filter(row => row && row.active === true)
      .sort((a,b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
    if (heroSlideIndex >= configuredBanners.length) heroSlideIndex = 0;
    const configuredBanner = configuredBanners[heroSlideIndex] || null;
    coverImage.src = configuredBanner?.image_url || '/assets/editorial/sirevya-hero-editorial.webp';
    coverImage.alt = configuredBanner?.alt_text || 'Modelo con corset vino de la colección editorial Sirevya';
    const presentation = activeHomepageConfig?.presentation?.[configuredBanner?.id] || {};
    const desktopPresentation = presentation.desktop || {};
    const mobilePresentation = presentation.mobile || {};
    const ratioValue = value => ({ wide: '16 / 9', landscape: '4 / 3', square: '1 / 1', portrait: '3 / 4', tall: '2 / 3' }[value] || '16 / 9');
    cover.style.aspectRatio = ratioValue(desktopPresentation.aspect_ratio || 'wide');
    cover.style.setProperty('--sirevya-mobile-aspect-ratio', ratioValue(mobilePresentation.aspect_ratio || 'portrait'));
    cover.style.setProperty('--sirevya-mobile-object-fit', mobilePresentation.object_fit || 'cover');
    cover.style.setProperty('--sirevya-mobile-object-position', mobilePresentation.object_position || '50% 50%');
    coverImage.style.objectFit = desktopPresentation.object_fit || 'cover';
    coverImage.style.objectPosition = desktopPresentation.object_position || '50% 50%';
    coverImage.loading = 'eager';
    coverImage.decoding = 'async';
    coverImage.fetchPriority = 'high';
    coverImage.addEventListener('error', function () {
      if (coverImage.dataset.fallbackApplied !== 'true') {
        coverImage.dataset.fallbackApplied = 'true';
        coverImage.src = '/assets/sirevya-home-hero.webp';
        return;
      }
      cover.classList.add('is-unavailable');
      coverImage.remove();
    });
    const videoUrl = String(configuredBanner?.video_url || '');
    if (configuredBanner?.media_type === 'video' && /^https:\/\/[^?\s#]+\.(mp4|webm)$/i.test(videoUrl)) {
      const video = make('video', 'sirevya-home-cover-video');
      video.src = videoUrl;
      video.poster = coverImage.src;
      video.autoplay = true;
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.setAttribute('aria-label', coverImage.alt);
      video.addEventListener('error', function () { video.remove(); coverImage.hidden = false; });
      coverImage.hidden = true;
      cover.appendChild(coverImage);
      cover.appendChild(video);
    } else if (configuredBanner?.mobile_image_url) {
      const picture = make('picture', 'sirevya-home-cover-picture');
      const source = make('source');
      source.media = '(max-width: 700px)';
      source.srcset = String(configuredBanner.mobile_image_url);
      picture.appendChild(source);
      picture.appendChild(coverImage);
      cover.appendChild(picture);
    } else {
      cover.appendChild(coverImage);
    }
    visuals.appendChild(cover);
    hero.appendChild(visuals);

    const copy = make('div', 'sirevya-home-copy');
    copy.appendChild(make('p', 'sirevya-home-kicker', 'SIREVYA · LENCERÍA Y CORSETS'));
    copy.appendChild(make('h2', 'sirevya-home-title', configuredBanner?.title || 'Tu estilo, a tu manera'));
    copy.appendChild(make('p', 'sirevya-home-description',
      configuredBanner?.subtitle || 'Corsets, lencería y bodys para realzar tu estilo.'));
    const actions = make('div', 'sirevya-home-actions');
    const primary = make('a', 'sirevya-home-cta', configuredBanner?.button_label || 'Explorar catálogo');
    const bannerLinkType = configuredBanner?.link_type || 'catalog';
    primary.href = bannerLinkType === 'url' && /^https:\/\//i.test(configuredBanner?.external_url || '')
      ? configuredBanner.external_url : '#catalogo';
    primary.addEventListener('click', function (event) {
      if (bannerLinkType === 'url') return;
      event.preventDefault();
      if (bannerLinkType === 'product' && configuredBanner?.link_product_id
          && typeof window.openProductDetail === 'function') {
        window.openProductDetail(String(configuredBanner.link_product_id), event);
        return;
      }
      if (bannerLinkType === 'category' && configuredBanner?.link_category_id) {
        const category = (activeHomepageConfig?.categories || []).find(row =>
          String(row.category_id) === String(configuredBanner.link_category_id));
        if (category?.category_name && typeof window.selectCategory === 'function') {
          window.selectCategory(String(category.category_name));
          scrollToCatalog();
          return;
        }
      }
      if (bannerLinkType === 'section' && configuredBanner?.link_section_key) {
        const section = document.getElementById('sirevya-home-section-' + String(configuredBanner.link_section_key));
        if (section) { section.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      }
      scrollToCatalog();
    });
    actions.appendChild(primary);
    copy.appendChild(actions);
    hero.appendChild(copy);
    root.hidden = false;
    root.appendChild(hero);
    if (configuredBanners.length > 1) {
      const controls = make('div', 'sirevya-home-carousel-controls');
      const previous = make('button', 'sirevya-home-carousel-arrow', '‹');
      previous.type = 'button';
      previous.setAttribute('aria-label', 'Banner anterior');
      previous.addEventListener('click', function () {
        heroSlideIndex = (heroSlideIndex - 1 + configuredBanners.length) % configuredBanners.length;
        renderHero();
      });
      controls.appendChild(previous);
      const indicators = make('div', 'sirevya-home-carousel-indicators');
      configuredBanners.forEach(function (banner, index) {
        const dot = make('button', index === heroSlideIndex ? 'is-active' : '', '');
        dot.type = 'button';
        dot.setAttribute('aria-label', 'Mostrar banner ' + String(index + 1));
        dot.setAttribute('aria-current', index === heroSlideIndex ? 'true' : 'false');
        dot.addEventListener('click', function () { heroSlideIndex = index; renderHero(); });
        indicators.appendChild(dot);
      });
      controls.appendChild(indicators);
      const next = make('button', 'sirevya-home-carousel-arrow', '›');
      next.type = 'button';
      next.setAttribute('aria-label', 'Banner siguiente');
      next.addEventListener('click', function () {
        heroSlideIndex = (heroSlideIndex + 1) % configuredBanners.length;
        renderHero();
      });
      controls.appendChild(next);
      root.appendChild(controls);
      const interval = Math.max(2500, Math.min(30000, Number(activeHomepageConfig?.slide_interval_ms) || 7000));
      if (!isConnectedEditorPreview() && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        heroSlideTimer = window.setInterval(function () {
          heroSlideIndex = (heroSlideIndex + 1) % configuredBanners.length;
          renderHero();
        }, interval);
      }
    }
  }

  function renderCategories(products, configuredOrder) {
    const root = document.getElementById('sirevyaCategoryShowcase');
    if (!root) return;
    const configuredCategories = (Array.isArray(activeHomepageConfig?.categories) ? activeHomepageConfig.categories : [])
      .filter(row => row && row.active === true)
      .sort((a,b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
    const entries = configuredCategories.length
      ? configuredCategories.map(function (row, defaultOrder) {
          const categoryName = String(row.category_name || '').trim();
          return categoryName ? {
            definition: { key: String(row.category_id), label: String(row.display_name || categoryName),
              image: String(row.image_url || ''), alt: String(row.alt_text || row.display_name || categoryName) },
            categoryName, defaultOrder
          } : null;
        }).filter(Boolean)
      : CATEGORY_DEFINITIONS.map(function (definition, defaultOrder) {
      const categoryName = findCatalogCategory(products, definition);
      return categoryName ? { definition, categoryName, defaultOrder } : null;
    }).filter(Boolean);

    const order = new Map((Array.isArray(configuredOrder) ? configuredOrder : [])
      .map(function (name, index) { return [normalize(name), index]; }));
    entries.sort(function (left, right) {
      const leftConfigured = order.has(normalize(left.categoryName));
      const rightConfigured = order.has(normalize(right.categoryName));
      if (leftConfigured && rightConfigured) return order.get(normalize(left.categoryName)) - order.get(normalize(right.categoryName));
      if (leftConfigured !== rightConfigured) return leftConfigured ? -1 : 1;
      return left.defaultOrder - right.defaultOrder;
    });

    if (!entries.length) {
      root.hidden = true;
      root.replaceChildren();
      return;
    }
    root.hidden = false;
    root.replaceChildren();
    const heading = make('div', 'sirevya-category-showcase-head');
    heading.appendChild(make('h2', '', 'Nuestras colecciones'));
    heading.appendChild(make('p', '', 'Encuentra tu estilo en cada colección'));
    root.appendChild(heading);

    const grid = make('div', 'sirevya-category-grid');
    entries.forEach(function (entry, index) {
      const definition = entry.definition;
      const button = make('button', 'sirevya-category-card' + (index === 0 ? ' sirevya-category-card--large' : ''));
      button.type = 'button';
      button.setAttribute('aria-label', 'Ver categoría ' + entry.categoryName);
      button.dataset.category = entry.categoryName;
      const image = make('img');
      image.src = definition.image;
      image.alt = definition.alt;
      image.loading = 'lazy';
      image.decoding = 'async';
      image.addEventListener('error', function () {
        image.remove();
        button.classList.add('sirevya-category-card--text-only');
      });
      button.appendChild(image);
      button.appendChild(make('span', '', definition.label));
      button.addEventListener('click', function () {
        if (typeof window.selectCategory === 'function') {
          window.selectCategory(entry.categoryName);
          scrollToCatalog();
        } else scrollToCatalog();
      });
      grid.appendChild(button);
    });
    root.appendChild(grid);
  }

  function renderConfiguredSections(products) {
    const root = document.getElementById('sirevyaHomepageSections');
    if (!root) return;
    root.replaceChildren();
    const rows = (Array.isArray(activeHomepageConfig?.sections) ? activeHomepageConfig.sections : [])
      .filter(row => row && row.active === true && row.key !== 'favorites')
      .sort((a,b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
    const byId = new Map((Array.isArray(products) ? products : []).map(product => [String(product.id || ''), product]));
    rows.forEach(function (section) {
      const selected = (Array.isArray(section.product_ids) ? section.product_ids : [])
        .map(id => byId.get(String(id))).filter(Boolean)
        .slice(0, Math.max(1, Math.min(12, Number(section.product_limit) || 8)));
      if (!selected.length) return;
      const block = make('section', 'sirevya-configured-section');
      block.id = 'sirevya-home-section-' + String(section.key || '');
      const head = make('div', 'sirevya-configured-section-head');
      head.appendChild(make('h2', '', String(section.title || 'Colección')));
      if (section.show_view_more === true) {
        const more = make('a', 'sirevya-configured-section-more', 'Ver catálogo');
        more.href = '#catalogo';
        more.addEventListener('click', function (event) { event.preventDefault(); scrollToCatalog(); });
        head.appendChild(more);
      }
      block.appendChild(head);
      const grid = make('div', section.layout === 'grid' ? 'sirevya-configured-products is-grid' : 'sirevya-configured-products');
      selected.forEach(function (product) {
        const card = make('button', 'sirevya-configured-product');
        card.type = 'button';
        card.addEventListener('click', function (event) {
          if (typeof window.openProductDetail === 'function') window.openProductDetail(String(product.id), event);
          else scrollToCatalog();
        });
        if (product.image) {
          const image = make('img');
          image.src = String(product.image);
          image.alt = String(product.name || 'Producto Sirevya');
          image.loading = 'lazy';
          image.decoding = 'async';
          card.appendChild(image);
        }
        card.appendChild(make('span', 'sirevya-configured-product-name', String(product.name || 'Producto')));
        card.appendChild(make('strong', 'sirevya-configured-product-price', String(product.price || '')));
        grid.appendChild(card);
      });
      block.appendChild(grid);
      root.appendChild(block);
    });
    root.hidden = !root.childElementCount;
  }

  let lastCatalogSignature = '';
  let lastProducts = [];
  let lastCategoryOrder = [];
  let suppressHero = false;
  let suppressCategories = false;
  let homepageConfigLoaded = false;
  let homepageConfigPromise = null;
  let activeHomepageConfig = null;
  let heroSlideTimer = null;
  let heroSlideIndex = 0;
  let previewBannerSignature = null;
  let previewCategorySignature = null;
  let previewSectionSignature = null;

  function isConnectedEditorPreview() {
    return window.parent !== window
      && new URLSearchParams(window.location.search).get('editor-preview') === '1';
  }

  async function loadPublicHomepageConfig(products) {
    if (homepageConfigLoaded || homepageConfigPromise) return homepageConfigPromise;
    homepageConfigPromise = (async function () {
      try {
        if (typeof sb === 'undefined' || !sb || typeof sb.rpc !== 'function') return;
        const response = await sb.rpc('get_public_homepage_config');
        if (response && response.error) throw response.error;
        const config = response && response.data;
        if (!config || typeof config !== 'object') return;
        activeHomepageConfig = config;
        heroSlideIndex = 0;
        homepageConfigLoaded = true;
        const activeCategories = Array.isArray(config.categories) ? config.categories : [];
        if (activeCategories.length) {
          window.__sirevyaHomepageCategoryOrder = activeCategories
            .slice().sort((a,b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
            .map(row => String(row.category_name || '').trim()).filter(Boolean);
        }
        lastCatalogSignature = '';
        window.renderSirevyaOfficialHomepage(Array.isArray(products) ? products : lastProducts);
      } catch (error) {
        console.warn('No se pudo cargar la configuración pública de portada; se conserva el diseño editorial integrado.', error);
      } finally {
        homepageConfigPromise = null;
      }
    })();
    return homepageConfigPromise;
  }

  window.renderSirevyaOfficialHomepage = function (products) {
    const normalized = Array.isArray(products) ? products : [];
    const configuredOrder = Array.isArray(window.__sirevyaHomepageCategoryOrder)
      ? window.__sirevyaHomepageCategoryOrder.map(function (name) { return String(name || ''); })
      : [];
    lastProducts = normalized;
    lastCategoryOrder = configuredOrder;
    const signature = JSON.stringify({
      products: normalized.map(function (item) {
        return [String(item && item.id || ''), String(item && item.category || '')];
      }),
      categoryOrder: configuredOrder
    });
    if (signature === lastCatalogSignature) { if (!homepageConfigLoaded) void loadPublicHomepageConfig(normalized); return; }
    lastCatalogSignature = signature;

    if (!suppressHero) renderHero();
    else {
      const hero = document.getElementById('sirevyaLiveHomepageHero');
      if (hero) hero.hidden = true;
    }
    if (!suppressCategories) renderCategories(normalized, configuredOrder);
    else {
      const categories = document.getElementById('sirevyaCategoryShowcase');
      if (categories) categories.hidden = true;
    }
    renderConfiguredSections(normalized);
    if (!homepageConfigLoaded) void loadPublicHomepageConfig(normalized);
    else {
      const categories = document.getElementById('sirevyaCategoryShowcase');
      if (categories) categories.hidden = true;
    }
  };


  window.addEventListener('message', function (event) {
    if (event.origin !== window.location.origin || event.source !== window.parent) return;
    const message = event.data;
    if (!message || message.type !== 'SIREVYA_HOME_PREVIEW_CONFIG'
        || !message.config || typeof message.config !== 'object'
        || !Array.isArray(message.catalog)) return;

    const previousBanners = (Array.isArray(activeHomepageConfig?.banners) ? activeHomepageConfig.banners : [])
      .filter(row => row && row.active === true)
      .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
    const currentBannerId = previousBanners[heroSlideIndex]?.id || '';

    activeHomepageConfig = message.config;
    homepageConfigLoaded = true;
    lastProducts = message.catalog;
    lastCategoryOrder = Array.isArray(window.__sirevyaHomepageCategoryOrder)
      ? window.__sirevyaHomepageCategoryOrder.map(name => String(name || ''))
      : [];
    lastCatalogSignature = JSON.stringify({
      products: lastProducts.map(item => [
        String(item && item.id || ''),
        String(item && item.category || '')
      ]),
      categoryOrder: lastCategoryOrder
    });

    const nextBanners = (Array.isArray(activeHomepageConfig.banners) ? activeHomepageConfig.banners : [])
      .filter(row => row && row.active === true)
      .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
    const preservedIndex = nextBanners.findIndex(row => String(row.id || '') === String(currentBannerId));
    heroSlideIndex = preservedIndex >= 0
      ? preservedIndex
      : Math.min(heroSlideIndex, Math.max(0, nextBanners.length - 1));

    const nextBannerSignature = JSON.stringify({
      banners: activeHomepageConfig.banners || [],
      presentation: activeHomepageConfig.presentation || {},
      slide_interval_ms: activeHomepageConfig.slide_interval_ms
    });
    const nextCategorySignature = JSON.stringify({
      categories: activeHomepageConfig.categories || [],
      labels: activeHomepageConfig.labels || {},
      catalog: lastProducts
    });
    const nextSectionSignature = JSON.stringify({
      sections: activeHomepageConfig.sections || [],
      labels: activeHomepageConfig.labels || {},
      catalog: lastProducts
    });

    if (nextBannerSignature !== previewBannerSignature) {
      previewBannerSignature = nextBannerSignature;
      if (!suppressHero) renderHero();
    }
    if (nextCategorySignature !== previewCategorySignature) {
      previewCategorySignature = nextCategorySignature;
      if (!suppressCategories) renderCategories(lastProducts, lastCategoryOrder);
    }
    if (nextSectionSignature !== previewSectionSignature) {
      previewSectionSignature = nextSectionSignature;
      renderConfiguredSections(lastProducts);
    }
  });

  window.setSirevyaOfficialHomepageVisibility = function (visibility) {
    const next = visibility || {};
    const nextHero = next.hero === true;
    const nextCategories = next.categories === true;
    if (nextHero === suppressHero && nextCategories === suppressCategories) return;
    suppressHero = nextHero;
    suppressCategories = nextCategories;
    if (suppressHero) {
      if (heroSlideTimer) { window.clearInterval(heroSlideTimer); heroSlideTimer = null; }
      const hero = document.getElementById('sirevyaLiveHomepageHero');
      if (hero) hero.hidden = true;
    } else renderHero();
    renderConfiguredSections(lastProducts);
    if (suppressCategories) {
      const categories = document.getElementById('sirevyaCategoryShowcase');
      if (categories) categories.hidden = true;
    } else renderCategories(lastProducts, lastCategoryOrder);
  };

  if (Array.isArray(window.__sirevyaHomepagePendingProducts)) {
    window.renderSirevyaOfficialHomepage(window.__sirevyaHomepagePendingProducts);
    delete window.__sirevyaHomepagePendingProducts;
  }
}());
