(function () {
  'use strict';

  const SECTION_KEYS = new Set(['best_sellers', 'promotions', 'discounts', 'special_offers']);
  const NON_COMMERCIAL_PRODUCT_CODES = new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002']);
  const LINK_TYPES = new Set(['none', 'catalog', 'product', 'category', 'section', 'url']);
  const HIDDEN_CATEGORY_LABEL_SENTINEL = '\u200B';
  let configPromise = null;
  let homepageConfig = null;
  let homepagePreviewProducts = null;
  let connectedDraftConfig = null;
  let bannerMediaSignature = null;
  let bannerCopySignature = null;
  let bannerPresentationSignature = null;
  let bannerIntervalSignature = null;
  let bannerCatalogSignature = null;
  let activeBannerId = '';
  let categorySignature = null;
  let collectionsDirectoryDialog = null;
  let collectionsDirectoryTrigger = null;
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
  window.addEventListener('sirevya:preview-config-ready', handlePreviewConfigReady);
  window.addEventListener('message', handleConnectedDraftMessage);

  function handleConnectedDraftMessage(event) {
    if (!isSandboxStorefrontPage() || isLocalHomepagePreview() || window.parent === window
      || event.source !== window.parent || event.origin !== window.location.origin
      || new URLSearchParams(window.location.search).get('editor-preview') !== '1'
      || event.data?.type !== 'SIREVYA_HOME_PREVIEW_CONFIG') return;
    const config = event.data.config;
    if (!config || config.version !== 1 || !Array.isArray(config.banners) || config.banners.length > 20
      || !Array.isArray(config.categories) || config.categories.length > 1000
      || !Array.isArray(config.sections) || config.sections.length > 4) return;
    connectedDraftConfig = config;
    const normalizedDraft = normalizeConfig(config);
    if (!normalizedDraft) return;
    homepageConfig = normalizedDraft;
    const categoryOptions = Array.isArray(event.data.catalog?.categories) ? event.data.catalog.categories.slice(0, 1000) : [];
    homepageConfig.categories = homepageConfig.categories.map(category => {
      const option = categoryOptions.find(item => item && String(item.category_id ?? '') === String(category.category_id ?? ''));
      return option ? { ...category, category_name: String(option.category_name ?? option.name ?? '').trim().slice(0, 200) } : category;
    });
    // The renderers already compare content signatures. Keep them so an edit to
    // one section does not rebuild unrelated media and trigger visible flicker.
    renderHomepage();
    let notice = node('homepageConnectedDraftNotice');
    if (!notice) {
      notice = document.createElement('p');
      notice.id = 'homepageConnectedDraftNotice';
      notice.className = 'homepage-connected-draft-notice';
      notice.setAttribute('role', 'status');
      node('inicio')?.prepend(notice);
    }
    notice.textContent = 'Vista previa del editor: los cambios aún no se han guardado en Producción.';
  }
  document.addEventListener('DOMContentLoaded', () => {
    // La configuración de la portada no depende del catálogo: se pide ya (en paralelo con
    // las RPC del catálogo) para adelantar el banner que define el LCP. refreshStorefrontHomepage
    // es idempotente y el catálogo la vuelve a llamar al terminar (index.html) para completar
    // las secciones que listan productos.
    refreshStorefrontHomepage();
  }, { once: true });

  function html(value) {
    return typeof esc === 'function' ? esc(value) : String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function safeHttpsUrl(value) {
    const raw = String(value ?? '').trim();
    const isolatedFixtureImage = window.__SIREVYA_SYNTHETIC_QA === true
      && /^\/sandbox\/(?:qa|diseno)\/(?:index\.html)?$/.test(window.location.pathname || '')
      && /^https?:\/\//i.test(raw);
    if ((isLocalHomepagePreview() && raw.startsWith('/') && !raw.startsWith('//')) || isolatedFixtureImage) {
      try {
        const local = new URL(raw, window.location.href);
        if (local.origin === window.location.origin && local.username === '' && local.password === '') return local.href;
      } catch (_) {
        return '';
      }
    }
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
        const kind = String(image.dataset.homepageFallback || 'product');
        // If a responsive mobile source fails, retry the image's ordinary src
        // (the desktop/static fallback) before showing the unavailable placeholder.
        const picture = image.closest?.('picture');
        const mobileSource = picture?.querySelector?.('source[media]');
        const desktopFallback = image.getAttribute?.('src') || '';
        if (kind === 'hero' && mobileSource && desktopFallback
            && image.dataset.homepageDesktopFallbackTried !== 'true') {
          image.dataset.homepageDesktopFallbackTried = 'true';
          mobileSource.remove();
          image.src = desktopFallback;
          return;
        }
        image.dataset.homepageFallbackApplied = 'true';
        const fallback = document.createElement('span');
        const fallbackClass = kind === 'hero' ? 'homepage-slide-image-fallback' : kind === 'category' ? 'homepage-category-image-fallback' : 'homepage-product-no-image';
        fallback.className = fallbackClass + ' homepage-image-fallback';
        fallback.setAttribute('role', 'img');
        fallback.setAttribute('aria-label', String(image.alt || 'Fotografía') + ' (imagen no disponible)');
        fallback.textContent = 'Imagen no disponible';
        image.replaceWith(fallback);
      });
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
    const rawLabels = value.labels && typeof value.labels === 'object' && !Array.isArray(value.labels) ? value.labels : {};
    const rawTicker = value.ticker && typeof value.ticker === 'object' && !Array.isArray(value.ticker) ? value.ticker : {};
    const tickerMessages = Array.isArray(rawTicker.messages) ? rawTicker.messages : ['✦ Envío gratis a todo Cali', '✦ Envío gratis a otras ciudades desde $130.000', '✦ Pago contra entrega en Cali', '✦ Compra segura', '♛ La mejor calidad, tu estilo, nuestra pasión', '♛ Productos en tendencia'];
    const ticker = {
      enabled: rawTicker.enabled !== false,
      messages: tickerMessages.filter(message => typeof message === 'string').map(message => message.trim()).filter(Boolean).slice(0, 10)
    };
    const labels = {
      collections_title: String(rawLabels.collections_title || 'Nuestras Colecciones').trim() || 'Nuestras Colecciones',
      view_more_label: String(rawLabels.view_more_label || 'Ver más').trim() || 'Ver más',
      product_image_placeholder: String(rawLabels.product_image_placeholder || 'Imagen pendiente').trim() || 'Imagen pendiente'
    };
    // Wine-red homepage CTA defaults stay local so the pure normalizer can be evaluated in isolation by regressions.
    const ctaDefaults = Object.freeze({ fill: '#7b1730', border: '#5b1024' });
    const rawCtaStyle = value.cta_style && typeof value.cta_style === 'object' && !Array.isArray(value.cta_style) ? value.cta_style : {};
    const ctaHex = (raw, fallback) => (typeof raw === 'string' && /^#[0-9a-f]{6}$/i.test(raw) ? raw.toLowerCase() : fallback);
    const ctaStyle = {
      fill: ctaHex(rawCtaStyle.fill, ctaDefaults.fill),
      border: ctaHex(rawCtaStyle.border, ctaDefaults.border)
    };
    return {
      slide_interval_ms: slideInterval,
      ticker,
      labels,
      cta_style: ctaStyle,
      presentation: value.presentation && typeof value.presentation === 'object' && !Array.isArray(value.presentation) ? value.presentation : {},
      banners: sortRows(value.banners.filter((row) => row && typeof row === 'object' && row.active === true && LINK_TYPES.has(row.link_type))),
      categories: sortRows(value.categories.filter((row) => row && typeof row === 'object' && row.active === true)),
      sections: sortRows(value.sections.filter((row) => row && typeof row === 'object' && row.active === true && SECTION_KEYS.has(row.key)))
    };
  }

  function node(id) {
    return document.getElementById(id);
  }

  function homepageCatalogProducts() {
    if (isLocalHomepagePreview() && Array.isArray(homepagePreviewProducts)) return homepagePreviewProducts;
    return Array.isArray(productos) ? productos : [];
  }

  function productById(id) {
    return homepageCatalogProducts().find((product) => String(product?.id ?? '') === String(id ?? '')) || null;
  }

  function isCommercialHomepageProduct(product) {
    const salePrice = Number(product?.sale_price);
    if (!Number.isFinite(salePrice) || salePrice <= 0) return false;
    const code = String(product?.code ?? '').trim().toUpperCase();
    const name = String(product?.name ?? product?.product_name ?? product?.title ?? '').trim();
    if (isSandboxStorefrontPage() && !isLocalHomepagePreview()) return !!String(product?.id || '') && !!name;
    return !NON_COMMERCIAL_PRODUCT_CODES.has(code) && !/^producto sandbox [ab]$/i.test(name);
  }

  function isHomepageProductAvailableForPurchase(product) {
    if (!isCommercialHomepageProduct(product)) return false;
    if (typeof productIsPubliclyPurchasable === 'function') {
      try { return productIsPubliclyPurchasable(product) === true; } catch (_) { return false; }
    }
    if (typeof productStockTotal === 'function') {
      try { return Number(productStockTotal(product)) > 0; } catch (_) { return false; }
    }
    return Number(product?.quantity) > 0
      && (!Array.isArray(product?.variants) || !product.variants.length
        || product.variants.some((variant) => Number(variant?.stock) > 0));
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
        return product && isHomepageProductAvailableForPurchase(product) ? { type: 'product', id } : null;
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

function bannerCopyMarkup(banner) {
    const title = String(banner.title ?? '').trim();
    const subtitle = String(banner.subtitle ?? '').trim();
    const action = bannerActionMarkup(banner);
    return `${title ? `<h2>${html(title)}</h2>` : ''}${subtitle ? `<p>${html(subtitle)}</p>` : ''}${action}`;
  }

  function patchBannerCopy(slide, banner) {
    const copy = slide?.querySelector('.homepage-slide-copy');
    if (!copy) return;

    const image = slide.querySelector('.homepage-slide-image');
    const imageAlt = String(banner.alt_text ?? '').trim() || String(banner.title ?? '').trim();
    if (image && image.alt !== imageAlt) image.alt = imageAlt;

    const titleText = String(banner.title ?? '').trim();
    let title = copy.querySelector('h2');
    if (titleText) {
      if (!title) {
        title = document.createElement('h2');
        const subtitle = copy.querySelector('p');
        const action = copy.querySelector('.homepage-cta');
        copy.insertBefore(title, subtitle || action || null);
      }
      if (title.textContent !== titleText) title.textContent = titleText;
    } else {
      title?.remove();
    }

    const subtitleText = String(banner.subtitle ?? '').trim();
    let subtitle = copy.querySelector('p');
    if (subtitleText) {
      if (!subtitle) {
        subtitle = document.createElement('p');
        const action = copy.querySelector('.homepage-cta');
        copy.insertBefore(subtitle, action || null);
      }
      if (subtitle.textContent !== subtitleText) subtitle.textContent = subtitleText;
    } else {
      subtitle?.remove();
    }

    const actionMarkup = bannerActionMarkup(banner);
    const currentAction = copy.querySelector('.homepage-cta');
    if (actionMarkup) {
      const template = document.createElement('template');
      template.innerHTML = actionMarkup;
      const nextAction = template.content.firstElementChild;
      if (currentAction) currentAction.replaceWith(nextAction);
      else copy.append(nextAction);
    } else {
      currentAction?.remove();
    }
  }

  function bannerMarkup(banner, index, count) {
    count = homepageConfig.banners.length;
    const desktopImage = safeHttpsUrl(banner.image_url);
    const mobileImage = safeHttpsUrl(banner.mobile_image_url);
    const alt = String(banner.alt_text ?? '').trim() || String(banner.title ?? '').trim();
    // Fetch every carousel photo during the initial page load, including hidden slides.
    // This avoids a cold-cache visitor reaching a blank slide at the 7-second rotation.
    const loading = 'eager';
    const priority = index === 0 ? ' fetchpriority="high"' : '';
    const videoUrl = banner.media_type === 'video' ? safeVideoUrl(banner.video_url) : '';
    const isMobileViewport = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(max-width: 760px)').matches;
    const poster = isMobileViewport ? mobileImage || desktopImage : desktopImage || mobileImage;
    const imageFallback = desktopImage || mobileImage;
    const videoPath = new URL(videoUrl || 'https://invalid.example/video.mp4').pathname.toLowerCase();
    const videoType = videoPath.endsWith('.webm') ? 'video/webm' : 'video/mp4';
    const picture = videoUrl
      ? `<video class="homepage-slide-video" data-homepage-video="true" muted loop playsinline preload="none"${poster ? ` poster="${html(poster)}"` : ''} aria-hidden="true"><source src="${html(videoUrl)}" type="${videoType}"></video>`
      : imageFallback
      ? `<picture>${desktopImage && mobileImage && mobileImage !== desktopImage ? `<source media="(max-width: 760px)" srcset="${html(mobileImage)}">` : ''}<img class="homepage-slide-image" data-homepage-fallback="hero" src="${html(imageFallback)}" alt="${html(alt)}" loading="${loading}" decoding="async"${priority}></picture>`
      : '';
    return `<article class="homepage-slide${index === 0 ? ' is-active' : ''}" data-home-slide="${index}" data-home-banner-id="${html(String(banner.id ?? ''))}" role="group" aria-roledescription="slide" aria-label="${index + 1} de ${count}" aria-hidden="${index === 0 ? 'false' : 'true'}"${index === 0 ? '' : ' hidden'}>${picture}<div class="homepage-slide-shade" aria-hidden="true"></div><div class="homepage-slide-copy">${bannerCopyMarkup(banner)}</div></article>`;
  }

  function applyBannerPresentation() {
    const slider = node('homepageSlider');
    const banner = homepageConfig?.banners?.[activeSlideIndex];
    if (!slider || !banner) return;
    const ratios = { wide: '21 / 9', landscape: '16 / 9', square: '1 / 1', portrait: '4 / 5', tall: '9 / 16' };
    const settings = homepageConfig.presentation?.[banner.id] || {};
    for (const device of ['desktop', 'mobile']) {
      const setting = settings[device] || {};
      const ratio = ratios[setting.aspect_ratio] || (device === 'desktop' ? ratios.wide : ratios.portrait);
      const fit = ['cover', 'contain'].includes(setting.object_fit) ? setting.object_fit : 'cover';
      const position = /^(?:[0-9]{1,2}|100)% (?:[0-9]{1,2}|100)%$/.test(setting.object_position || '') ? setting.object_position : '50% 50%';
      slider.style.setProperty(`--home-${device}-ratio`, ratio);
      slider.style.setProperty(`--home-${device}-fit`, fit);
      slider.style.setProperty(`--home-${device}-position`, position);
    }
  }

  function renderBannerArea() {
    const region = node('homepageBannerRegion');
    const slider = node('homepageSlider');
    if (!region || !slider) return;

    const banners = homepageConfig.banners;
    const mediaSignature = JSON.stringify(banners.map((banner) => [
      banner.id, banner.image_url, banner.mobile_image_url, banner.media_type,
      banner.video_url, banner.sort_order
    ]));
    const copySignature = JSON.stringify(banners.map((banner) => [
      banner.id, banner.title, banner.subtitle, banner.alt_text, banner.button_label, banner.link_type,
      banner.link_product_id, banner.link_category_id, banner.link_category_name,
      banner.link_section_key, banner.external_url
    ]));
    const presentationSignature = JSON.stringify(homepageConfig.presentation || {});
    const intervalSignature = String(homepageConfig.slide_interval_ms ?? '');
    const catalogSignature = JSON.stringify(homepageCatalogProducts().map((product) => String(product?.id ?? '')).sort());

    const mediaChanged = mediaSignature !== bannerMediaSignature
      || slider.querySelectorAll('[data-home-slide]').length !== banners.length;
    const copyChanged = copySignature !== bannerCopySignature || catalogSignature !== bannerCatalogSignature;
    const presentationChanged = presentationSignature !== bannerPresentationSignature;
    const intervalChanged = intervalSignature !== bannerIntervalSignature;
    const previousBannerId = activeBannerId
      || slider.querySelector('.homepage-slide.is-active')?.dataset?.homeBannerId
      || '';

    if (mediaChanged) {
      const previousIndex = banners.findIndex((banner) => String(banner.id ?? '') === String(previousBannerId));
      activeSlideIndex = previousIndex >= 0
        ? previousIndex
        : Math.min(activeSlideIndex, Math.max(0, banners.length - 1));
      clearTimeout(autoplayTimer);
      autoplayTimer = 0;
      const slidesMarkup = banners.map((banner, index) => bannerMarkup(banner, index, banners.length)).join('');
      const controlsMarkup = banners.length > 1
        ? `<div class="homepage-slider-controls" role="group" aria-label="Cambiar imagen"><button type="button" class="homepage-slider-arrow" data-slide-step="-1" aria-label="Imagen anterior">‹</button><button type="button" class="homepage-slider-arrow" data-slide-step="1" aria-label="Imagen siguiente">›</button></div>`
        : '';
      slider.innerHTML = slidesMarkup + controlsMarkup;
      activeBannerId = String(banners[activeSlideIndex]?.id ?? '');
      region.hidden = banners.length === 0;
      syncSliderFocusState(slider);
      if (!banners.length) sliderHovered = false;
      if (banners.length) {
        bindHomepageImageFallbacks(slider);
        observeSliderVisibility(slider);
        bindSlider(slider);
        updateSlideState();
        syncAutoplay();
      }
    } else {
      if (copyChanged) {
        const slides = [...slider.querySelectorAll('[data-home-slide]')];
        slides.forEach((slide, index) => {
          const banner = banners[index];
          if (!banner) return;
          patchBannerCopy(slide, banner);
          slide.setAttribute('aria-label', `${index + 1} de ${banners.length}`);
        });
      }
      if (presentationChanged && banners.length) applyBannerPresentation();
      if (intervalChanged && banners.length) syncAutoplay();
      region.hidden = banners.length === 0;
    }

    bannerMediaSignature = mediaSignature;
    bannerCopySignature = copySignature;
    bannerPresentationSignature = presentationSignature;
    bannerIntervalSignature = intervalSignature;
    bannerCatalogSignature = catalogSignature;
  }

  function bindSlider(slider) {
    if (slider.dataset.homepageWired === 'true') return;
    slider.dataset.homepageWired = 'true';
    slider.addEventListener('click', (event) => {
      const step = event.target.closest('[data-slide-step]');
      if (step) {
        event.preventDefault();
        event.stopPropagation();
        changeSlide(Number(step.dataset.slideStep) || 0);
        return;
      }
      const media = event.target.closest('.homepage-slide-image, .homepage-slide-video, .homepage-slide-image-fallback');
      if (media) {
        toggleAutoplay();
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
    
    if (!slides.length) return;
    activeSlideIndex = ((activeSlideIndex % slides.length) + slides.length) % slides.length;
    const nextSlide = slides[activeSlideIndex];
    const previousSlide = slides.find((slide) => slide !== nextSlide && slide.classList.contains('is-active') && !slide.hidden) || null;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
    const canCrossfade = !!(previousSlide && nextSlide && typeof previousSlide.animate === 'function' && typeof nextSlide.animate === 'function' && !reducedMotion);
    const token = (slider.__sirevyaTransitionToken || 0) + 1;
    slider.__sirevyaTransitionToken = token;
    const clearAnimation = (slide) => {
      if (!slide) return;
      const animation = slide.__sirevyaSlideAnimation;
      if (animation && typeof animation.cancel === 'function') { animation.onfinish = null; try { animation.cancel(); } catch {} }
      slide.__sirevyaSlideAnimation = null;
      slide.style.removeProperty('opacity');
      slide.style.removeProperty('transform');
      slide.style.removeProperty('pointer-events');
    };
    const oldOutgoing = slider.__sirevyaOutgoingSlide;
    if (oldOutgoing && oldOutgoing !== previousSlide && oldOutgoing !== nextSlide) { clearAnimation(oldOutgoing); oldOutgoing.hidden = true; }
    if (canCrossfade) { clearAnimation(previousSlide); clearAnimation(nextSlide); }
    activeBannerId = String(homepageConfig?.banners?.[activeSlideIndex]?.id ?? nextSlide?.dataset?.homeBannerId ?? '');
    slides.forEach((slide) => {
      const active = slide === nextSlide;
      const outgoing = canCrossfade && slide === previousSlide;
      slide.hidden = !active && !outgoing;
      slide.classList.toggle('is-active', active);
      slide.setAttribute('aria-hidden', String(!active));
      if (!outgoing) slide.style.removeProperty('pointer-events');
    });
    if (canCrossfade) {
      previousSlide.style.pointerEvents = 'none';
      slider.__sirevyaOutgoingSlide = previousSlide;
      const duration = 2400;
      const easing = 'cubic-bezier(.4,0,.2,1)';
      const outgoing = previousSlide.animate([{opacity:1,transform:'scale(1)'},{opacity:0,transform:'scale(1)'}],{duration,easing,fill:'both'});
      const incoming = nextSlide.animate([{opacity:0,transform:'scale(1)'},{opacity:1,transform:'scale(1)'}],{duration,easing,fill:'both'});
      previousSlide.__sirevyaSlideAnimation = outgoing;
      nextSlide.__sirevyaSlideAnimation = incoming;
      const finish = () => {
        if (slider.__sirevyaTransitionToken !== token) return;
        previousSlide.hidden = true;
        clearAnimation(previousSlide); clearAnimation(nextSlide);
        slider.__sirevyaOutgoingSlide = null;
      };
      outgoing.onfinish = finish; incoming.onfinish = finish;
    } else {
      slides.forEach(clearAnimation);
      slider.__sirevyaOutgoingSlide = null;
      slides.forEach((slide) => { slide.hidden = slide !== nextSlide; });
    }
    
    applyBannerPresentation();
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

  function toggleAutoplay() {
    if (reducedMotionEnabled()) return;
    autoplayPausedByUser = !autoplayPausedByUser;
    syncAutoplay();
  }

  function nextSlideMediaReady() {
    const slides = [...(node('homepageSlider')?.querySelectorAll('[data-home-slide]') || [])];
    if (slides.length < 2) return true;
    const nextSlide = slides[(activeSlideIndex + 1) % slides.length];
    if (!nextSlide) return true;
    const image = nextSlide.querySelector('.homepage-slide-image');
    if (image) return (image.complete === true && Number(image.naturalWidth) > 0)
      || !!nextSlide.querySelector('.homepage-slide-image-fallback');
    const video = nextSlide.querySelector('.homepage-slide-video');
    return !video || video.readyState >= 1 || !!video.poster;
  }

  function advanceWhenNextSlideReady() {
    const slider = node('homepageSlider');
    if (!slider || slider.hidden || document.hidden || !sliderInViewport || sliderHovered
        || sliderFocused || reducedMotionEnabled() || autoplayPausedByUser || isConnectedEditorPreview()) {
      autoplayTimer = 0;
      return;
    }
    if (!nextSlideMediaReady()) {
      autoplayTimer = window.setTimeout(advanceWhenNextSlideReady, 250);
      return;
    }
    autoplayTimer = 0;
    changeSlide(1);
  }

  function syncAutoplay() {
    clearTimeout(autoplayTimer);
    autoplayTimer = 0;
    const slider = node('homepageSlider');
    syncVideoPlayback();
    if (!slider || slider.hidden || document.hidden || !sliderInViewport || sliderHovered || sliderFocused || reducedMotionEnabled() || autoplayPausedByUser || isConnectedEditorPreview()) return;
    if (slider.querySelectorAll('[data-home-slide]').length < 2) return;
    const delay = homepageConfig?.slide_interval_ms;
    if (!Number.isSafeInteger(delay) || delay <= 0) return;
    autoplayTimer = window.setTimeout(advanceWhenNextSlideReady, delay);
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

  function openCatalogView() {
    if (typeof showAllCatalog !== 'function') return false;
    showAllCatalog();
    return true;
  }

  function navigateToCategory(category) {
    const clean = String(category ?? '').trim();
    if (!clean) return false;
    if (typeof window.navigateSirevyaCategory === 'function') {
      window.navigateSirevyaCategory(clean);
      return true;
    }
    if (typeof selectCategory === 'function') {
      selectCategory(clean);
      return true;
    }
    return false;
  }

  function handleBannerAction(button, event) {
    const action = button.dataset.homeAction;
    if (action === 'catalog') {
      event.preventDefault();
      if (!openCatalogView()) scrollToCatalog();
    } else if (action === 'product') {
      if (button.dataset.productId && typeof openProductDetail === 'function') openProductDetail(button.dataset.productId, event);
    } else if (action === 'category') {
      if (button.dataset.categoryName) {
        event.preventDefault();
        navigateToCategory(button.dataset.categoryName);
      }
    } else if (action === 'section') {
      event.preventDefault();
      const section = node(`homepage-section-${button.dataset.sectionKey}`);
      if (section) scrollToElementWithStickyOffset(section);
    }
  }

  function categoryDirectoryKey(value) {
    return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  }

  function allCatalogCategoryRows() {
    const names = [];
    const seen = new Set();
    const add = (value) => {
      const name = String(value ?? '').trim();
      const key = categoryDirectoryKey(name);
      if (!name || !key || seen.has(key)) return;
      seen.add(key);
      names.push(name);
    };

    // The catalog order is the canonical order (including any order saved in the
    // category manager). Append configured categories only if they are not there.
    (Array.isArray(window.__sirevyaHomepageCategoryOrder) ? window.__sirevyaHomepageCategoryOrder : []).forEach(add);
    sortRows((homepageConfig?.categories || []).filter((category) => category
      && category.active === true && String(category.category_name ?? '').trim()))
      .forEach((category) => add(category.category_name));
    homepageCatalogProducts().forEach((product) => add(product?.category));

    return names.map((categoryName) => {
      const key = categoryDirectoryKey(categoryName);
      const configured = (homepageConfig?.categories || []).find((category) =>
        categoryDirectoryKey(category?.category_name) === key);
      const product = homepageCatalogProducts().find((item) =>
        categoryDirectoryKey(item?.category) === key && isHomepageProductAvailableForPurchase(item));
      const fallbackName = categoryName.toLocaleLowerCase('es-CO').split(/\s+/)
        .map((word, index) => index && ['de', 'del', 'la', 'las', 'los', 'y'].includes(word)
          ? word : word ? word[0].toLocaleUpperCase('es-CO') + word.slice(1) : '')
        .join(' ');
      const imageFromProduct = product && typeof productImages === 'function'
        ? productImages(product).map(safeHttpsUrl).find(Boolean) || '' : '';
      const productsCount = homepageCatalogProducts().filter((item) =>
        categoryDirectoryKey(item?.category) === key && isHomepageProductAvailableForPurchase(item)).length;
      const storedDisplayName = String(configured?.display_name ?? '').trim();
      const hiddenDisplayName = storedDisplayName === '\u200B';
      return {
        categoryName,
        displayName: hiddenDisplayName ? '' : storedDisplayName || fallbackName,
        image: safeHttpsUrl(configured?.image_url) || imageFromProduct,
        alt: String(configured?.alt_text ?? '').trim() || (hiddenDisplayName ? fallbackName : storedDisplayName) || fallbackName,
        productsCount
      };
    });
  }

  function ensureCollectionsDirectoryDialog() {
    if (collectionsDirectoryDialog?.isConnected) return collectionsDirectoryDialog;
    const dialog = document.createElement('dialog');
    dialog.id = 'homepageCollectionsDirectoryDialog';
    dialog.className = 'homepage-collections-dialog';
    dialog.setAttribute('aria-labelledby', 'homepageCollectionsDialogTitle');
    dialog.innerHTML = `
      <div class="homepage-collections-dialog__content">
        <div class="homepage-collections-dialog__heading">
          <div>
            <p class="homepage-collections-dialog__eyebrow">SIREVYA · NUESTRAS COLECCIONES</p>
            <h2 class="homepage-collections-dialog__title" id="homepageCollectionsDialogTitle">Todas las colecciones</h2>
            <p class="homepage-collections-dialog__subtitle">Explora todas nuestras categorías y encuentra tu estilo.</p>
          </div>
          <button type="button" class="homepage-collections-dialog__close" data-home-collections-close aria-label="Cerrar colecciones">×</button>
        </div>
        <div class="homepage-collections-directory" data-home-collections-grid></div>
      </div>`;
    document.body.appendChild(dialog);
    dialog.querySelector('[data-home-collections-close]')?.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
      const categoryButton = event.target?.closest?.('[data-home-directory-category]');
      if (!categoryButton || !dialog.contains(categoryButton)) return;
      const categoryName = String(categoryButton.dataset.homeDirectoryCategory || '').trim();
      if (!categoryName) return;
      collectionsDirectoryTrigger = null;
      dialog.close();
      navigateToCategory(categoryName);
    });
    dialog.addEventListener('close', () => {
      const trigger = collectionsDirectoryTrigger;
      collectionsDirectoryTrigger = null;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    });
    collectionsDirectoryDialog = dialog;
    return dialog;
  }

  function openAllCollections(trigger) {
    const rows = allCatalogCategoryRows();
    const dialog = ensureCollectionsDirectoryDialog();
    const grid = dialog.querySelector('[data-home-collections-grid]');
    if (!grid) return;
    grid.innerHTML = rows.map((category) => {
      const imageMarkup = category.image
        ? `<img src="${html(category.image)}" alt="${html(category.alt)}" data-homepage-fallback="category" loading="lazy" decoding="async">`
        : `<span class="homepage-directory-category-placeholder" aria-hidden="true">${html((category.displayName || category.categoryName).slice(0, 1))}</span>`;
      const countLabel = category.productsCount === 1 ? '1 producto' : `${category.productsCount} productos`;
      const titleMarkup = category.displayName ? `<strong>${html(category.displayName)}</strong>` : '';
      return `<button type="button" class="homepage-directory-category" data-home-directory-category="${html(category.categoryName)}">
        ${imageMarkup}
        <span class="homepage-directory-category-copy">
          ${titleMarkup}
          <span>${html(countLabel)} · Explorar</span>
        </span>
      </button>`;
    }).join('');
    bindHomepageImageFallbacks(grid);
    collectionsDirectoryTrigger = trigger || null;
    if (!dialog.open) dialog.showModal();
  }

  function ensureCollectionsHeadingControls(region) {
    const heading = region.querySelector('.homepage-collections-title');
    if (!heading) return null;
    let headingRow = region.querySelector('.homepage-collections-heading');
    if (!headingRow) {
      headingRow = document.createElement('div');
      headingRow.className = 'homepage-collections-heading';
      heading.parentNode.insertBefore(headingRow, heading);
      headingRow.appendChild(heading);
    }
    let button = headingRow.querySelector('.homepage-collections-more');
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'homepage-view-more homepage-collections-more';
      headingRow.appendChild(button);
    }
    button.textContent = String(homepageConfig?.labels?.view_more_label || 'Ver más').trim() || 'Ver más';
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-controls', 'homepageCollectionsDirectoryDialog');
    if (button.dataset.directoryBound !== 'true') {
      button.dataset.directoryBound = 'true';
      button.addEventListener('click', () => openAllCollections(button));
    }
    return button;
  }

  function renderFeaturedCategories() {
    const region = node('homepageFeaturedCategories');
    const grid = node('homepageCategoryTiles');
    if (!region || !grid) return;
    const collectionsHeading = String(homepageConfig.labels?.collections_title || 'Nuestras Colecciones').trim() || 'Nuestras Colecciones';
    const heading = region.querySelector('.homepage-collections-title');
    if (heading) heading.textContent = collectionsHeading;
    ensureCollectionsHeadingControls(region);

    // The homepage mosaic remains intentionally limited to the three configured
    // featured tiles. The complete, ordered category directory opens from "Ver más".
    const categories = homepageConfig.categories.filter((category) => category.active === true && category.is_featured === true && String(category.category_name ?? '').trim());
    const signature = JSON.stringify([collectionsHeading, homepageConfig.labels?.view_more_label, homepageConfig.labels?.product_image_placeholder, categories.map((category) => [category.category_id, category.category_name, category.display_name, category.image_url, category.alt_text, category.sort_order])]);
    if (signature === categorySignature) return;
    categorySignature = signature;
    grid.innerHTML = categories.map((category) => {
      const storedName = String(category.display_name ?? '').trim();
      const name = storedName === '\u200B' ? '' : storedName;
      const image = safeHttpsUrl(category.image_url);
      const categoryName = String(category.category_name ?? '').trim();
      const alt = String(category.alt_text ?? '').trim() || categoryName;
      const imageMarkup = image
        ? `<img src="${html(image)}" alt="${html(alt)}" data-homepage-fallback="category" loading="lazy" decoding="async">`
        : `<span class="homepage-category-image-fallback" role="img" aria-label="Fotografía pendiente: ${html(alt || categoryName)}">${html(homepageConfig.labels?.product_image_placeholder || 'Imagen pendiente')}</span>`;
      const labelMarkup = name ? `<span>${html(name)}</span>` : '';
      return `<button type="button" class="homepage-category-tile" data-home-category="${html(categoryName)}">${imageMarkup}${labelMarkup}</button>`;
    }).join('');
    region.hidden = categories.length === 0;
    bindHomepageImageFallbacks(grid);
    grid.querySelectorAll('[data-home-category]').forEach((button) => {
      button.addEventListener('click', () => {
        navigateToCategory(button.dataset.homeCategory);
      });
    });
  }

  // All products selected for a section, not just the number shown on the Home card.
  // "Ver más" uses this same validated set so it never falls back to the full catalog.
  function sectionProductIds(section) {
    if (!Array.isArray(section?.product_ids)) return [];
    const selected = [];
    const used = new Set();
    for (const id of section.product_ids) {
      const key = String(id ?? '').trim();
      if (!key || used.has(key)) continue;
      used.add(key);
      const product = productById(key);
      if (!product || !isHomepageProductAvailableForPurchase(product)) continue;
      if (section.key === 'discounts' || (section.key === 'promotions' && Object.prototype.hasOwnProperty.call(section.compare_prices || {}, key))) {
        const previousPrice = Number(section.compare_prices?.[key]);
        const currentPrice = Number(product.sale_price);
        if (!Number.isSafeInteger(previousPrice) || !Number.isFinite(currentPrice) || currentPrice <= 0 || previousPrice <= currentPrice) continue;
      }
      selected.push(key);
    }
    return selected;
  }

  function sectionProducts(section) {
    if (!Number.isSafeInteger(Number(section?.product_limit))) return [];
    const limit = Math.max(0, Math.min(100, Number(section.product_limit)));
    if (!limit) return [];
    return sectionProductIds(section).slice(0, limit).map(productById).filter(Boolean);
  }

  function productCardData(product, section) {
    const images = typeof productImages === 'function' ? productImages(product) : [];
    const image = Array.isArray(images) ? images.map(safeHttpsUrl).find(Boolean) || '' : '';
    const name = String(product?.name ?? '').trim();
    const price = editorialProductPriceMarkup(product, section);
    const stock = typeof productStockTotal === 'function' ? productStockTotal(product) : 0;
    return { id: String(product?.id ?? ''), name, image, price, stock };
  }

  function editorialProductPriceMarkup(product, section) {
    const productId = String(product?.id ?? '');
    if (['promotions', 'discounts'].includes(section?.key) && Object.prototype.hasOwnProperty.call(section.compare_prices || {}, productId)) {
      const currentPrice = Number(product?.sale_price);
      const previousPrice = Number(section.compare_prices?.[productId]);
      if (!Number.isSafeInteger(previousPrice) || !Number.isFinite(currentPrice) || currentPrice <= 0 || previousPrice <= currentPrice) return '';
      const format = (amount) => html(typeof money === 'function'
        ? money(amount)
        : new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(amount));
      const percentage = Math.round(((previousPrice - currentPrice) / previousPrice) * 100);
      return `<del class="commercialOldPrice">${format(previousPrice)}</del><strong class="commercialPromoPrice">${format(currentPrice)}</strong><span class="commercialDiscountPercent">${percentage}% DTO.</span>`;
    }
    if (typeof productPublicPriceMarkup === 'function') return productPublicPriceMarkup(product);
    const raw = product?.sale_price;
    if ((typeof raw !== 'number' && typeof raw !== 'string') || (typeof raw === 'string' && !raw.trim())) return '';
    const price = Number(raw);
    if (!Number.isFinite(price) || price < 0) return '';
    try {
      const formatted = typeof money === 'function'
        ? money(price)
        : new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(price);
      return html(formatted);
    } catch (_) {
      return '';
    }
  }

  function sectionCardMarkup(product, section) {
    const data = productCardData(product, section);
    const media = data.image
      ? `<img src="${html(data.image)}" alt="${html(data.name)}" data-homepage-fallback="product" loading="lazy" decoding="async">`
      : `<span class="homepage-product-no-image" role="img" aria-label="Fotografía pendiente: ${html(data.name)}">${html(homepageConfig.labels?.product_image_placeholder || 'Imagen pendiente')}</span>`;
    return `<article class="homepage-product-card"><button type="button" class="homepage-product-open" data-home-product-id="${html(data.id)}" aria-label="Ver detalles de ${html(data.name)}"><span class="homepage-product-media">${media}</span><span class="homepage-product-name">${html(data.name)}</span><span class="homepage-product-price">${data.price}</span></button></article>`;
  }

  function applyEditorialProductFilter(section) {
    const ids = sectionProductIds(section);
    if (!ids.length) return;
    const key = String(section?.key || '').trim();
    const title = String(section?.title || '').trim();
    if (typeof window.navigateSirevyaCollection === 'function'
        && window.navigateSirevyaCollection(key, ids, title)) return;
    window.__SIREVYA_HOMEPAGE_PRODUCT_ID_FILTER = ids;
    window.__SIREVYA_HOMEPAGE_SECTION_VIEW_TITLE = title;
    if (openCatalogView()) {
      const url = new URL(window.location.href);
      url.searchParams.set('coleccion', key);
      history.replaceState(history.state, '', url.pathname + (url.search ? url.search : ''));
    }
    if (typeof render === 'function') render();
    scrollToCatalog();
  }

  function restoreEditorialCollectionFromUrl() {
    if (!homepageConfig) return false;
    const key = new URLSearchParams(window.location.search).get('coleccion');
    if (!key) {
      delete window.__SIREVYA_HOMEPAGE_PRODUCT_ID_FILTER;
      delete window.__SIREVYA_HOMEPAGE_SECTION_VIEW_TITLE;
      window.refreshSirevyaCategoryRouteHeader?.();
      return false;
    }
    const section = homepageConfig?.sections?.find(row => row && row.key === key && row.active === true);
    const ids = section ? sectionProductIds(section) : [];
    if (!section || !ids.length) {
      // Fail closed: a stale/depleted editorial link must never fall back to all catalog products.
      window.__SIREVYA_HOMEPAGE_PRODUCT_ID_FILTER = [];
      window.__SIREVYA_HOMEPAGE_SECTION_VIEW_TITLE = String(section?.title || key || 'Colección').trim();
      window.refreshSirevyaCategoryRouteHeader?.();
      window.render?.();
      return false;
    }
    window.__SIREVYA_HOMEPAGE_PRODUCT_ID_FILTER = ids;
    window.__SIREVYA_HOMEPAGE_SECTION_VIEW_TITLE = String(section.title || '').trim();
    window.refreshSirevyaCategoryRouteHeader?.();
    return true;
  }

  window.restoreSirevyaEditorialCollection = restoreEditorialCollectionFromUrl;

  function renderEditorialSections() {
    const region = node('homepageEditorialSections');
    if (!region) return;
    const sections = homepageConfig.sections
      .filter((section) => section.active === true && SECTION_KEYS.has(section.key) && String(section.title ?? '').trim() && ['rail', 'grid'].includes(section.layout))
      .map((section) => ({ section, products: sectionProducts(section) }))
      .filter((entry) => entry.products.length > 0 || String(entry.section.empty_message || '').trim().length > 0);
    const signature = JSON.stringify(sections.map(({ section, products }) => [
      section.key, section.title, section.empty_message, section.show_view_more === true, section.product_limit, section.layout, section.sort_order,
      section.product_ids, section.compare_prices, homepageConfig.labels?.view_more_label, homepageConfig.labels?.product_image_placeholder,
      products.map(product => productCardData(product, section))
    ]));
    if (signature === sectionSignature) return;
    sectionSignature = signature;
    region.innerHTML = sections.map(({ section, products }) => {
      const viewMore = products.length > 0 && section.show_view_more === true ? `<button type="button" class="homepage-view-more" data-home-view-more="${html(section.key)}">${html(homepageConfig.labels?.view_more_label || 'Ver más')}</button>` : '';
      const content = products.length > 0
        ? `<div class="homepage-product-list homepage-product-list--${section.layout}">${products.map(product => sectionCardMarkup(product, section)).join('')}</div>`
        : `<p class="homepage-empty-section-message">${html(section.empty_message)}</p>`;
      return `<section id="homepage-section-${html(section.key)}" class="homepage-editorial-section" data-home-section="${html(section.key)}"><div class="homepage-section-heading"><h2>${html(section.title)}</h2>${viewMore}</div>${content}</section>`;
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
        const section = sections.find((entry) => entry.section.key === button.dataset.homeViewMore)?.section;
        if (button.dataset.homeViewMore === 'best_sellers') {
          const sort = node('sort');
          if (sort && sort.value !== 'best_selling') {
            sort.value = 'best_selling';
            if (typeof syncPriceOrderFromSort === 'function') syncPriceOrderFromSort();
          }
        }
        if (section) applyEditorialProductFilter(section);
        else scrollToCatalog();
      });
    });
  }

  function renderHomepageTicker() {
    const ticker = document.querySelector('.jmTicker');
    const track = ticker?.querySelector('.jmTickerTrack');
    if (!ticker || !track) return;
    const config = homepageConfig?.ticker || {};
    const messages = Array.isArray(config.messages) ? config.messages.filter(message => typeof message === 'string' && message.trim()).slice(0, 10) : [];
    const enabled = config.enabled !== false && messages.length > 0;
    ticker.hidden = !enabled;
    ticker.setAttribute('aria-hidden', enabled ? 'false' : 'true');
    const signature = JSON.stringify([enabled, messages]);
    if (!enabled) {
      track.replaceChildren();
      track.dataset.homepageTickerSignature = signature;
      return;
    }
    const markerFor = (message, copy = false) => {
      if (message === '✦ Envío gratis a todo Cali') return copy ? ' data-shipping-cali-copy' : ' data-shipping-cali';
      if (message === '✦ Envío gratis a otras ciudades desde $130.000') return copy ? ' data-shipping-policy-copy' : ' data-shipping-policy';
      if (message === '✦ Pago contra entrega en Cali') return copy ? ' data-cod-policy-copy hidden' : ' data-cod-policy hidden';
      return '';
    };
    const sequence = messages.map(message => `<span${markerFor(message)}>${html(message.trim())}</span>`).join('');
    const sequenceCopy = messages.map(message => `<span${markerFor(message, true)}>${html(message.trim())}</span>`).join('');
    if (track.dataset.homepageTickerSignature === signature) return;
    track.dataset.homepageTickerSignature = signature;
    track.innerHTML = `<div class="jmTickerSequence">${sequence}</div><div class="jmTickerSequence" aria-hidden="true">${sequenceCopy}</div>`;
    if (typeof window.updateStorefrontShippingCopy === 'function') window.updateStorefrontShippingCopy();
    if (typeof window.updateCODPolicyTicker === 'function') window.updateCODPolicyTicker();
  }

  function applyHomepageCtaStyle() {
    const ctaDefaults = Object.freeze({ fill: '#7b1730', border: '#5b1024' });
    const style = homepageConfig?.cta_style && typeof homepageConfig.cta_style === 'object' ? homepageConfig.cta_style : {};
    const hex = (value, fallback) => (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback);
    const root = document.documentElement;
    if (!root?.style) return;
    root.style.setProperty('--sirevya-home-cta-fill', hex(style.fill, ctaDefaults.fill));
    root.style.setProperty('--sirevya-home-cta-border', hex(style.border, ctaDefaults.border));
  }

  function renderHomepage() {
    if (!homepageConfig) return hideHomepage();
    applyHomepageCtaStyle();
    renderHomepageTicker();
    renderBannerArea();
    renderFeaturedCategories();
    renderEditorialSections();
    const root = node('storefrontHomepage');
    if (root) root.hidden = !!node('homepageBannerRegion')?.hidden && !!node('homepageFeaturedCategories')?.hidden && !!node('homepageEditorialSections')?.hidden;
    const legacyBenefits = node('legacyBenefits');
    if (legacyBenefits) legacyBenefits.hidden = !!root && !root.hidden;
    document.body.classList.toggle('sirevya-editorial-home', !!root && !root.hidden);
    window.setSirevyaOfficialHomepageVisibility?.({
      hero: !node('homepageBannerRegion')?.hidden,
      categories: !node('homepageFeaturedCategories')?.hidden
    });
    renderHomepagePreviewNotice();
  }

  function hideHomepage() {
    clearTimeout(autoplayTimer);
    autoplayTimer = 0;
    document.body.classList.remove('sirevya-editorial-home');
    ['storefrontHomepage', 'homepageBannerRegion', 'homepageFeaturedCategories', 'homepageEditorialSections'].forEach((id) => {
      const item = node(id);
      if (item) item.hidden = true;
    });
    const legacyBenefits = node('legacyBenefits');
    if (legacyBenefits) legacyBenefits.hidden = false;
    window.setSirevyaOfficialHomepageVisibility?.({ hero: false, categories: false });
  }

  function isConnectedEditorPreview() {
    return window.parent !== window
      && new URLSearchParams(window.location.search).get('editor-preview') === '1';
  }

  function isSandboxStorefrontPage() {
    const marker = document.querySelector('meta[name="sirevya-environment"]');
    return ['sandbox', 'production'].includes(marker?.getAttribute('content'));
  }

  function isLocalHomepagePreview() {
    if (!isSandboxStorefrontPage()) return false;
    const target = document.querySelector('meta[name="sirevya-build-target"]');
    return target?.getAttribute('content') === 'preview-local';
  }

  async function loadLocalHomepagePreviewData() {
    try {
      await Promise.resolve(window.__SIREVYA_PREVIEW_DATA_READY);
    } catch (_) {
      // A failed local preview bundle is handled as missing local data below.
    }
    let config = window.__SIREVYA_HOMEPAGE_PREVIEW_CONFIG ?? window.__SIREVYA_PREVIEW_DEFAULT_CONFIG ?? null;
    let rows = window.__SIREVYA_HOMEPAGE_PREVIEW_ROWS ?? window.__SIREVYA_PREVIEW_PRODUCTS ?? null;
    if (!config || !Array.isArray(rows)) {
      try {
        const stored = JSON.parse(window.localStorage.getItem('sirevya-homepage-preview-v1') || 'null');
        if (!config) config = stored?.config ?? stored?.homepage_config
          ?? (Array.isArray(stored?.banners) && Array.isArray(stored?.sections) ? stored : null);
        if (!Array.isArray(rows)) rows = stored?.products ?? stored?.rows ?? stored?.catalog;
      } catch (_) {
        // Local preview storage is optional and read-only; an unavailable key does not affect the storefront.
      }
    }
    return { config, rows: Array.isArray(rows) ? rows : null };
  }

  function renderHomepagePreviewNotice() {
    if (!isLocalHomepagePreview()) return;
    const root = node('storefrontHomepage');
    if (!root) return;
    root.classList.add('homepage-preview');
    if (document.querySelector('.preview-review-note')) return;
    let notice = node('homepagePreviewNotice');
    if (!notice) {
      notice = document.createElement('p');
      notice.id = 'homepagePreviewNotice';
      notice.className = 'homepage-preview-notice';
      notice.setAttribute('role', 'note');
      notice.textContent = 'VISTA PREVIA LOCAL · No publica cambios ni modifica la configuración de Sandbox. La configuración y las filas de catálogo se leen solo desde la vista previa local.';
      root.insertBefore(notice, root.firstChild);
    }
  }

  function handlePreviewConfigReady() {
    if (!isLocalHomepagePreview()) return;
    homepageConfig = null;
    configPromise = null;
    bannerMediaSignature = bannerCopySignature = bannerPresentationSignature = bannerIntervalSignature = bannerCatalogSignature = null;
    activeBannerId = '';
    categorySignature = null;
    sectionSignature = null;
    refreshStorefrontHomepage();
  }

  function retryHomepageConfigIfNeeded() {
    if (typeof catalogInitialLoadComplete === 'undefined' || !catalogInitialLoadComplete) return;
    if (document.hidden || homepageConfig || configPromise) return;
    refreshStorefrontHomepage();
  }

  async function loadHomepageConfig() {
    try {
      if (connectedDraftConfig) {
        if (!homepageConfig) homepageConfig = normalizeConfig(connectedDraftConfig);
        renderHomepage();
        restoreEditorialCollectionFromUrl();
        if (new URLSearchParams(window.location.search).has('coleccion')) window.render?.();
        return;
      }
      if (isLocalHomepagePreview()) {
        const previewData = await loadLocalHomepagePreviewData();
        homepagePreviewProducts = previewData.rows;
        homepageConfig = normalizeConfig(previewData.config);
        if (!homepageConfig) throw new Error('An explicit local homepage preview config is required');
        renderHomepage();
        restoreEditorialCollectionFromUrl();
        if (new URLSearchParams(window.location.search).has('coleccion')) window.render?.();
        return;
      }
      if (!isSandboxStorefrontPage()) throw new Error('Storefront homepage is disabled outside an explicitly marked Sirevya storefront.');
      if (typeof sb === 'undefined' || !sb || typeof sb.rpc !== 'function') throw new Error('Public homepage RPC unavailable');
      const early = window.__sirevyaEarlyHomepageConfigPromise;
      const { data, error } = early ? await early : await sb.rpc('get_public_homepage_config');
      if (error) throw error;
      homepageConfig = normalizeConfig(connectedDraftConfig || data);
      if (!homepageConfig) throw new Error('Invalid public homepage config');
      renderHomepage();
      restoreEditorialCollectionFromUrl();
      if (new URLSearchParams(window.location.search).has('coleccion')) window.render?.();
    } catch (_) {
      if (connectedDraftConfig) {
        if (!homepageConfig) homepageConfig = normalizeConfig(connectedDraftConfig);
        renderHomepage();
        return;
      }
      homepageConfig = null;
      hideHomepage();
      configPromise = null;
    }
  }

  function refreshStorefrontHomepage() {
    if (!configPromise) configPromise = loadHomepageConfig();
    if (homepageConfig) renderHomepage();
  }

  window.refreshStorefrontHomepage = refreshStorefrontHomepage;
})();
