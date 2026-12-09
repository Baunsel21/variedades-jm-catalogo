import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../admin/private-sandbox-integration.js', import.meta.url), 'utf8');
const start = source.indexOf('  async function scanCachedProductImages() {');
const end = source.indexOf('\n  function installImageChecks()', start);
assert.ok(start >= 0 && end > start, 'the private image-health scan function must be present');
const scanFunction = source.slice(start, end);

function makeHarness(products, probeResults) {
  const status = { textContent: '' };
  const items = [];
  const list = {
    replaceChildren() { items.length = 0; },
    append(item) { items.push(item); }
  };
  const root = {
    isConnected: true,
    querySelector(selector) {
      if (selector === '[data-image-check-status]') return status;
      if (selector === '[data-image-check-list]') return list;
      return null;
    }
  };
  const panel = {};
  const calls = new Map();
  const context = vm.createContext({
    document: {
      getElementById(id) { return id === 'sirevyaCatalogHealthPanel' ? panel : null; },
      createElement(tagName) {
        return {
          tagName,
          children: [],
          textContent: '',
          append(child) { this.children.push(child); },
          addEventListener() {}
        };
      }
    },
    global: { openProduct() {} },
    currentAuthorizedContext: () => ({ key: 'sandbox-admin:7' }),
    contextRef: { key: '' },
    cachedProducts: () => products,
    mainImageReference: product => String(product.image_url || ''),
    scanToken: 0,
    ensureImageCheckRoot: () => root,
    probeImage: async url => {
      calls.set(url, (calls.get(url) || 0) + 1);
      return probeResults.get(url);
    }
  });
  vm.runInContext(scanFunction, context);
  return { context, status, items, calls };
}

const brokenUrl = 'https://images.example.invalid/products/shared-broken.webp';
const healthyUrl = 'https://images.example.invalid/products/healthy.webp';
const unavailableUrl = 'https://images.example.invalid/products/uncheckable.webp';

const duplicatedBroken = makeHarness([
  { id: 'product-a', name: 'Producto A', image_url: brokenUrl },
  { id: 'product-b', name: 'Producto B', image_url: brokenUrl }
], new Map([[brokenUrl, { url: brokenUrl, loaded: false }]]));
await duplicatedBroken.context.scanCachedProductImages();
assert.equal(duplicatedBroken.status.textContent,
  '2 productos con fotografías que no cargan; 0 URLs de fotografía disponibles. Sin consultas adicionales al catálogo.',
  'two broken product rows sharing one URL must not produce a negative available-image count');
assert.equal(duplicatedBroken.calls.get(brokenUrl), 1,
  'the shared image URL must be checked only once');

const mixedResults = makeHarness([
  { id: 'product-a', name: 'Producto A', image_url: brokenUrl },
  { id: 'product-b', name: 'Producto B', image_url: brokenUrl },
  { id: 'product-c', name: 'Producto C', image_url: healthyUrl },
  { id: 'product-d', name: 'Producto D', image_url: unavailableUrl }
], new Map([
  [brokenUrl, { url: brokenUrl, loaded: false }],
  [healthyUrl, { url: healthyUrl, loaded: true }],
  [unavailableUrl, { url: unavailableUrl, loaded: null, reason: 'image-api-unavailable' }]
]));
await mixedResults.context.scanCachedProductImages();
assert.equal(mixedResults.status.textContent,
  '2 productos con fotografías que no cargan; 1 URL de fotografía disponible; 1 URL sin API de comprobación. Sin consultas adicionales al catálogo.',
  'the summary must count broken products, available unique URLs, and uncheckable URLs using matching units');
assert.deepEqual([...mixedResults.calls.values()].sort(), [1, 1, 1],
  'each distinct image URL must be probed once');

console.log('PASS private_sandbox_admin_image_health_status_regression: URLs compartidas no producen conteos negativos; productos rotos, URLs sanas y URLs no verificables se cuentan por unidad correcta.');
