(function () {
  'use strict';

  const STORAGE_KEY = 'sirevya_catalog_favorites_v1';
  const HEART_CLASS = 'sirevya-customer-favorite';
  const FILTER_ID = 'sirevyaFavoritesFilter';
  const STATUS_ID = 'sirevyaFavoritesStatus';
  const EMPTY_ID = 'sirevyaFavoritesEmpty';
  const state = { ids: new Set(), filtering: false, observer: null };

  function readSavedIds() {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '[]');
      if (!Array.isArray(parsed)) return [];
      return [...new Set(parsed.map(value => String(value || '').trim()).filter(value => value && value.length <= 160))];
    } catch (_) {
      return [];
    }
  }

  function saveIds() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...state.ids]));
      return true;
    } catch (_) {
      return false;
    }
  }

  function announce(message) {
    const status = document.getElementById(STATUS_ID);
    if (status) status.textContent = message;
  }

  function productName(card) {
    return card.querySelector('.catalogCardTitle .name, .body .name, .name')?.textContent?.trim() || 'este producto';
  }

  function syncHeart(card) {
    const id = String(card.dataset.productId || '');
    const button = card.querySelector('.' + HEART_CLASS);
    if (!button) return;
    const selected = state.ids.has(id);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    button.setAttribute('aria-label', (selected ? 'Quitar de' : 'Agregar a') + ' favoritos: ' + productName(card));
    button.title = selected ? 'Quitar de favoritos' : 'Agregar a favoritos';
    const heart = selected ? '♥' : '♡';
    if (button.textContent !== heart) button.textContent = heart;
    button.classList.toggle('is-selected', selected);
  }

  function toggleFavorite(id) {
    if (!id) return;
    if (state.ids.has(id)) state.ids.delete(id);
    else state.ids.add(id);
    state.filtering = state.ids.size > 0;
    const saved = saveIds();
    refresh();
    if (!saved) announce('Tus favoritos se mantienen mientras esta página esté abierta, pero el navegador no permitió guardarlos.');
    else announce(state.filtering ? 'Mostrando tus productos favoritos.' : 'Se quitó el último favorito. Mostrando todos los productos.');
  }

  function ensureHeart(card) {
    if (!(card instanceof HTMLElement) || card.querySelector('.' + HEART_CLASS)) return;
    const media = card.querySelector('.photo');
    if (!media) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = HEART_CLASS;
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-label', 'Agregar a favoritos: ' + productName(card));
    button.title = 'Agregar a favoritos';
    button.textContent = '♡';
    button.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      toggleFavorite(String(card.dataset.productId || ''));
    });
    button.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
    });
    media.appendChild(button);
    syncHeart(card);
  }

  function ensureControls() {
    const countLine = document.querySelector('.catalogCountLine');
    if (!countLine) return;
    let filter = document.getElementById(FILTER_ID);
    if (!filter) {
      filter = document.createElement('button');
      filter.type = 'button';
      filter.id = FILTER_ID;
      filter.className = 'sirevya-favorites-filter';
      filter.addEventListener('click', function () {
        if (!state.ids.size) return;
        state.filtering = !state.filtering;
        refresh();
        announce(state.filtering ? 'Mostrando tus productos favoritos.' : 'Mostrando todos los productos.');
      });
      countLine.appendChild(filter);
    }
    filter.hidden = state.ids.size === 0;
    filter.textContent = state.filtering ? 'Ver todos los productos' : '♥ Favoritos (' + state.ids.size + ')';
    filter.setAttribute('aria-pressed', state.filtering ? 'true' : 'false');

    let status = document.getElementById(STATUS_ID);
    if (!status) {
      status = document.createElement('p');
      status.id = STATUS_ID;
      status.className = 'sirevya-favorites-status';
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');
      status.hidden = true;
      countLine.insertAdjacentElement('afterend', status);
    }
    status.hidden = !state.filtering;
    if (state.filtering && !status.textContent) status.textContent = 'Tus productos favoritos';

    let empty = document.getElementById(EMPTY_ID);
    if (!empty) {
      empty = document.createElement('div');
      empty.id = EMPTY_ID;
      empty.className = 'sirevya-favorites-empty';
      empty.textContent = 'Todavía no hay productos favoritos disponibles. Toca el corazón de un producto para guardarlo aquí.';
      empty.setAttribute('role', 'status');
      const grid = document.getElementById('grid');
      if (grid) grid.insertAdjacentElement('afterend', empty);
    }
  }

  function applyFilter() {
    const grid = document.getElementById('grid');
    if (!grid) return;
    const cards = [...grid.querySelectorAll('.card[data-product-id]')];
    let visible = 0;
    cards.forEach(card => {
      const id = String(card.dataset.productId || '');
      const hidden = state.filtering && !state.ids.has(id);
      card.hidden = hidden;
      if (!hidden) visible += 1;
      syncHeart(card);
    });
    const empty = document.getElementById(EMPTY_ID);
    if (empty) empty.hidden = !(state.filtering && visible === 0);
    const count = document.getElementById('count');
    if (count) {
      if (state.filtering) count.textContent = visible + ' favorito' + (visible === 1 ? '' : 's');
      else count.textContent = cards.length + ' producto' + (cards.length === 1 ? '' : 's');
    }
  }

  function refresh() {
    ensureControls();
    const grid = document.getElementById('grid');
    if (grid) grid.querySelectorAll('.card[data-product-id]').forEach(ensureHeart);
    ensureControls();
    applyFilter();
  }

  function start() {
    state.ids = new Set(readSavedIds());
    refresh();
    const grid = document.getElementById('grid');
    if (grid && typeof MutationObserver === 'function') {
      state.observer = new MutationObserver(() => refresh());
      state.observer.observe(grid, { childList: true, subtree: true });
    }
    window.addEventListener('storage', function (event) {
      if (event.key !== STORAGE_KEY) return;
      state.ids = new Set(readSavedIds());
      if (!state.ids.size) state.filtering = false;
      refresh();
    });
    window.addEventListener('pageshow', refresh);
    window.addEventListener('sirevya:catalog-rendered', refresh);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}());
