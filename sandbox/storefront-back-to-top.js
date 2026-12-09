(function attachSirevyaBackToTop(global) {
  'use strict';

  if (!global || global.__sirevyaBackToTop) return;
  const document = global.document;
  const BUTTON_ID = 'sirevyaBackToTop';
  const SHOW_AFTER = 560;
  let button = null;
  let reducedMotion = false;

  try {
    reducedMotion = Boolean(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch (_) {
    reducedMotion = false;
  }

  function currentScrollTop() {
    return Math.max(
      Number(global.scrollY) || 0,
      Number(document.documentElement?.scrollTop) || 0,
      Number(document.body?.scrollTop) || 0
    );
  }

  function updateVisibility() {
    if (!button) return;
    const visible = currentScrollTop() >= SHOW_AFTER;
    button.classList.toggle('is-visible', visible);
    button.setAttribute('aria-hidden', visible ? 'false' : 'true');
    button.tabIndex = visible ? 0 : -1;
  }

  function scrollToTop() {
    try {
      global.scrollTo({ top: 0, left: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
    } catch (_) {
      try { global.scrollTo(0, 0); } catch (_) {}
    }
  }

  function mount() {
    if (!document.body) return;
    const existing = document.getElementById(BUTTON_ID);
    if (existing) {
      button = existing;
      updateVisibility();
      return;
    }
    button = document.createElement('button');
    button.id = BUTTON_ID;
    button.type = 'button';
    button.className = 'sirevya-back-to-top';
    button.textContent = '↑';
    button.title = 'Volver arriba';
    button.setAttribute('aria-label', 'Volver al inicio de la página');
    button.setAttribute('aria-hidden', 'true');
    button.tabIndex = -1;
    button.addEventListener('click', scrollToTop);
    document.body.appendChild(button);
    updateVisibility();
    global.__sirevyaBackToTop = Object.freeze({ update: updateVisibility, destroy() {
      button?.remove();
      button = null;
      delete global.__sirevyaBackToTop;
    } });
  }

  global.addEventListener('scroll', updateVisibility, { passive: true });
  global.addEventListener('pageshow', updateVisibility);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
})(typeof window !== 'undefined' ? window : null);
