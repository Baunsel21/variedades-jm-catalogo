(function () {
  'use strict';

  const SECTION_KEYS = new Set(['best_sellers', 'promotions', 'favorites', 'special_offers']);
  const NON_COMMERCIAL_PRODUCT_CODES = new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002']);
  const LINK_TYPES = new Set(['none', 'catalog', 'product', 'category', 'section', 'url']);
  let configPromise = null;
  let homepageConfig = null;
  let bannerSignature = null;
  let categorySignature = null;
  let sectionSignature = null;
  let activeSlideIndex = 0;
  let autoplayTimer = 0;
  let pointerStart = null;
  let sliderHovered = false;
  let sliderFocused = false;
  let autoplayPausedByUser = false;
  let sliderInViewport = true;
  let reducedMotionQuery = null;

  try {
    reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (typeof reducedMotionQuery.addEventListener === 'function') {
      reducedMotionQuery.addEventListener('change', syncAutoplay);
    } else if (typeof reducedMotionQuery.addListener === 'function') {
      reducedMotionQuery.addListener(syncAutoplay);
    }
  } catch (_) {
    reducedMotionQuery = null;
  }

  document.addEventListener('visibilitychange', () => {
    syncAutoplay();
    retryHomepageConfigIfNeeded();
  });
  window.addEventListener('online', retryHomepageConfigIfNeeded);
  window.addEventListener('pageshow', retryHomepageConfigIfNeeded);
  document.addEventListener('DOMContentLoaded', () => {
    const buildTarget = document.querySelector('meta[name="sirevya-build-target"]')?.getAttribute('content');
    const visualDemoRequested = isSandboxStorefrontPage() && buildTarget === 'preview-offline';
    if (visualDemoRequested) {
      refreshStorefrontHomepage();
      return;
    }
    if (typeof catalogInitialLoadComplete !== 'undefined' && catalogInitialLoadComplete) refreshStorefrontHomepage();
  }, { once: true });

  function html(value) {
    return typeof esc === 'function' ? esc(value) : String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function safeHttpsUrl(value) {
    const raw = String(value ?? '').trim();
    if (!/^https:\/\//i.test(raw)) return '';
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return '';
      return parsed.href;
    } catch (_) {
      return '';
    }
  }

  function safeVideoUrl(value) {
    const safe = safeHttpsUrl(value);
    if (!safe) return '';
    try {
      const url = new URL(safe);
      return !url.search && !url.hash && /\.(mp4|webm)$/i.test(url.pathname) ? url.href : '';
    } catch (_) {
      return '';
    }
  }

  function bindHomepageImageFallbacks(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    root.querySelectorAll('img[data-homepage-fallback]').forEach((image) => {
      if (image.dataset.homepageFallbackBound === 'true') return;
      image.dataset.homepageFallbackBound = 'true';
      image.addEventListener('error', () => {
        if (!image.parentNode || image.dataset.homepageFallbackApplied === 'true') return;
        image.dataset.homepageFallbackApplied = 'true';
        const kind = String(image.dataset.homepageFallback || 'product');
        const fallback = document.createElement('span');
        const fallbackClass = kind === 'hero' ? 'homepage-slide-image-fallback' : kind === 'category' ? 'homepage-category-image-fallback' : 'homepage-product-no-image';
        fallback.className = fallbackClass + ' homepage-image-fallback';
        fallback.setAttribute('role', 'img');
        fallback.setAttribute('aria-label', String(image.alt || 'Fotografía') + ' (imagen no disponible)');
        fallback.textContent = 'Imagen no disponible';
        image.replaceWith(fallback);
      }, { once: true });
    });
  }

  function numericSortOrder(row) {
    const value = Number(row?.sort_order);
    return Number.isFinite(value) ? value : 0;
  }

  function sortRows(rows) {
    return [...rows].sort((left, right) => numericSortOrder(left) - numericSortOrder(right));
  }

  function normalizeConfig(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1) return null;
    if (!Array.isArray(value.banners) || !Array.isArray(value.categories) || !Array.isArray(value.sections)) return null;
    const rawInterval = Number(value.slide_interval_ms);
    const slideInterval = Number.isSafeInteger(rawInterval) && rawInterval > 0
      ? Math.min(rawInterval, 2147483647)
      : 5000;
    return {
      slide_interval_ms: slideInterval,
      banners: sortRows(value.banners.filter((row) => row && typeof row === 'object' && row.active === true && LINK_TYPES.has(row.link_type))),
      categories: sortRows(value.categories.filter((row) => row && typeof row === 'object' && row.active === true)),
      sections: sortRows(value.sections.filter((row) => row && typeof row === 'object' && row.active === true && SECTION_KEYS.has(row.key)))
    };
  }

  function node(id) {
    return document.getElementById(id);
  }

  function productById(id) {
    return Array.isArray(productos) ? productos.find((product) => String(product?.id ?? '') === String(id ?? '')) || null : null;
  }

  function isCommercialHomepageProduct(product) {
    const code = String(product?.code ?? '').trim().toUpperCase();
    const name = String(product?.name ?? product?.product_name ?? product?.title ?? '').trim();
    return !NON_COMMERCIAL_PRODUCT_CODES.has(code) && !/^producto sandbox [ab]$/i.test(name);
  }

  function resolveCategoryName(banner) {
    const direct = String(banner?.link_category_name ?? '').trim();
    if (direct) return direct;
    const categoryId = String(banner?.link_category_id ?? '').trim();
    if (!categoryId || !homepageConfig) return '';
    const match = homepageConfig.categories.find((category) => String(category?.category_id ?? '') === categoryId);
    return String(match?.category_name ?? '').trim();
  }

  function bannerAction(banner) {
    if (!banner || !homepageConfig) return null;
    switch (banner.link_type) {
      case 'catalog':
        return { type: 'catalog' };
      case 'product': {
        const id = String(banner.link_product_id ?? '').trim();
        const product = id ? productById(id) : null;
        return product && isCommercialHomepageProduct(product) ? { type: 'product', id } : null;
      }
      case 'category': {
        const categoryName = resolveCategoryName(banner);
        return categoryName ? { type: 'category', categoryName } : null;
      }
      case 'section': {
        const key = String(banner.link_section_key ?? '').trim();
        return SECTION_KEYS.has(key) && homepageConfig.sections.some((section) => section.key === key && section.active === true && String(section.title ?? '').trim() && ['rail', 'grid'].includes(section.layout) && sectionProducts(section).length > 0)
          ? { type: 'section', key }
          : null;
      }
      case 'url': {
        const url = safeHttpsUrl(banner.external_url);
        return url ? { type: 'url', url } : null;
      }
      default:
        return null;
    }
  }

  function bannerActionMarkup(banner) {
    const label = String(banner?.button_label ?? '').trim();
    const action = bannerAction(banner);
    if (!label || !action) return '';
    if (action.type === 'url') {
      return `<a class="homepage-cta" href="${html(action.url)}" target="_blank" rel="noopener noreferrer">${html(label)}</a>`;
    }
    const target = action.type === 'product' ? ` data-product-id="${html(action.id)}"`
      : action.type === 'category' ? ` data-category-name="${html(action.categoryName)}"`
        : action.type === 'section' ? ` data-section-key="${html(action.key)}"` : '';
    return `<button type="button" class="homepage-cta" data-home-action="${html(action.type)}"${target}>${html(label)}</button>`;
  }

  function bannerMarkup(banner, index, count) {
    count = homepageConfig.banners.length;
    const title = String(banner.title ?? '').trim();
    const subtitle = String(banner.subtitle ?? '').trim();
    const desktopImage = safeHttpsUrl(banner.image_url);
    const mobileImage = safeHttpsUrl(banner.mobile_image_url);
    const alt = String(banner.alt_text ?? '').trim() || title;
    const loading = index === 0 ? 'eager' : 'lazy';
    const priority = index === 0 ? ' fetchpriority="high"' : '';
    const videoUrl = banner.media_type === 'video' ? safeVideoUrl(banner.video_url) : '';
    const isMobileViewport = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(max-width: 760px)').matches;
    const poster = isMobileViewport ? mobileImage || desktopImage : desktopImage || mobileImage;
    const videoType = /\.webm$/i.test(new URL(videoUrl || 'https://invalid.example/video.mp4').pathname) ? 'video/webm' : 'video/mp4';
    const picture = videoUrl
      ? `<video class="homepage-slide-video" data-homepage-video="true" muted loop playsinline preload="none"${poster ? ` poster="${html(poster)}"` : ''} aria-hidden="true"><source src="${html(videoUrl)}" type="${videoType}"></video>`
      : desktopImage
      ? `<picture>${mobileImage && mobileImage !== desktopImage ? `<source media="(max-width: 760px)" srcset="${html(mobileImage)}">` : ''}<img class="homepage-slide-image" data-homepage-fallback="hero" src="${html(desktopImage)}" alt="${html(alt)}" loading="${loading}" decoding="async"${priority}></picture>`
      : '';
    const action = bannerActionMarkup(banner);
    return `<article class="homepage-slide${index === 0 ? ' is-active' : ''}" data-home-slide="${index}" role="group" aria-roledescription="slide" aria-label="${index + 1} de ${count}" aria-hidden="${index === 0 ? 'false' : 'true'}"${index === 0 ? '' : ' hidden'}>${picture}<div class="homepage-slide-shade" aria-hidden="true"></div><div class="homepage-slide-copy">${title ? `<h2>${html(title)}</h2>` : ''}${subtitle ? `<p>${html(subtitle)}</p>` : ''}${action}</div></article>`;
  }

  function renderBannerArea() {
    const region = node('homepageBannerRegion');
    const slider = node('homepageSlider');
    if (!region || !slider) return;
    const banners = homepageConfig.banners;
    const signature = JSON.stringify([
      banners.map((banner) => [banner.id, banner.title, banner.subtitle, banner.image_url, banner.mobile_image_url, banner.media_type, banner.video_url, banner.alt_text, banner.button_label, banner.link_type, banner.link_product_id, banner.link_category_id, banner.link_category_name, banner.link_section_key, banner.external_url, banner.sort_order]),
      Array.isArray(productos) ? productos.map((product) => String(product?.id ?? '')).sort() : []
    ]);
    if (signature === bannerSignature) return;
    bannerSignature = signature;
    clearTimeout(autoplayTimer);
    autoplayTimer = 0;
    activeSlideIndex = 0;
    const slidesMarkup = banners.map((banner, index) => bannerMarkup(banner, index, banners.length)).join('');
    const dotsMarkup = banners.map((_, index) => `<button type="button" class="homepage-slider-dot${index === 0 ? ' is-active' : ''}" data-slide-index="${index}" aria-label="Mostrar diapositiva ${index + 1}" aria-pressed="${index === 0 ? 'true' : 'false'}"></button>`).join('');
    const controlsMarkup = banners.length > 1
      ? `<div class="homepage-slider-controls"><button type="button" id="homepageSliderToggle" class="homepage-slider-toggle" data-slider-toggle aria-label="Pausar rotación automática">Pausar</button><button type="button" class="homepage-slider-arrow" data-slide-step="-1" aria-label="Diapositiva anterior">‹</button><div class="homepage-slider-dots" role="group" aria-label="Diapositivas">${dotsMarkup}</div><button type="button" class="homepage-slider-arrow" data-slide-step="1" aria-label="Diapositiva siguiente">›</button></div>`
      : '';
    slider.innerHTML = slidesMarkup + controlsMarkup;
    region.hidden = banners.length === 0;
    syncSliderFocusState(slider);
    if (!banners.length) sliderHovered = false;
    if (banners.length) {
      bindHomepageImageFallbacks(slider);
      observeSliderVisibility(slider);
      bindSlider(slider);
      syncAutoplay();
    }
  }

  function bindSlider(slider) {
    if (slider.dataset.homepageWired === 'true') return;
    slider.dataset.homepageWired = 'true';
    slider.addEventListener('click', (event) => {
      const toggle = event.target.closest('[data-slider-toggle]');
      if (toggle) {
        toggleAutoplay();
        return;
      }
      const step = event.target.closest('[data-slide-step]');
      if (step) {
        changeSlide(Number(step.dataset.slideStep) || 0);
        return;
      }
      const dot = event.target.closest('[data-slide-index]');
      if (dot) {
        showSlide(Number(dot.dataset.slideIndex) || 0);
        return;
      }
      const action = event.target.closest('[data-home-action]');
      if (action) handleBannerAction(action, event);
    });
    slider.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        changeSlide(-1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        changeSlide(1);
      }
    });
    slider.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'touch' || event.pointerType === 'pen') pointerStart = { x: event.clientX, y: event.clientY };
    }, { passive: true });
    slider.addEventListener('pointerup', (event) => {
      if (!pointerStart) return;
      const dx = event.clientX - pointerStart.x;
      const dy = event.clientY - pointerStart.y;
      pointerStart = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) changeSlide(dx < 0 ? 1 : -1);
    }, { passive: true });
    slider.addEventListener('pointercancel', () => { pointerStart = null; });
    slider.addEventListener('mouseenter', () => { sliderHovered = true; syncAutoplay(); });
    slider.addEventListener('mouseleave', () => { sliderHovered = false; syncAutoplay(); });
    slider.addEventListener('focusin', () => { sliderFocused = true; syncAutoplay(); });
    slider.addEventListener('focusout', (event) => {
      if (!slider.contains(event.relatedTarget)) {
        sliderFocused = false;
        syncAutoplay();
      }
    });
  }

  function updateSlideState() {
    const slider = node('homepageSlider');
    if (!slider) return;
    const slides = [...slider.querySelectorAll('[data-home-slide]')];
    const dots = [...slider.querySelectorAll('[data-slide-index]')];
    if (!slides.length) return;
    activeSlideIndex = ((activeSlideIndex % slides.length) + slides.length) % slides.length;
    slides.forEach((slide, index) => {
      const active = index === activeSlideIndex;
      slide.hidden = !active;
      slide.classList.toggle('is-active', active);
      slide.setAttribute('aria-hidden', String(!active));
    });
    dots.forEach((dot, index) => {
      const active = index === activeSlideIndex;
      dot.classList.toggle('is-active', active);
      dot.setAttribute('aria-pressed', String(active));
    });
    syncVideoPlayback();
  }

  function syncVideoPlayback() {
    const slider = node('homepageSlider');
    if (!slider) return;
    const canPlay = !document.hidden && sliderInViewport && !reducedMotionEnabled() && !autoplayPausedByUser;
    slider.querySelectorAll('video[data-homepage-video]').forEach((video) => {
      const active = video.closest('[data-home-slide]')?.classList.contains('is-active') === true;
      if (active && canPlay) {
        if (video.dataset.homepageLoadRequested !== 'true') {
          video.dataset.homepageLoadRequested = 'true';
          video.preload = 'metadata';
          try {
            if (typeof video.load === 'function') video.load();
          } catch (_) {
            video.dataset.homepageLoadRequested = 'false';
          }
        }
        const playback = video.play();
        if (playback && typeof playback.catch === 'function') playback.catch(() => {});
      } else {
        video.pause();
      }
    });
  }

  function showSlide(index) {
    const slides = node('homepageSlider')?.querySelectorAll('[data-home-slide]') || [];
    if (!slides.length) return;
    activeSlideIndex = ((index % slides.length) + slides.length) % slides.length;
    updateSlideState();
    syncAutoplay();
  }

  function changeSlide(step) {
    showSlide(activeSlideIndex + step);
  }

  function reducedMotionEnabled() {
    try {
      return !!reducedMotionQuery?.matches;
    } catch (_) {
      return false;
    }
  }

  function syncSliderFocusState(slider) {
    sliderFocused = !!slider && !!document.activeElement && slider.contains(document.activeElement);
  }

  function observeSliderVisibility(slider) {
    if (!slider || slider.dataset.homepageVisibilityObserved === 'true') return;
    if (typeof IntersectionObserver !== 'function') {
      sliderInViewport = true;
      return;
    }
    try {
      sliderInViewport = false;
      const observer = new IntersectionObserver((entries) => {
        const entry = entries.find((item) => item.target === slider);
        if (!entry) return;
        sliderInViewport = entry.isIntersecting === true && entry.intersectionRatio >= 0.1;
        syncAutoplay();
      }, { threshold: [0, 0.1] });
      observer.observe(slider);
      slider.dataset.homepageVisibilityObserved = 'true';
    } catch (_) {
      sliderInViewport = true;
    }
  }

  function syncAutoplayToggle() {
    const button = node('homepageSliderToggle');
    if (!button) return;
    const reducedMotion = reducedMotionEnabled();
    button.hidden = reducedMotion;
    const paused = autoplayPausedByUser || reducedMotion;
    button.textContent = paused ? 'Reanudar' : 'Pausar';
    button.setAttribute('aria-label', paused ? 'Reanudar rotación automática' : 'Pausar rotación automática');
    button.setAttribute('aria-pressed', String(paused));
  }

  function toggleAutoplay() {
    if (reducedMotionEnabled()) return;
    autoplayPausedByUser = !autoplayPausedByUser;
    syncAutoplay();
  }

  function syncAutoplay() {
    clearTimeout(autoplayTimer);
    autoplayTimer = 0;
    const slider = node('homepageSlider');
    syncVideoPlayback();
    syncAutoplayToggle();
    if (!slider || slider.hidden || document.hidden || !sliderInViewport || sliderHovered || sliderFocused || reducedMotionEnabled() || autoplayPausedByUser) return;
    if (slider.querySelectorAll('[data-home-slide]').length < 2) return;
    const delay = homepageConfig?.slide_interval_ms;
    if (!Number.isSafeInteger(delay) || delay <= 0) return;
    autoplayTimer = window.setTimeout(() => {
      autoplayTimer = 0;
      changeSlide(1);
    }, delay);
  }

  function scrollToElementWithStickyOffset(target) {
    if (!target || typeof target.getBoundingClientRect !== 'function') return;
    const header = document.querySelector('header.top');
    const categoryPanel = document.querySelector('.categoryPanel');
    const headerHeight = header && !header.hidden
      ? Math.max(0, Number(header.getBoundingClientRect()?.height) || 0)
      : 0;
    const categoryHeight = categoryPanel && !categoryPanel.hidden
      ? Math.max(0, Number(categoryPanel.getBoundingClientRect()?.height) || 0)
      : 0;
    const targetTop = Number(target.getBoundingClientRect()?.top);
    if (!Number.isFinite(targetTop)) return;
    const pageOffset = Number(window.pageYOffset) || 0;
    const top = Math.max(0, targetTop + pageOffset - headerHeight - categoryHeight - 10);
    window.scrollTo({ top, behavior: reducedMotionEnabled() ? 'auto' : 'smooth' });
  }

  function scrollToCatalog() {
    const catalog = node('catalogo');
    if (!catalog) return;
    scrollToElementWithStickyOffset(catalog);
  }

  function handleBannerAction(button, event) {
    const action = button.dataset.homeAction;
    if (action === 'catalog') {
      event.preventDefault();
      scrollToCatalog();
    } else if (action === 'product') {
      if (button.dataset.productId && typeof openProductDetail === 'function') openProductDetail(button.dataset.productId, event);
    } else if (action === 'category') {
      if (button.dataset.categoryName && typeof selectCategory === 'function') {
        event.preventDefault();
        selectCategory(button.dataset.categoryName);
      }
    } else if (action === 'section') {
      event.preventDefault();
      const section = node(`homepage-section-${button.dataset.sectionKey}`);
      if (section) scrollToElementWithStickyOffset(section);
    }
  }

  function renderFeaturedCategories() {
    const region = node('homepageFeaturedCategories');
    const grid = node('homepageCategoryTiles');
    if (!region || !grid) return;
    const categoryKey = (value) => String(value ?? '').trim().normalize('NFC').toLocaleLowerCase('es-CO');
    const commercialCategoryNames = new Set((Array.isArray(productos) ? productos : [])
      .filter(isCommercialHomepageProduct)
      .map((product) => categoryKey(product?.category))
      .filter(Boolean));
    const categories = homepageConfig.categories.filter((category) => category.active === true && category.is_featured === true && String(category.category_name ?? '').trim() && String(category.display_name ?? '').trim() && commercialCategoryNames.has(categoryKey(category.category_name)));
    const signature = JSON.stringify(categories.map((category) => [category.category_id, category.category_name, category.display_name, category.image_url, category.alt_text, category.sort_order]));
    if (signature === categorySignature) return;
    categorySignature = signature;
    grid.innerHTML = categories.map((category) => {
      const name = String(category.display_name ?? '').trim();
      const image = safeHttpsUrl(category.image_url);
      const alt = String(category.alt_text ?? '').trim() || name;
      const imageMarkup = image
        ? `<img src="${html(image)}" alt="${html(alt)}" data-homepage-fallback="category" loading="lazy" decoding="async">`
        : `<span class="homepage-category-image-fallback" role="img" aria-label="Fotografía pendiente: ${html(name)}">Imagen pendiente</span>`;
      return `<button type="button" class="homepage-category-tile" data-home-category="${html(String(category.category_name).trim())}">${imageMarkup}<span>${html(name)}</span></button>`;
    }).join('');
    region.hidden = categories.length === 0;
    bindHomepageImageFallbacks(grid);
    grid.querySelectorAll('[data-home-category]').forEach((button) => {
      button.addEventListener('click', () => {
        if (typeof selectCategory === 'function') selectCategory(button.dataset.homeCategory);
      });
    });
  }

  function sectionProducts(section) {
    if (!Array.isArray(section.product_ids) || !Number.isSafeInteger(Number(section.product_limit))) return [];
    const limit = Math.max(0, Math.min(100, Number(section.product_limit)));
    if (!limit) return [];
    const selected = [];
    const used = new Set();
    for (const id of section.product_ids) {
      const key = String(id ?? '').trim();
      if (!key || used.has(key)) continue;
      used.add(key);
      const product = productById(key);
      if (!product || !isCommercialHomepageProduct(product) || typeof productStockTotal !== 'function') continue;
      const stock = productStockTotal(product);
      if (!Number.isSafeInteger(stock) || stock <= 0) continue;
      selected.push(product);
      if (selected.length >= limit) break;
    }
    return selected;
  }

  function productCardData(product) {
    const images = typeof productImages === 'function' ? productImages(product) : [];
    const image = Array.isArray(images) ? images.map(safeHttpsUrl).find(Boolean) || '' : '';
    const name = String(product?.name ?? '').trim();
    const price = typeof productPublicPriceMarkup === 'function' ? productPublicPriceMarkup(product) : '';
    const badges = typeof productCommercialBadgeMarkup === 'function' ? productCommercialBadgeMarkup(product) : '';
    const stock = typeof productStockTotal === 'function' ? productStockTotal(product) : 0;
    return { id: String(product?.id ?? ''), name, image, price, badges, stock };
  }

  function sectionCardMarkup(product) {
    const data = productCardData(product);
    const media = data.image
      ? `<img src="${html(data.image)}" alt="${html(data.name)}" data-homepage-fallback="product" loading="lazy" decoding="async">`
      : `<span class="homepage-product-no-image" role="img" aria-label="Fotografía pendiente: ${html(data.name)}">Imagen pendiente</span>`;
    return `<article class="homepage-product-card"><button type="button" class="homepage-product-open" data-home-product-id="${html(data.id)}" aria-label="Ver detalles de ${html(data.name)}"><span class="homepage-product-media">${media}</span><span class="homepage-product-name">${html(data.name)}</span>${data.badges}<span class="homepage-product-price">${data.price}</span></button></article>`;
  }

  function renderEditorialSections() {
    const region = node('homepageEditorialSections');
    if (!region) return;
    const sections = homepageConfig.sections
      .filter((section) => section.active === true && SECTION_KEYS.has(section.key) && String(section.title ?? '').trim() && ['rail', 'grid'].includes(section.layout))
      .map((section) => ({ section, products: sectionProducts(section) }))
      .filter((entry) => entry.products.length > 0);
    const signature = JSON.stringify(sections.map(({ section, products }) => [
      section.key, section.title, section.show_view_more === true, section.product_limit, section.layout, section.sort_order,
      section.product_ids,
      products.map(productCardData)
    ]));
    if (signature === sectionSignature) return;
    sectionSignature = signature;
    region.innerHTML = sections.map(({ section, products }) => {
      const viewMore = section.show_view_more === true ? `<button type="button" class="homepage-view-more" data-home-view-more="${html(section.key)}">Ver más</button>` : '';
      return `<section id="homepage-section-${html(section.key)}" class="homepage-editorial-section" data-home-section="${html(section.key)}"><div class="homepage-section-heading"><h2>${html(section.title)}</h2>${viewMore}</div><div class="homepage-product-list homepage-product-list--${section.layout}">${products.map(sectionCardMarkup).join('')}</div></section>`;
    }).join('');
    region.hidden = sections.length === 0;
    bindHomepageImageFallbacks(region);
    region.querySelectorAll('[data-home-product-id]').forEach((card) => {
      const open = (event) => {
        if (typeof openProductDetail === 'function') openProductDetail(card.dataset.homeProductId, event);
      };
      card.addEventListener('click', open);
    });
    region.querySelectorAll('[data-home-view-more]').forEach((button) => {
      button.addEventListener('click', () => {
        if (button.dataset.homeViewMore === 'best_sellers') {
          const sort = node('sort');
          if (sort && sort.value !== 'best_selling') {
            sort.value = 'best_selling';
            if (typeof syncPriceOrderFromSort === 'function') syncPriceOrderFromSort();
            if (typeof render === 'function') render();
          }
        }
        scrollToCatalog();
      });
    });
  }

  function renderVisualDemoHomepage() {
    const root = node('storefrontHomepage');
    const bannerRegion = node('homepageBannerRegion');
    const slider = node('homepageSlider');
    const categoryRegion = node('homepageFeaturedCategories');
    const editorialRegion = node('homepageEditorialSections');
    if (!root || !bannerRegion || !slider || !categoryRegion || !editorialRegion) return false;

    root.classList.add('homepage-visual-demo');
    document.body?.classList?.add('sirevya-homepage-demo-mode');
    let notice = node('homepageVisualDemoNotice');
    if (!notice) {
      notice = document.createElement('p');
      notice.id = 'homepageVisualDemoNotice';
      notice.className = 'homepage-visual-demo-notice';
      notice.setAttribute('role', 'note');
      notice.textContent = 'VISTA PREVIA DE DISEÑO · Sin productos, precios ni compras reales. El contenido comercial se conectará desde el administrador.';
      root.insertBefore(notice, root.firstChild);
    }

    bannerRegion.hidden = false;
    slider.innerHTML = `
      <article class="homepage-slide homepage-demo-slide is-active" data-home-slide="0" role="group" aria-roledescription="slide" aria-label="Portada de Sirevya" aria-hidden="false">
        <img class="homepage-demo-hero-image" data-homepage-fallback="hero" src="/sandbox/assets/homepage-demo-hero.webp" alt="" loading="eager" decoding="async" fetchpriority="high">
        <div class="homepage-slide-shade" aria-hidden="true"></div>
        <div class="homepage-slide-copy">
          <span class="homepage-demo-eyebrow">SIREVYA · MODA FEMENINA</span>
          <h2>Tu estilo,<br>nuestra pasión.</h2>
          <p>Descubre una selección de prendas pensada para acompañarte y resaltar tu estilo.</p>
          <button type="button" class="homepage-cta" data-home-demo-scroll="homepageFeaturedCategories">Explorar colecciones</button>
        </div>
        <span class="homepage-demo-hero-index" aria-hidden="true">01 / COLECCIÓN</span>
      </article>`;
    slider.setAttribute('aria-label', 'Portada visual de demostración');
    bindHomepageImageFallbacks(slider);

    const categories = [
      { name: 'Corsets', art: 'corsets', note: 'Siluetas y diseños' },
      { name: 'Cinturillas', art: 'cinturillas', note: 'Prendas de control' },
      { name: 'Cadenas de cuerpo', art: 'cadenas', note: 'Detalles que destacan' },
      { name: 'Camisones', art: 'camisones', note: 'Piezas para descansar' }
    ];
    categoryRegion.hidden = false;
    categoryRegion.innerHTML = `
      <div class="homepage-demo-section-intro">
        <span class="homepage-demo-eyebrow">DESCUBRE SIREVYA</span>
        <h2>Encuentra tu estilo</h2>
        <p>Explora nuestras categorías principales.</p>
      </div>
      <div id="homepageCategoryTiles" class="homepage-demo-category-grid">
        ${categories.map((category, index) => `
          <button type="button" class="homepage-category-tile homepage-demo-category-tile" data-home-demo-category="${html(category.name)}">
            <span class="homepage-demo-category-art homepage-demo-art--${html(category.art)}" role="img" aria-label="Imagen ilustrativa de ${html(category.name)}"><i aria-hidden="true"></i><b aria-hidden="true"></b></span>
            <span class="homepage-demo-category-copy"><strong>${html(category.name)}</strong><small>${html(category.note)}</small></span>
            <span class="homepage-demo-category-link" aria-hidden="true">Descubrir <span>→</span></span>
          </button>`).join('')}
      </div>
      <p id="homepageDemoStatus" class="homepage-demo-status" role="status" aria-live="polite">Vista de diseño: las colecciones se conectarán al catálogo comercial al completar la configuración de Sandbox.</p>`;

    const sections = [
      { key: 'best_sellers', title: 'Más vendidos', eyebrow: 'LO MÁS ELEGIDO', description: 'Los productos más vendidos aparecerán aquí cuando se conecte el catálogo con ventas e inventario confirmados.' },
      { key: 'promotions', title: 'Promociones', eyebrow: 'OPORTUNIDADES', description: 'Aquí se mostrarán únicamente promociones configuradas, aprobadas y vigentes.' },
      { key: 'special_offers', title: 'Ofertas especiales', eyebrow: 'SELECCIÓN SIREVYA', description: 'Este espacio se activará con productos reales, precios confirmados e imágenes aprobadas.' }
    ];
    editorialRegion.hidden = false;
    editorialRegion.innerHTML = sections.map((section, sectionIndex) => `
      <section id="homepage-section-${section.key}" class="homepage-editorial-section homepage-demo-editorial" data-home-section="${section.key}">
        <div class="homepage-section-heading">
          <div><span class="homepage-demo-eyebrow">${section.eyebrow}</span><h2>${section.title}</h2></div>
          <span class="homepage-demo-pending-label">Contenido por vincular</span>
        </div>
        <p class="homepage-demo-section-description">${section.description}</p>
        <div class="homepage-product-list homepage-product-list--rail homepage-demo-product-list">
          ${[0, 1, 2].map((cardIndex) => `
            <article class="homepage-demo-product-card">
              <span class="homepage-demo-product-art homepage-demo-product-art--${sectionIndex}-${cardIndex}" role="img" aria-label="Imagen ilustrativa pendiente de cargar"></span>
              <span class="homepage-demo-product-copy">
                <strong>Producto por vincular</strong>
                <small>Fotografía comercial pendiente</small>
                <span>Precio pendiente del catálogo</span>
              </span>
            </article>`).join('')}
        </div>
      </section>`).join('');

    root.hidden = false;
    if (root.dataset.homepageDemoEvents !== 'true') {
      root.dataset.homepageDemoEvents = 'true';
      root.addEventListener('click', event => {
        const category = event.target?.closest?.('[data-home-demo-category]');
        if (category) {
          const status = node('homepageDemoStatus');
          if (status) status.textContent = `“${category.dataset.homeDemoCategory}” es una categoría comercial existente. Su catálogo se habilitará cuando se conecte el contenido autorizado a Sandbox.`;
          return;
        }
        const scroll = event.target?.closest?.('[data-home-demo-scroll]');
        if (scroll) {
          const target = node(scroll.dataset.homeDemoScroll);
          if (target) scrollToElementWithStickyOffset(target);
        }
      });
    }
    return true;
  }

  function renderHomepage() {
    if (!homepageConfig) return hideHomepage();
    renderBannerArea();
    renderFeaturedCategories();
    renderEditorialSections();
    const root = node('storefrontHomepage');
    if (root) root.hidden = !!node('homepageBannerRegion')?.hidden && !!node('homepageFeaturedCategories')?.hidden && !!node('homepageEditorialSections')?.hidden;
    window.setSirevyaOfficialHomepageVisibility?.({
      hero: !node('homepageBannerRegion')?.hidden,
      categories: !node('homepageFeaturedCategories')?.hidden
    });
  }

  function hideHomepage() {
    clearTimeout(autoplayTimer);
    autoplayTimer = 0;
    ['storefrontHomepage', 'homepageBannerRegion', 'homepageFeaturedCategories', 'homepageEditorialSections'].forEach((id) => {
      const item = node(id);
      if (item) item.hidden = true;
    });
    window.setSirevyaOfficialHomepageVisibility?.({ hero: false, categories: false });
  }

  function isSandboxStorefrontPage() {
    const marker = document.querySelector('meta[name="sirevya-environment"]');
    return marker?.getAttribute('content') === 'sandbox';
  }

  function retryHomepageConfigIfNeeded() {
    if (typeof catalogInitialLoadComplete === 'undefined' || !catalogInitialLoadComplete) return;
    if (document.hidden || homepageConfig || configPromise) return;
    refreshStorefrontHomepage();
  }

  async function loadHomepageConfig() {
    try {
      if (!isSandboxStorefrontPage()) throw new Error('Sandbox homepage is disabled outside the explicitly marked Sandbox page.');
      if (typeof sb === 'undefined' || !sb || typeof sb.rpc !== 'function') throw new Error('Public homepage RPC unavailable');
      const { data, error } = await sb.rpc('get_public_homepage_config');
      if (error) throw error;
      homepageConfig = normalizeConfig(data);
      if (!homepageConfig) throw new Error('Invalid public homepage config');
      renderHomepage();
    } catch (_) {
      homepageConfig = null;
      hideHomepage();
      configPromise = null;
    }
  }

  function refreshStorefrontHomepage() {
    const buildTarget = document.querySelector('meta[name="sirevya-build-target"]')?.getAttribute('content');
    const visualDemoRequested = isSandboxStorefrontPage() && buildTarget === 'preview-offline';
    if (visualDemoRequested) {
      const rendered = renderVisualDemoHomepage();
      if (rendered) document.dispatchEvent(new Event('sirevya:offline-preview-rendered'));
      return;
    }
    if (!configPromise) configPromise = loadHomepageConfig();
    if (homepageConfig) renderHomepage();
  }

  window.refreshStorefrontHomepage = refreshStorefrontHomepage;

  // Use the same customer favorites layer on the real Sandbox storefront.
  // The offline visual DEMO intentionally remains isolated and non-persistent.
  const buildTarget = document.querySelector('meta[name="sirevya-build-target"]')?.getAttribute('content');
  if (isSandboxStorefrontPage() && buildTarget !== 'preview-offline' &&
      !document.querySelector('script[data-sirevya-customer-favorites]')) {
    const styles = document.createElement('link');
    styles.rel = 'stylesheet';
    styles.href = '../sirevya-customer-favorites.css?v=20261209';
    styles.dataset.sirevyaCustomerFavorites = 'styles';
    document.head.appendChild(styles);

    const script = document.createElement('script');
    script.src = '../sirevya-customer-favorites.js?v=20261209';
    script.defer = true;
    script.dataset.sirevyaCustomerFavorites = 'script';
    document.head.appendChild(script);
  }
})();
