(function mountEmptyCatalogHealthPreview() {
  'use strict';

  const root = document.getElementById('catalogHealthPreview');
  if (!root) return;
  const api = window.SirevyaCatalogHealth;
  if (!api || typeof api.mount !== 'function') {
    root.textContent = 'El módulo del panel no está disponible.';
    return;
  }

  const panel = api.mount(root, { products: [] });
  window.addEventListener('pagehide', () => panel?.destroy(), { once: true });
})();
