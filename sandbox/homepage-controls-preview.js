(() => {
  'use strict';

  const SETTINGS_KEY = 'sirevya.homepage-config-preview.v1';
  const CATEGORY_OPTIONS = [
    { key: 'bodys', label: 'Bodys', enabled: true },
    { key: 'corsets', label: 'Corsets', enabled: true },
    { key: 'conjuntos', label: 'Conjuntos', enabled: true },
    { key: 'lenceria', label: 'Lencería', enabled: false }
  ];
  const SECTION_OPTIONS = [
    { key: 'best_sellers', name: 'Más vendidos', enabled: true, categories: ['bodys', 'corsets', 'conjuntos'] },
    { key: 'promotions', name: 'Promociones para ti', enabled: true, categories: ['bodys', 'corsets', 'conjuntos'] },
    { key: 'favorites', name: 'Favoritos', enabled: true, categories: ['bodys', 'corsets', 'conjuntos'] },
    { key: 'special_offers', name: 'Ofertas especiales', enabled: true, categories: ['bodys', 'corsets', 'conjuntos'] }
  ];
  const DEFAULT_CONFIG = {
    banners: [{
      enabled: true,
      eyebrow: 'SIREVYA · MODA ÍNTIMA',
      titleFirst: 'Siéntete',
      titleSecond: 'Increíble',
      body: 'Corsets, bodys, conjuntos y más para resaltar tu estilo.',
      cta: 'Descubrir colección',
      image: '/assets/homepage-demo-hero.webp'
    }],
    categories: CATEGORY_OPTIONS.map(item => ({ key: item.key, name: item.label, enabled: item.enabled })),
    sections: SECTION_OPTIONS.map(item => ({ ...item })),
    theme: { ruby: '#7b1730', blush: '#f7e7eb' }
  };
  const ALLOWED_IMAGES = new Set([
    '/assets/homepage-demo-hero.webp',
    '/assets/reference-demo/category-product-atlas.webp'
  ]);
  const clone = value => JSON.parse(JSON.stringify(value));
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
  const safeColor = value => /^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value) : '';
  const safeImage = value => ALLOWED_IMAGES.has(value) ? value : '/assets/homepage-demo-hero.webp';
  const cleanText = (value, fallback, limit = 100) => {
    const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, limit);
    return text || fallback;
  };

  function loadConfig() {
    let saved = null;
    try {
      saved = JSON.parse(window.localStorage.getItem(SETTINGS_KEY) || 'null');
    } catch {
      saved = null;
    }
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return clone(DEFAULT_CONFIG);

    const config = clone(DEFAULT_CONFIG);
    if (Array.isArray(saved.banners)) {
      config.banners = saved.banners.slice(0, 4).map(item => ({
        enabled: item?.enabled !== false,
        eyebrow: cleanText(item?.eyebrow, 'SIREVYA · MODA ÍNTIMA', 60),
        titleFirst: cleanText(item?.titleFirst, 'Siéntete', 60),
        titleSecond: cleanText(item?.titleSecond, 'Increíble', 60),
        body: cleanText(item?.body, 'Corsets, bodys, conjuntos y más para resaltar tu estilo.', 240),
        cta: cleanText(item?.cta, 'Descubrir colección', 60),
        image: safeImage(item?.image)
      }));
    }
    if (Array.isArray(saved.categories)) {
      const entries = new Map(saved.categories.map(item => [item?.key, item]));
      config.categories = CATEGORY_OPTIONS.map(base => {
        const item = entries.get(base.key) || base;
        return { ...base, name: cleanText(item.name, base.label, 48), enabled: item.enabled !== false };
      });
      saved.categories.forEach(item => {
        const index = config.categories.findIndex(base => base.key === item?.key);
        if (index >= 0) {
          const [entry] = config.categories.splice(index, 1);
          config.categories.push(entry);
        }
      });
    }
    if (Array.isArray(saved.sections)) {
      const entries = new Map(saved.sections.map(item => [item?.key, item]));
      config.sections = SECTION_OPTIONS.map(base => {
        const item = entries.get(base.key) || base;
        const chosen = Array.isArray(item.categories)
          ? [...new Set(item.categories.filter(key => CATEGORY_OPTIONS.some(category => category.key === key)))]
          : [...base.categories];
        return { ...base, name: cleanText(item.name, base.name, 48), enabled: item.enabled !== false, categories: chosen };
      });
      saved.sections.forEach(item => {
        const index = config.sections.findIndex(base => base.key === item?.key);
        if (index >= 0) {
          const [entry] = config.sections.splice(index, 1);
          config.sections.push(entry);
        }
      });
    }
    if (saved.theme && typeof saved.theme === 'object') {
      config.theme.ruby = safeColor(saved.theme.ruby) || config.theme.ruby;
      config.theme.blush = safeColor(saved.theme.blush) || config.theme.blush;
    }
    return config;
  }

  let config = loadConfig();
  const bannerEditors = document.getElementById('bannerEditors');
  const categoryEditors = document.getElementById('categoryEditors');
  const sectionEditors = document.getElementById('sectionEditors');
  const saveStatus = document.getElementById('saveStatus');
  const editorRoot = document.querySelector('.config-app');

  function orderButtons(collection, index, length) {
    return `<span class="editor-order"><button type="button" data-action="move" data-collection="${collection}" data-index="${index}" data-direction="-1" aria-label="Subir" ${index === 0 ? 'disabled' : ''}>↑</button><button type="button" data-action="move" data-collection="${collection}" data-index="${index}" data-direction="1" aria-label="Bajar" ${index === length - 1 ? 'disabled' : ''}>↓</button></span>`;
  }

  function renderBanners() {
    bannerEditors.innerHTML = config.banners.length ? config.banners.map((banner, index) => `
      <article class="editor-row banner-row">
        ${orderButtons('banners', index, config.banners.length)}
        <div class="editor-fields banner-fields">
          <div class="editor-title-line"><strong>Diapositiva ${index + 1}</strong><label class="switch-line"><input type="checkbox" data-collection="banners" data-index="${index}" data-field="enabled" ${banner.enabled ? 'checked' : ''}> Mostrar</label></div>
          <div class="editor-two-col"><input type="text" maxlength="60" aria-label="Texto superior" placeholder="Texto superior" data-collection="banners" data-index="${index}" data-field="eyebrow" value="${escapeHtml(banner.eyebrow)}"><input type="text" maxlength="60" aria-label="Botón de portada" placeholder="Texto del botón" data-collection="banners" data-index="${index}" data-field="cta" value="${escapeHtml(banner.cta)}"></div>
          <div class="editor-two-col"><input type="text" maxlength="60" aria-label="Primera línea del titular" placeholder="Primera línea" data-collection="banners" data-index="${index}" data-field="titleFirst" value="${escapeHtml(banner.titleFirst)}"><input type="text" maxlength="60" aria-label="Segunda línea del titular" placeholder="Segunda línea" data-collection="banners" data-index="${index}" data-field="titleSecond" value="${escapeHtml(banner.titleSecond)}"></div>
          <textarea maxlength="240" aria-label="Texto descriptivo" data-collection="banners" data-index="${index}" data-field="body">${escapeHtml(banner.body)}</textarea>
          <label class="banner-image-label">Imagen de referencia<select data-collection="banners" data-index="${index}" data-field="image"><option value="/assets/homepage-demo-hero.webp" ${banner.image === '/assets/homepage-demo-hero.webp' ? 'selected' : ''}>Hero aprobado de #168</option><option value="/assets/reference-demo/category-product-atlas.webp" ${banner.image === '/assets/reference-demo/category-product-atlas.webp' ? 'selected' : ''}>Atlas de imágenes de muestra</option></select></label>
        </div>
        <span class="editor-row-actions"><button type="button" class="remove-button" data-action="remove-banner" data-index="${index}">Eliminar</button></span>
      </article>`).join('') : '<p class="empty-editor-note">No hay banners activos. Agrega uno para mostrarlo en la portada de demostración.</p>';
  }

  function renderCategories() {
    categoryEditors.innerHTML = config.categories.map((category, index) => `
      <article class="editor-row category-editor-row">
        ${orderButtons('categories', index, config.categories.length)}
        <div class="editor-fields category-fields">
          <input type="text" maxlength="48" aria-label="Nombre de categoría" data-collection="categories" data-index="${index}" data-field="name" value="${escapeHtml(category.name)}">
          <label class="switch-line"><input type="checkbox" data-collection="categories" data-index="${index}" data-field="enabled" ${category.enabled ? 'checked' : ''}> Mostrar</label>
        </div>
        <span class="editor-row-actions"><span class="config-key-label">${escapeHtml(category.key)}</span></span>
      </article>`).join('');
  }

  function renderSections() {
    sectionEditors.innerHTML = config.sections.map((section, index) => `
      <article class="editor-row section-editor-row">
        ${orderButtons('sections', index, config.sections.length)}
        <div class="editor-fields">
          <div class="editor-title-line"><strong>${escapeHtml(section.key.replaceAll('_', ' '))}</strong><label class="switch-line"><input type="checkbox" data-collection="sections" data-index="${index}" data-field="enabled" ${section.enabled ? 'checked' : ''}> Mostrar sección</label></div>
          <input type="text" maxlength="48" aria-label="Nombre de sección" data-collection="sections" data-index="${index}" data-field="name" value="${escapeHtml(section.name)}">
          <div class="section-categories" aria-label="Categorías de tarjetas ilustrativas">${CATEGORY_OPTIONS.map(category => `<label><input type="checkbox" data-collection="sections" data-index="${index}" data-field="categories" data-category-key="${category.key}" ${section.categories.includes(category.key) ? 'checked' : ''}>${escapeHtml(category.label)}</label>`).join('')}</div>
        </div>
      </article>`).join('');
  }

  function renderEditors() {
    renderBanners();
    renderCategories();
    renderSections();
    document.querySelector('[data-theme-color="ruby"]').value = config.theme.ruby;
    document.querySelector('[data-theme-color="blush"]').value = config.theme.blush;
  }

  function renderLivePreview() {
    const activeBanner = config.banners.find(item => item.enabled);
    const liveHero = document.getElementById('liveHero');
    if (liveHero) liveHero.hidden = !activeBanner;
    if (activeBanner) {
      document.getElementById('liveHeroImage').src = safeImage(activeBanner.image);
      document.getElementById('liveEyebrow').textContent = activeBanner.eyebrow;
      document.getElementById('liveTitleFirst').textContent = activeBanner.titleFirst;
      document.getElementById('liveTitleSecond').textContent = activeBanner.titleSecond;
      document.getElementById('liveHeroBody').textContent = activeBanner.body;
      document.getElementById('liveCta').textContent = activeBanner.cta;
    }
    const liveCategories = document.getElementById('liveCategories');
    liveCategories.replaceChildren();
    const enabledCategories = config.categories.filter(item => item.enabled);
    enabledCategories.forEach((category, index) => {
      const tile = document.createElement('div');
      tile.className = 'live-category-tile' + (index === 0 ? ' live-category-tile--wide' : '');
      tile.textContent = category.name;
      liveCategories.appendChild(tile);
    });
    const liveSections = document.getElementById('liveSections');
    liveSections.replaceChildren();
    config.sections.filter(item => item.enabled).forEach(section => {
      const row = document.createElement('div');
      row.className = 'live-section-item';
      const title = document.createElement('span');
      title.textContent = section.name;
      const more = document.createElement('small');
      more.textContent = 'Ver más ›';
      row.append(title, more);
      liveSections.appendChild(row);
    });
    const preview = document.querySelector('.store-preview');
    preview.style.setProperty('--ruby', config.theme.ruby);
    preview.style.setProperty('--blush', config.theme.blush);
  }

  function updateFromInput(target) {
    const collection = target.dataset.collection;
    const index = Number(target.dataset.index);
    const field = target.dataset.field;
    if (collection && Number.isInteger(index) && config[collection]?.[index] && field) {
      const item = config[collection][index];
      if (collection === 'sections' && field === 'categories') {
        const key = target.dataset.categoryKey;
        const selected = new Set(item.categories);
        if (target.checked) selected.add(key);
        else selected.delete(key);
        item.categories = [...selected];
      } else if (target.type === 'checkbox') {
        item[field] = target.checked;
      } else if (field === 'image') {
        item[field] = safeImage(target.value);
      } else {
        item[field] = target.value;
      }
      renderLivePreview();
      return true;
    }
    const themeKey = target.dataset.themeColor;
    if (themeKey && ['ruby', 'blush'].includes(themeKey)) {
      config.theme[themeKey] = safeColor(target.value) || config.theme[themeKey];
      renderLivePreview();
      return true;
    }
    return false;
  }

  function saveConfig(showMessage = true) {
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(config));
      if (showMessage) saveStatus.textContent = 'Guardado sólo en este navegador. Abre la portada para revisar los cambios.';
      return true;
    } catch {
      if (showMessage) saveStatus.textContent = 'El navegador no permitió guardar estos ajustes locales.';
      return false;
    }
  }

  function moveItem(collection, index, direction) {
    const entries = config[collection];
    const next = index + direction;
    if (!Array.isArray(entries) || next < 0 || next >= entries.length) return;
    [entries[index], entries[next]] = [entries[next], entries[index]];
    renderEditors();
    renderLivePreview();
  }

  editorRoot.addEventListener('input', event => updateFromInput(event.target));
  editorRoot.addEventListener('change', event => updateFromInput(event.target));
  editorRoot.addEventListener('click', event => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'add-banner') {
      if (config.banners.length >= 4) {
        saveStatus.textContent = 'La demo admite hasta cuatro banners locales.';
        return;
      }
      config.banners.push({ ...clone(DEFAULT_CONFIG.banners[0]), titleFirst: 'Nueva colección', titleSecond: 'por configurar' });
      renderEditors();
      renderLivePreview();
    } else if (action === 'remove-banner') {
      config.banners.splice(Number(button.dataset.index), 1);
      renderEditors();
      renderLivePreview();
    } else if (action === 'move') {
      moveItem(button.dataset.collection, Number(button.dataset.index), Number(button.dataset.direction));
    } else if (action === 'save') {
      saveConfig();
    } else if (action === 'reset') {
      try { window.localStorage.removeItem(SETTINGS_KEY); } catch {}
      config = clone(DEFAULT_CONFIG);
      renderEditors();
      renderLivePreview();
      saveStatus.textContent = 'Configuración local restablecida. No se modificó ningún catálogo.';
    } else if (action === 'open-store') {
      saveConfig(false);
    }
  });

  renderEditors();
  renderLivePreview();
})();
