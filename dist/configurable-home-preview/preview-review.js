(() => {
  'use strict';
  const meta = document.querySelector('meta[name="sirevya-build-target"]');
  const target = meta?.content;
  if (!['preview-local', 'review-sandbox-readonly'].includes(target)) return;
  const localPreview = target === 'preview-local';
  const notify = () => {
    const message = 'Vista previa local: puedes revisar carrito y checkout, pero no crear pedidos ni realizar pagos.';
    if (typeof window.showToast === 'function') window.showToast(message);
    else if (typeof window.toast === 'function') window.toast(message);
  };
  const protectCheckout = () => {
    const button = document.querySelector('.checkoutConfirm');
    if (button) {
      const label = 'Compras deshabilitadas en esta revisión';
      if (button.textContent !== label) button.textContent = label;
      if (!button.disabled) button.disabled = true;
    }
    document.querySelectorAll('.onlinePaymentOption').forEach(element => { element.hidden = true; });
  };
  const checkout = document.getElementById('checkoutModal');
  if (checkout && typeof MutationObserver === 'function') {
    new MutationObserver(protectCheckout).observe(checkout, { attributes: true, attributeFilter: ['class', 'disabled'], childList: true, subtree: true });
  }
  const apply = async () => {
    if (localPreview) await window.__SIREVYA_PREVIEW_DATA_READY;
    window.refreshStorefrontHomepage?.();
    protectCheckout();
  };
  document.addEventListener('click', event => {
    const target = event.target.closest('.checkoutConfirm,[data-preview-purchase]');
    if (!target) return;
    event.preventDefault(); event.stopImmediatePropagation(); notify();
  }, true);
  if (localPreview) {
    window.addEventListener('storage', event => {
      if (event.key !== 'sirevya-homepage-preview-v1') return;
      try { window.__SIREVYA_HOMEPAGE_PREVIEW_CONFIG = JSON.parse(event.newValue || 'null') || window.__SIREVYA_PREVIEW_DEFAULT_CONFIG; } catch (_) { return; }
      window.dispatchEvent(new Event('sirevya:preview-config-ready'));
    });
  }
  apply().catch(error => console.error('No se pudo completar la revisión local.', error.message));
})();
