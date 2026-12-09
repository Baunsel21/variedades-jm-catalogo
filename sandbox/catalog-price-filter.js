(function attachSirevyaCatalogPriceFilter(global) {
  'use strict';

  if (!global || global.SirevyaCatalogPriceFilter) return;

  const mountedPanels = new WeakMap();

  function parseBound(value) {
    const text = String(value ?? '').trim();
    if (!text) return null;
    if (!/^\d+$/.test(text)) return NaN;
    const parsed = Number(text);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : NaN;
  }

  function formatCOP(value) {
    if (!Number.isSafeInteger(value) || value < 0) return '';
    try {
      return new Intl.NumberFormat('es-CO', {
        style: 'currency',
        currency: 'COP',
        maximumFractionDigits: 0
      }).format(value);
    } catch (_) {
      return '$' + String(value);
    }
  }

  function create(options = {}) {
    const getPrice = typeof options.getPrice === 'function'
      ? options.getPrice
      : product => product?.sale_price;
    const onChange = typeof options.onChange === 'function' ? options.onChange : () => {};
    let minimum = null;
    let maximum = null;
    let valid = true;
    let mounted = null;

    function getRange() {
      return {
        min: minimum,
        max: maximum,
        active: minimum !== null || maximum !== null,
        valid
      };
    }

    function setRange(value = {}) {
      if (!value || typeof value !== 'object') value = {};
      minimum = parseBound(value.min);
      maximum = parseBound(value.max);
      valid = !Number.isNaN(minimum) && !Number.isNaN(maximum)
        && !(minimum !== null && maximum !== null && minimum > maximum);
      if (mounted && typeof mounted.syncFromRange === 'function') mounted.syncFromRange();
      return getRange();
    }

    function matches(product) {
      const range = getRange();
      if (!range.active || !range.valid) return true;
      let rawPrice;
      try {
        rawPrice = getPrice(product);
      } catch (_) {
        return false;
      }
      let price;
      if (typeof rawPrice === 'number') {
        price = rawPrice;
      } else if (typeof rawPrice === 'string' && /^\d+$/.test(rawPrice.trim())) {
        price = Number(rawPrice.trim());
      } else {
        return false;
      }
      if (!Number.isSafeInteger(price) || price < 0) return false;
      return (minimum === null || price >= minimum)
        && (maximum === null || price <= maximum);
    }

    function notify() {
      try {
        onChange(getRange());
      } catch (error) {
        if (global.console && typeof global.console.error === 'function') {
          global.console.error('Sirevya price-filter callback failed', error);
        }
      }
    }

    function mount(panel) {
      if (!panel || !panel.ownerDocument) return null;
      if (mountedPanels.has(panel)) return mountedPanels.get(panel);

      const document = panel.ownerDocument;
      const fieldset = document.createElement('fieldset');
      fieldset.className = 'sirevya-price-filter';
      fieldset.setAttribute('data-sirevya-price-filter', '');
      const legend = document.createElement('legend');
      legend.textContent = 'Rango de precio';
      fieldset.appendChild(legend);

      const fields = document.createElement('div');
      fields.className = 'sirevya-price-filter-fields';

      const minimumLabel = document.createElement('label');
      minimumLabel.className = 'sirevya-price-filter-field';
      const minimumCaption = document.createElement('span');
      minimumCaption.textContent = 'Desde';
      const minimumInput = document.createElement('input');
      minimumInput.type = 'number';
      minimumInput.min = '0';
      minimumInput.step = '1000';
      minimumInput.inputMode = 'numeric';
      minimumInput.placeholder = 'Ej. 50000';
      minimumInput.setAttribute('aria-label', 'Precio mínimo en pesos colombianos');
      minimumInput.setAttribute('autocomplete', 'off');
      minimumLabel.append(minimumCaption, minimumInput);

      const maximumLabel = document.createElement('label');
      maximumLabel.className = 'sirevya-price-filter-field';
      const maximumCaption = document.createElement('span');
      maximumCaption.textContent = 'Hasta';
      const maximumInput = document.createElement('input');
      maximumInput.type = 'number';
      maximumInput.min = '0';
      maximumInput.step = '1000';
      maximumInput.inputMode = 'numeric';
      maximumInput.placeholder = 'Ej. 150000';
      maximumInput.setAttribute('aria-label', 'Precio máximo en pesos colombianos');
      maximumInput.setAttribute('autocomplete', 'off');
      maximumLabel.append(maximumCaption, maximumInput);
      fields.append(minimumLabel, maximumLabel);
      fieldset.appendChild(fields);

      const footer = document.createElement('div');
      footer.className = 'sirevya-price-filter-footer';
      const status = document.createElement('p');
      status.className = 'sirevya-price-filter-status';
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'sirevya-price-filter-clear';
      clear.textContent = 'Quitar rango';
      clear.hidden = true;
      footer.append(status, clear);
      fieldset.appendChild(footer);

      function updateStatus() {
        const range = getRange();
        minimumInput.setAttribute('aria-invalid', String(Number.isNaN(minimum) || (!valid && minimum !== null)));
        maximumInput.setAttribute('aria-invalid', String(Number.isNaN(maximum) || (!valid && maximum !== null)));
        clear.hidden = !range.active;
        if (!range.valid) {
          status.textContent = 'El precio mínimo no puede superar el máximo. Ajusta el rango para filtrar.';
          status.classList.add('is-error');
        } else if (!range.active) {
          status.textContent = 'Puedes definir un precio mínimo, máximo o ambos.';
          status.classList.remove('is-error');
        } else {
          const parts = [];
          if (range.min !== null) parts.push('desde ' + formatCOP(range.min));
          if (range.max !== null) parts.push('hasta ' + formatCOP(range.max));
          status.textContent = 'Mostrando productos ' + parts.join(' y ') + '.';
          status.classList.remove('is-error');
        }
      }

      function readInputs() {
        setRange({ min: minimumInput.value, max: maximumInput.value });
        updateStatus();
        // An invalid range makes matches() fail open (show all products).
        // Always ask the host catalog to render so a previously valid filter
        // cannot remain visually applied while the user corrects the range.
        notify();
      }

      minimumInput.addEventListener('change', readInputs);
      maximumInput.addEventListener('change', readInputs);
      minimumInput.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
          event.preventDefault();
          readInputs();
        }
      });
      maximumInput.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
          event.preventDefault();
          readInputs();
        }
      });
      function clearRange() {
        minimumInput.value = '';
        maximumInput.value = '';
        setRange({});
        updateStatus();
        notify();
      }
      clear.addEventListener('click', clearRange);

      if (typeof panel.prepend === 'function') panel.prepend(fieldset);
      else panel.insertBefore(fieldset, panel.firstChild || null);
      updateStatus();

      mounted = {
        root: fieldset,
        getRange,
        syncFromRange() {
          const range = getRange();
          minimumInput.value = range.min === null ? '' : String(range.min);
          maximumInput.value = range.max === null ? '' : String(range.max);
          updateStatus();
        },
        setRange(value) {
          return setRange(value);
        },
        matches,
        clear: clearRange,
        destroy() {
          fieldset.remove();
          mountedPanels.delete(panel);
          mounted = null;
        }
      };
      mountedPanels.set(panel, mounted);
      return mounted;
    }

    return { getRange, setRange, matches, mount, clear() { if (mounted) mounted.clear(); else { setRange({}); notify(); } } };
  }

  global.SirevyaCatalogPriceFilter = Object.freeze({ create, formatCOP });
})(typeof window !== 'undefined' ? window : globalThis);
