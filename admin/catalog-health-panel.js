(function attachSirevyaCatalogHealth(global) {
  'use strict';

  if (!global || global.SirevyaCatalogHealth) return;

  let nextPanelId = 0;

  const ISSUE_META = Object.freeze({
    missing_name: { label: 'Nombre pendiente', severity: 'error' },
    missing_code: { label: 'Referencia / SKU pendiente', severity: 'warning' },
    duplicate_code: { label: 'Referencia / SKU duplicado', severity: 'error' },
    invalid_price: { label: 'Precio por revisar', severity: 'error' },
    missing_category: { label: 'Categoría pendiente', severity: 'warning' },
    missing_image: { label: 'Fotografía principal pendiente', severity: 'warning' },
    invalid_image: { label: 'URL de imagen inválida o insegura', severity: 'error' },
    invalid_variant_hex: { label: 'Color de variante con HEX inválido', severity: 'error' },
    duplicate_variant: { label: 'Combinación de color y talla duplicada', severity: 'error' },
    malformed_variant_metadata: { label: 'Metadatos de variante ilegibles', severity: 'error' }
  });

  function cleanText(value) {
    return String(value ?? '').replace(/\s+/g, ' ').trim();
  }

  function decodeBase64Prefix(payload, maxBytes = 64) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const bytes = [];
    let buffer = 0;
    let bits = 0;
    for (let index = 0; index < payload.length && bytes.length < maxBytes; index += 1) {
      const char = payload[index];
      if (char === '=') break;
      const value = alphabet.indexOf(char);
      if (value < 0) return [];
      buffer = (buffer << 6) | value;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        bytes.push((buffer >> bits) & 0xff);
        buffer &= (1 << bits) - 1;
      }
    }
    return bytes;
  }

  function hasRasterSignature(mime, bytes) {
    const ascii = values => String.fromCharCode(...values);
    if (mime === 'image/png') {
      return bytes.length >= 8
        && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
          .every((value, index) => bytes[index] === value);
    }
    if (mime === 'image/jpeg') {
      return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    }
    if (mime === 'image/webp') {
      return bytes.length >= 12 && ascii(bytes.slice(0, 4)) === 'RIFF'
        && ascii(bytes.slice(8, 12)) === 'WEBP';
    }
    if (mime === 'image/gif') {
      return bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(ascii(bytes.slice(0, 6)));
    }
    if (mime === 'image/avif') {
      if (bytes.length < 12 || ascii(bytes.slice(4, 8)) !== 'ftyp') return false;
      const brands = ascii(bytes.slice(8));
      return brands.includes('avif') || brands.includes('avis');
    }
    return false;
  }

  function isUnsafeImageReference(value) {
    const text = String(value ?? '').trim();
    if (!text || /[\s\\\u0000-\u001f\u007f]/.test(text)) return true;
    if (/^data:/i.test(text)) {
      const match = /^data:(image\/(?:png|jpeg|webp|avif|gif));base64,([A-Za-z0-9+/]+={0,2})$/i.exec(text);
      if (!match) return true;
      const payload = match[2];
      const padding = (payload.match(/=+$/) || [''])[0].length;
      const unpaddedLength = payload.length - padding;
      if (padding > 2 || (padding > 0 && payload.length % 4 !== 0) || unpaddedLength % 4 === 1) return true;
      return !hasRasterSignature(match[1].toLowerCase(), decodeBase64Prefix(payload));
    }
    if (/^https:/i.test(text)) {
      try {
        const url = new URL(text);
        return url.protocol !== 'https:' || !url.hostname || url.username !== '' || url.password !== '';
      } catch (_) {
        return true;
      }
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(text) || text.startsWith('//')) return true;
    return false;
  }

  function defaultImageUrls(product) {
    const values = [];
    const seen = new WeakSet();
    const candidates = [
      product?.image_url, product?.image_path, product?.image,
      product?.main_image, product?.photo_url, product?.cover_image,
      product?.images, product?.gallery, product?.product_images
    ];
    function collect(value) {
      if (typeof value === 'string') {
        const text = cleanText(value);
        if (!text) return;
        if (text.startsWith('[') || text.startsWith('{')) {
          if (text.length >= 200000) {
            values.push('invalid-image-reference:oversized-structured-value');
            return;
          }
          try {
            collect(JSON.parse(text));
            return;
          } catch (_) {
            // Malformed JSON-like image metadata is not a usable relative image path.
            values.push('invalid-image-reference:malformed-structured-value');
            return;
          }
        }
        values.push(text);
        return;
      }
      if (Array.isArray(value)) {
        if (seen.has(value)) return;
        seen.add(value);
        value.forEach(collect);
        return;
      }
      if (value && typeof value === 'object') {
        if (seen.has(value)) return;
        seen.add(value);
        // Inspect every supported alias. A blank "url" must not hide a valid
        // image_path/src fallback on the same object.
        for (const key of ['url', 'image_url', 'image_path', 'path', 'src']) {
          if (value[key] !== undefined && value[key] !== null && value[key] !== '') {
            collect(value[key]);
          }
        }
      }
    }
    candidates.forEach(collect);
    return [...new Set(values)];
  }

  function normalizeVariantKeyPart(value) {
    const text = cleanText(value);
    const normalized = typeof text.normalize === 'function'
      ? text.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      : text;
    const lower = normalized.toLocaleLowerCase('es-CO');
    return lower === 'sin color' ? '' : lower;
  }

  function inspectVariantIntegrity(product) {
    const seen = new Map();
    const duplicateDetails = [];
    const invalidHexDetails = [];
    const malformedDetails = [];
    try {
      const variants = product?.variants;
      if (variants !== undefined && variants !== null && !Array.isArray(variants)) {
        malformedDetails.push('La propiedad variants no es una lista.');
      } else {
        const rows = Array.isArray(variants) ? variants : [];
        for (let index = 0; index < rows.length; index += 1) {
          try {
            const variant = rows[index];
            if (!variant || typeof variant !== 'object') {
              malformedDetails.push('Fila ' + (index + 1) + ': registro de variante inválido.');
              continue;
            }
            const rawColor = cleanText(variant.color ?? variant.color_name);
            const rawSize = cleanText(variant.size ?? variant.talla);
            const color = normalizeVariantKeyPart(rawColor);
            const size = normalizeVariantKeyPart(rawSize);
            const key = color + '||' + size;
            const label = (rawColor || 'Sin color') + ' / ' + (rawSize || 'Sin talla');
            if (seen.has(key)) {
              const firstIndex = seen.get(key);
              duplicateDetails.push(label + ' (filas ' + (firstIndex + 1) + ' y ' + (index + 1) + ')');
            } else {
              seen.set(key, index);
            }
            const rawHex = variant.color_hex ?? variant.hex_color ?? variant.colorHex;
            if (rawHex !== undefined && rawHex !== null && cleanText(rawHex)
                && !/^#[0-9a-f]{6}$/i.test(String(rawHex).trim())) {
              invalidHexDetails.push(label + ' · HEX: ' + cleanText(rawHex));
            }
          } catch (_) {
            malformedDetails.push('Fila ' + (index + 1) + ': no se pudieron leer color, talla o HEX.');
          }
        }
      }
    } catch (_) {
      malformedDetails.push('No se pudo leer la lista de variantes del producto.');
    }
    return {
      duplicate: duplicateDetails.length > 0,
      invalidHex: invalidHexDetails.length > 0,
      malformed: malformedDetails.length > 0,
      duplicateDetails,
      invalidHexDetails,
      malformedDetails
    };
  }

  function parseSafeInteger(value, minimum = 0) {
    let numeric;
    if (typeof value === 'number') numeric = value;
    else if (typeof value === 'string' && /^\d+$/.test(value.trim())) numeric = Number(value.trim());
    else return null;
    return Number.isSafeInteger(numeric) && numeric >= minimum ? numeric : null;
  }

  function defaultStock(product) {
    if (product?.stock_metadata_available === true) {
      return product.stock_reliable === true
        && Number.isSafeInteger(product.available_stock)
        && product.available_stock >= 0
        ? product.available_stock
        : null;
    }
    if (Array.isArray(product?.variants) && product.variants.length) {
      let total = 0;
      for (const variant of product.variants) {
        const value = parseSafeInteger(variant?.stock);
        if (value === null) return null;
        total += value;
        if (!Number.isSafeInteger(total)) return null;
      }
      return total;
    }
    if (product?.quantity === null || product?.quantity === undefined || product?.quantity === '') return null;
    return parseSafeInteger(product.quantity);
  }

  function analyze(products, adapters = {}) {
    const rows = Array.isArray(products) ? products.filter(row => row && typeof row === 'object') : [];
    const safeRead = (reader, product) => {
      try { return reader(product); } catch (_) { return null; }
    };
    const getName = typeof adapters.getName === 'function'
      ? adapters.getName
      : product => product.name ?? product.product_name ?? product.title;
    const getCode = typeof adapters.getCode === 'function'
      ? adapters.getCode
      : product => product.code ?? product.sku ?? product.reference;
    const getPrice = typeof adapters.getPrice === 'function'
      ? adapters.getPrice
      : product => product.sale_price ?? product.price;
    const getCategory = typeof adapters.getCategory === 'function'
      ? adapters.getCategory
      : product => product.category ?? product.category_name ?? product.category_id;
    const getImageUrls = typeof adapters.getImageUrls === 'function'
      ? adapters.getImageUrls
      : defaultImageUrls;
    const getStock = typeof adapters.getStock === 'function'
      ? adapters.getStock
      : defaultStock;

    const issues = [];
    const issuesByProduct = new Map();
    const codeGroups = new Map();
    let productsWithStock = 0;
    let outOfStock = 0;
    let unknownStock = 0;
    let inStock = 0;

    function addIssue(product, code, index, detail = '') {
      const meta = ISSUE_META[code];
      const item = {
        code,
        label: meta.label,
        severity: meta.severity,
        detail: cleanText(detail),
        product,
        productId: cleanText(safeRead(row => row.id ?? row.product_id ?? '', product)),
        index,
        productName: cleanText(safeRead(getName, product)) || 'Producto sin nombre',
        productCode: cleanText(safeRead(getCode, product))
      };
      issues.push(item);
      if (!issuesByProduct.has(index)) issuesByProduct.set(index, []);
      issuesByProduct.get(index).push(item);
    }

    rows.forEach((product, index) => {
      const name = cleanText(safeRead(getName, product));
      const code = cleanText(safeRead(getCode, product));
      const codeKey = code.toLocaleUpperCase('es-CO');
      const rawPrice = safeRead(getPrice, product);
      const price = parseSafeInteger(rawPrice, 1);
      const category = safeRead(getCategory, product);
      let imageUrls = [];
      try {
        const candidate = safeRead(getImageUrls, product);
        imageUrls = Array.isArray(candidate)
          ? candidate.filter(value => cleanText(value))
          : (typeof candidate === 'string' && cleanText(candidate) ? [candidate] : []);
      } catch (_) {
        imageUrls = [];
      }

      if (!name) addIssue(product, 'missing_name', index);
      if (!code) addIssue(product, 'missing_code', index);
      else {
        if (!codeGroups.has(codeKey)) codeGroups.set(codeKey, []);
        codeGroups.get(codeKey).push({ product, index });
      }
      if (price === null) addIssue(product, 'invalid_price', index);
      const variantIntegrity = inspectVariantIntegrity(product);
      if (variantIntegrity.invalidHex) {
        addIssue(product, 'invalid_variant_hex', index, variantIntegrity.invalidHexDetails.join(' · '));
      }
      if (variantIntegrity.duplicate) {
        addIssue(product, 'duplicate_variant', index, variantIntegrity.duplicateDetails.join(' · '));
      }
      if (variantIntegrity.malformed) {
        addIssue(product, 'malformed_variant_metadata', index, variantIntegrity.malformedDetails.join(' · '));
      }
      if (category === null || category === undefined || cleanText(category) === '') {
        addIssue(product, 'missing_category', index);
      }
      if (!imageUrls.length) addIssue(product, 'missing_image', index);
      else if (imageUrls.some(isUnsafeImageReference)) addIssue(product, 'invalid_image', index);

      let stock = null;
      try {
        const rawStock = safeRead(getStock, product);
        stock = rawStock === null || rawStock === undefined || rawStock === ''
          ? null
          : parseSafeInteger(rawStock);
      } catch (_) {
        stock = null;
      }
      if (Number.isSafeInteger(stock) && stock >= 0) {
        productsWithStock += 1;
        if (stock === 0) outOfStock += 1;
        else inStock += 1;
      } else {
        unknownStock += 1;
      }
    });

    for (const group of codeGroups.values()) {
      if (group.length < 2) continue;
      for (const item of group) addIssue(item.product, 'duplicate_code', item.index);
    }

    const healthy = rows.filter((_, index) => !issuesByProduct.has(index)).length;
    const counts = Object.fromEntries(Object.keys(ISSUE_META).map(code => [
      code,
      issues.filter(issue => issue.code === code).length
    ]));
    const productIssueCount = issuesByProduct.size;
    return {
      total: rows.length,
      healthy,
      needsReview: productIssueCount,
      issueCount: issues.length,
      healthPercent: rows.length ? Math.round((healthy / rows.length) * 100) : null,
      productsWithStock,
      inStock,
      outOfStock,
      unknownStock,
      counts,
      issues,
      issuesByProduct,
      products: rows
    };
  }

  function csvField(value) {
    let text = String(value ?? '');
    // Spreadsheet programs may execute cells beginning with formula markers.
    if (/^[\s\u0000-\u001f]*[=+\-@]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function buildIssuesCsv(report, selectedIssue = 'all') {
    const rows = Array.isArray(report?.issues) ? report.issues : [];
    const filtered = rows.filter(issue => selectedIssue === 'all' || issue.code === selectedIssue);
    const header = ['Producto', 'Referencia / SKU', 'Incidencia', 'Detalle', 'Código', 'Severidad'];
    const lines = [header, ...filtered.map(issue => [
      issue.productName,
      issue.productCode,
      issue.label,
      issue.detail,
      issue.code,
      issue.severity
    ])].map(row => row.map(csvField).join(','));
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  function downloadIssuesCsv(report, selectedIssue, document, environment) {
    if (!environment || typeof environment.Blob !== 'function' ||
        !environment.URL || typeof environment.URL.createObjectURL !== 'function') return false;
    const csv = buildIssuesCsv(report, selectedIssue);
    const blob = new environment.Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = environment.URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'sirevya-auditoria-catalogo-' + new Date().toISOString().slice(0, 10) + '.csv';
    anchor.hidden = true;
    (document.body || document.documentElement).appendChild(anchor);
    try {
      anchor.click();
    } finally {
      anchor.remove();
      const revoke = () => environment.URL.revokeObjectURL(url);
      if (typeof environment.setTimeout === 'function') environment.setTimeout(revoke, 1000);
      else revoke();
    }
    return true;
  }

  function make(document, tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = String(text);
    return element;
  }

  function mount(root, options = {}) {
    if (!root || !root.ownerDocument) return null;
    const document = root.ownerDocument;
    let products = Array.isArray(options.products) ? options.products : [];
    let selectedIssue = 'all';
    let visibleLimit = 100;
    let report = null;

    function render(recalculate = false) {
      if (recalculate || !report) report = analyze(products, options);
      root.replaceChildren();
      const panel = make(document, 'section', 'sirevya-catalog-health');
      const titleId = 'sirevyaCatalogHealthTitle-' + (++nextPanelId);
      panel.setAttribute('aria-labelledby', titleId);
      const header = make(document, 'header', 'sirevya-catalog-health-header');
      const heading = make(document, 'div', 'sirevya-catalog-health-heading');
      const title = make(document, 'h2', '', 'Salud del catálogo');
      title.id = titleId;
      heading.append(
        title,
        make(document, 'p', '', 'Revisión de calidad de solo lectura. No modifica productos ni inventario.')
      );
      const score = make(document, 'div', 'sirevya-catalog-health-score');
      score.append(
        make(document, 'strong', '', report.healthPercent === null ? '—' : report.healthPercent + '%'),
        make(document, 'span', '', 'registros completos')
      );
      header.append(heading, score);
      panel.appendChild(header);

      const metrics = make(document, 'div', 'sirevya-catalog-health-metrics');
      const metricValues = [
        ['Productos', report.total],
        ['Nombre pendiente', report.counts.missing_name],
        ['Referencia pendiente', report.counts.missing_code],
        ['Sin fotografía', report.counts.missing_image],
        ['URL de imagen inválida', report.counts.invalid_image],
        ['Precio por revisar', report.counts.invalid_price],
        ['Sin categoría', report.counts.missing_category],
        ['SKU duplicados', report.counts.duplicate_code],
        ['Stock sin verificar', report.unknownStock]
      ];
      for (const [label, value] of metricValues) {
        const card = make(document, 'div', 'sirevya-catalog-health-metric');
        card.append(make(document, 'strong', '', value), make(document, 'span', '', label));
        metrics.appendChild(card);
      }
      panel.appendChild(metrics);

      const tools = make(document, 'div', 'sirevya-catalog-health-tools');
      tools.appendChild(make(document, 'label', '', 'Incidencias para revisar'));
      const select = make(document, 'select', 'sirevya-catalog-health-select');
      select.setAttribute('aria-label', 'Filtrar incidencias del catálogo');
      const all = make(document, 'option', '', 'Todas las incidencias');
      all.value = 'all';
      select.appendChild(all);
      for (const [code, meta] of Object.entries(ISSUE_META)) {
        if (!report.counts[code]) continue;
        const option = make(document, 'option', '', meta.label + ' (' + report.counts[code] + ')');
        option.value = code;
        select.appendChild(option);
      }
      if (selectedIssue !== 'all' && !report.counts[selectedIssue]) selectedIssue = 'all';
      select.value = selectedIssue;
      select.addEventListener('change', () => {
        selectedIssue = select.value;
        visibleLimit = 100;
        render(false);
      });
      tools.appendChild(select);
      const exportButton = make(document, 'button', 'sirevya-catalog-health-export', 'Exportar CSV');
      exportButton.type = 'button';
      exportButton.disabled = !report.issues.some(issue => selectedIssue === 'all' || issue.code === selectedIssue);
      exportButton.setAttribute('aria-label', 'Exportar las incidencias filtradas a un archivo CSV');
      const exportStatus = make(document, 'p', 'sirevya-catalog-health-export-status', '');
      exportStatus.setAttribute('role', 'status');
      exportStatus.setAttribute('aria-live', 'polite');
      exportStatus.hidden = true;
      exportButton.addEventListener('click', () => {
        try {
          if (downloadIssuesCsv(report, selectedIssue, document, global)) {
            exportStatus.textContent = 'CSV generado. Revisa las descargas de tu navegador.';
            exportStatus.className = 'sirevya-catalog-health-export-status is-success';
          } else {
            exportStatus.textContent = 'Este navegador no permite generar la descarga CSV.';
            exportStatus.className = 'sirevya-catalog-health-export-status is-error';
          }
        } catch (error) {
          exportStatus.textContent = 'No se pudo generar el CSV. Vuelve a intentarlo.';
          exportStatus.className = 'sirevya-catalog-health-export-status is-error';
          if (global.console && typeof global.console.error === 'function') {
            global.console.error('Sirevya catalog-health CSV export failed', error);
          }
        }
        exportStatus.hidden = false;
      });
      tools.appendChild(exportButton);
      tools.appendChild(exportStatus);
      panel.appendChild(tools);

      const list = make(document, 'ul', 'sirevya-catalog-health-list');
      const visibleIssues = report.issues.filter(issue => selectedIssue === 'all' || issue.code === selectedIssue);
      const groups = new Map();
      for (const issue of visibleIssues) {
        const key = issue.productId || (issue.productCode ? issue.productCode + ':' + issue.index : issue.productName + ':' + issue.index);
        if (!groups.has(key)) groups.set(key, { product: issue.product, name: issue.productName, code: issue.productCode, labels: [], details: [] });
        groups.get(key).labels.push(issue.label);
        if (issue.detail) groups.get(key).details.push(issue.detail);
      }
      const groupedItems = [...groups.values()];
      for (const item of groupedItems.slice(0, visibleLimit)) {
        const row = make(document, 'li', 'sirevya-catalog-health-row');
        const copy = make(document, 'div', 'sirevya-catalog-health-row-copy');
        copy.append(make(document, 'strong', '', item.name));
        if (item.code) copy.appendChild(make(document, 'small', '', 'Ref. ' + item.code));
        copy.appendChild(make(document, 'span', '', [...new Set(item.labels)].join(' · ')));
        if (item.details.length) {
          const detail = make(document, 'small', 'sirevya-catalog-health-row-detail',
            [...new Set(item.details)].join(' · '));
          copy.appendChild(detail);
        }
        row.appendChild(copy);
        if (typeof options.onOpenProduct === 'function') {
          const action = make(document, 'button', 'sirevya-catalog-health-open', 'Revisar producto');
          action.type = 'button';
          action.addEventListener('click', () => {
            try {
              options.onOpenProduct(item.product);
            } catch (error) {
              if (global.console && typeof global.console.error === 'function') {
                global.console.error('Sirevya catalog-health product navigation failed', error);
              }
            }
          });
          row.appendChild(action);
        }
        list.appendChild(row);
      }
      if (!groups.size) {
        const empty = make(document, 'li', 'sirevya-catalog-health-empty',
          report.total ? 'No hay incidencias para este filtro.' : 'Todavía no se han cargado productos.');
        list.appendChild(empty);
      }
      panel.appendChild(list);
      if (groupedItems.length > visibleLimit) {
        const remaining = groupedItems.length - visibleLimit;
        const more = make(document, 'button', 'sirevya-catalog-health-more',
          'Mostrar más productos (' + Math.min(100, remaining) + ' de ' + remaining + ')');
        more.type = 'button';
        more.setAttribute('aria-label', 'Mostrar más productos con incidencias del catálogo');
        more.addEventListener('click', () => {
          visibleLimit += 100;
          render(false);
        });
        panel.appendChild(more);
      }
      const footer = make(document, 'p', 'sirevya-catalog-health-footer',
        'En stock: ' + report.inStock + ' · Agotados: ' + report.outOfStock
        + ' · Registros con stock no verificable: ' + report.unknownStock + '.');
      panel.appendChild(footer);
      root.appendChild(panel);
    }

    render(true);
    return {
      refresh(nextProducts) {
        products = Array.isArray(nextProducts) ? nextProducts : [];
        render(true);
        return report;
      },
      getReport() {
        return report;
      },
      destroy() {
        root.replaceChildren();
        report = null;
      }
    };
  }

  global.SirevyaCatalogHealth = Object.freeze({ analyze, mount, buildIssuesCsv, issueMeta: ISSUE_META });
})(typeof window !== 'undefined' ? window : globalThis);
