import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const healthSource = fs.readFileSync(new URL('../admin/catalog-health-panel.js', import.meta.url), 'utf8');
const adapterSource = fs.readFileSync(new URL('../admin/catalog-health-panel-integration.js', import.meta.url), 'utf8');
const privateBuilderSource = fs.readFileSync(new URL('../scripts/build_private_sandbox_admin.mjs', import.meta.url), 'utf8');
for (const asset of [
  'admin/catalog-health-panel-integration.js',
  'admin/catalog-health-panel.js',
  'admin/catalog-health-panel.css'
]) {
  assert.ok(privateBuilderSource.includes("'" + asset + "'"),
    'the private Sandbox builder copies ' + asset + ' into the generated admin bundle');
}
assert.ok(privateBuilderSource.includes('<script src="./admin/catalog-health-panel-integration.js"></script>'),
  'the generated private admin loads the catalog health integration adapter');
assert.match(adapterSource, /typeof global\.getImageUrl === 'function' \? global\.getImageUrl\(text\) : text/,
  'the integration must map cached R2 object paths through the admin’s existing Sandbox image URL helper');
assert.match(adapterSource, /product\?\.image_paths, product\?\.product_images/,
  'image health must include image references already present in the cached product rows');
assert.doesNotMatch(adapterSource, /\bsb\.(?:from|rpc)\s*\(/,
  'the health integration must not issue duplicate catalog queries');

class FakeClassList {
  values = new Set();
  add(value) { this.values.add(value); }
  remove(value) { this.values.delete(value); }
}
class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName;
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.attributes = new Map();
    this.dataset = Object.create(null);
    this.listeners = new Map();
    this.classList = new FakeClassList();
    this.parentNode = null;
    this.id = '';
    this.value = '';
    this.hidden = false;
    this._text = '';
  }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this._text = String(value ?? ''); }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...children) { children.forEach(child => this.appendChild(child)); }
  insertBefore(child, before) {
    const index = this.children.indexOf(before);
    child.parentNode = this;
    if (index < 0) this.children.push(child);
    else this.children.splice(index, 0, child);
    return child;
  }
  replaceChildren(...children) {
    this.children.forEach(child => { child.parentNode = null; });
    this.children = [];
    children.forEach(child => this.appendChild(child));
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  addEventListener(name, callback) {
    if (!this.listeners.has(name)) this.listeners.set(name, []);
    this.listeners.get(name).push(callback);
  }
  dispatch(name, event = {}) {
    for (const callback of this.listeners.get(name) || []) callback({ target: this, preventDefault() {}, ...event });
  }
  click() {
    this.clicked = true;
    this.dispatch('click');
  }
  remove() {
    const index = this.parentNode?.children?.indexOf(this) ?? -1;
    if (index >= 0) this.parentNode.children.splice(index, 1);
    this.parentNode = null;
  }
  querySelector(selector) {
    if (selector === '.searchbar') return this.children.find(child => child.className === 'searchbar') || null;
    return null;
  }
}

function makeContext(environment, authorized) {
  const inventory = new FakeElement('section', null);
  inventory.id = 'inventario';
  const searchbar = new FakeElement('div', null);
  searchbar.className = 'searchbar';
  const cards = new FakeElement('div', null);
  cards.id = 'inventoryCards';
  inventory.append(searchbar, cards);

  const head = new FakeElement('head', null);
  const body = new FakeElement('body', null);
  const createdElements = [];
  const document = {
    head,
    body,
    createdElements,
    createElement(tagName) {
      const element = new FakeElement(tagName, document);
      createdElements.push(element);
      return element;
    },
    querySelector(selector) {
      if (selector === 'meta[name="sirevya-environment"]') return { content: environment };
      if (selector === 'link[data-sirevya-catalog-health-style]') {
        return head.children.find(child => child.dataset?.sirevyaCatalogHealthStyle) || null;
      }
      return null;
    },
    getElementById(id) {
      if (id === 'inventario') return inventory;
      if (id === 'inventoryCards') return cards;
      if (id === 'sirevyaCatalogHealthPanel') return inventory.children.find(child => child.id === id) || null;
      return null;
    }
  };
  inventory.ownerDocument = document;
  inventory.children.forEach(child => { child.ownerDocument = document; });
  head.ownerDocument = document;
  const products = [
    { id: '1', name: 'Corset rubí', code: 'COR-01', sale_price: 50000, category: 'Corsets', image_url: '/media/corset.webp', quantity: 4 },
    { id: '2', name: '', code: '', sale_price: 0, category: '', image_url: '', quantity: 0 },
    {
      id: '3', name: 'Corset con variantes por revisar', code: 'COR-03',
      sale_price: 58000, category: 'Corsets', image_url: '/media/variant.webp', quantity: 2,
      variants: [
        { color: 'Azul petróleo', size: 'M', stock: 1, color_hex: '#2468AC' },
        { color: 'AZUL PETROLEO', size: ' M ', stock: 1, color_hex: 'rgb(1,2,3)' }
      ]
    }
  ];
  const opened = [];
  const blobs = [];
  const revokedObjectUrls = [];
  let objectUrlSequence = 0;
  let renderCount = 0;
  const window = {
    document,
    console,
    Blob: class FakeBlob {
      constructor(parts, options = {}) {
        this.parts = parts;
        this.type = options.type || '';
        blobs.push(this);
      }
    },
    URL: {
      createObjectURL(blob) {
        assert.ok(blobs.includes(blob), 'only a Blob created by this context is downloaded');
        return 'blob:sirevya-catalog-health-' + (++objectUrlSequence);
      },
      revokeObjectURL(url) { revokedObjectUrls.push(url); }
    },
    setTimeout(callback) { callback(); return 1; },
    getImageUrl(value) { return String(value).startsWith('https://') ? value : `https://sirevya-images-sandbox.variedadesjm99.workers.dev/${String(value).replace(/^\/+/, '')}`; },
    openProduct(id) { opened.push(String(id)); },
    availableQuantity(product) { return Number(product.quantity); },
    renderProductos() { renderCount += 1; return Promise.resolve(true); }
  };
  const context = {
    window, document, console, productos: products,
    adminSessionAuthorized: authorized,
    adminSessionUserId: authorized ? 'sandbox-admin' : '',
    adminAuthEpoch: authorized ? 7 : 0,
    adminAuthOperationStillCurrent(userId, epoch) {
      return userId === 'sandbox-admin' && epoch === 7;
    }
  };
  vm.runInNewContext(healthSource, context);
  return { context, window, document, inventory, products, opened, blobs, revokedObjectUrls, get renderCount() { return renderCount; } };
}

const production = makeContext('production', true);
const productionOriginal = production.window.renderProductos;
vm.runInNewContext(adapterSource, production.context);
assert.equal(production.window.renderProductos, productionOriginal,
  'the adapter must not wrap or alter the Production admin page');
assert.equal(production.document.head.children.length, 0,
  'the Production admin page must not load catalog-health assets');
assert.equal(production.document.getElementById('sirevyaCatalogHealthPanel'), null);

const sandbox = makeContext('sandbox', false);
const sandboxOriginal = sandbox.window.renderProductos;
vm.runInNewContext(adapterSource, sandbox.context);
assert.notEqual(sandbox.window.renderProductos, sandboxOriginal,
  'the Sandbox adapter wraps the existing inventory render hook without replacing it');
await sandbox.window.renderProductos();
assert.equal(sandbox.document.getElementById('sirevyaCatalogHealthPanel'), null,
  'the health panel does not mount before a valid admin session');

sandbox.context.adminSessionAuthorized = true;
sandbox.context.adminSessionUserId = 'sandbox-admin';
sandbox.context.adminAuthEpoch = 7;
await sandbox.window.renderProductos();
const panel = sandbox.document.getElementById('sirevyaCatalogHealthPanel');
assert.ok(panel, 'the health panel mounts inside the existing inventory view after authentication');
assert.match(panel.textContent, /Salud del catálogo/);
assert.match(panel.textContent, /Nombre pendiente/);
assert.match(panel.textContent, /Referencia pendiente/);
assert.match(panel.textContent, /AZUL PETROLEO \/ M · HEX: rgb\(1,2,3\)/,
  'the rendered admin panel shows the exact color, size and malformed HEX value');
assert.match(panel.textContent, /AZUL PETROLEO \/ M \(filas 1 y 2\)/,
  'the rendered admin panel shows the duplicated variant combination and source rows');
assert.equal(sandbox.document.head.children.filter(el => el.tagName === 'link').length, 1,
  'the adapter loads the read-only health stylesheet only in Sandbox');
assert.equal(sandbox.document.head.children.filter(el => el.tagName === 'script').length, 0,
  'an already available module is reused instead of being loaded a second time');

const healthSection = panel.children[0];
const titleId = healthSection.attributes.get('aria-labelledby');
function findById(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children || []) {
    const found = findById(child, id);
    if (found) return found;
  }
  return null;
}
assert.ok(titleId, 'the health panel section references an accessible title');
assert.ok(findById(healthSection, titleId),
  'aria-labelledby must resolve to the actual heading ID instead of a missing hard-coded target');

const exportButton = findByClass(panel, 'sirevya-catalog-health-export');
assert.ok(exportButton, 'the authenticated Sandbox health panel exposes CSV export');
assert.equal(exportButton.disabled, false, 'CSV export is enabled when the catalog has findings');
exportButton.click();
assert.equal(sandbox.blobs.length, 1, 'clicking Exportar CSV creates exactly one Blob');
assert.equal(sandbox.blobs[0].type, 'text/csv;charset=utf-8');
const downloadedCsv = sandbox.blobs[0].parts.join('');
assert.equal(downloadedCsv.charCodeAt(0), 0xfeff, 'downloaded file begins with UTF-8 BOM');
assert.ok(downloadedCsv.includes('Nombre pendiente'), 'download contains the real issue labels from the analyzed catalog');
assert.ok(downloadedCsv.includes('AZUL PETROLEO / M · HEX: rgb(1,2,3)'),
  'the downloaded CSV includes exact malformed variant detail');
assert.ok(downloadedCsv.includes('AZUL PETROLEO / M (filas 1 y 2)'),
  'the downloaded CSV includes exact duplicate variant row detail');
const downloadAnchor = sandbox.document.createdElements.find(element => element.tagName === 'a');
assert.ok(downloadAnchor?.clicked, 'the export creates and clicks a temporary download link');
assert.match(downloadAnchor.download, /^sirevya-auditoria-catalogo-\d{4}-\d{2}-\d{2}\.csv$/);
assert.equal(downloadAnchor.parentNode, null, 'the temporary download anchor is removed after clicking');
assert.deepEqual(sandbox.revokedObjectUrls, ['blob:sirevya-catalog-health-1'],
  'the temporary object URL is revoked after the download is triggered');
const exportStatus = findByClass(panel, 'sirevya-catalog-health-export-status');
assert.equal(exportStatus.textContent, 'CSV generado. Revisa las descargas de tu navegador.');
assert.equal(exportStatus.attributes.get('aria-live'), 'polite');
const nativeBlob = sandbox.window.Blob;
const blobsBeforeUnsupported = sandbox.blobs.length;
const urlsBeforeUnsupported = sandbox.revokedObjectUrls.length;
sandbox.window.Blob = null;
exportButton.click();
assert.equal(exportStatus.textContent, 'Este navegador no permite generar la descarga CSV.',
  'the panel explains when Blob downloads are unavailable');
assert.equal(exportStatus.className, 'sirevya-catalog-health-export-status is-error');
assert.equal(sandbox.blobs.length, blobsBeforeUnsupported,
  'an unsupported browser does not create a fallback fake file');
assert.equal(sandbox.revokedObjectUrls.length, urlsBeforeUnsupported,
  'an unsupported browser does not create or leak a temporary object URL');
sandbox.window.Blob = nativeBlob;

const secondRoot = new FakeElement('div', sandbox.document);
const secondController = sandbox.window.SirevyaCatalogHealth.mount(secondRoot, { products: sandbox.products });
const secondSection = secondRoot.children[0];
const secondTitleId = secondSection.attributes.get('aria-labelledby');
assert.ok(secondTitleId && findById(secondSection, secondTitleId),
  'a second health panel also has a valid accessible title');
assert.notEqual(secondTitleId, titleId,
  'multiple mounted health panels must not create duplicate title IDs');
secondController.destroy();

const callbackRoot = new FakeElement('div', sandbox.document);
const callbackController = sandbox.window.SirevyaCatalogHealth.mount(callbackRoot, {
  products: [{ id: 'callback-error', name: '', code: '', sale_price: 12000,
    category: 'TEST', image_url: '/media/test.webp', quantity: 1 }],
  onOpenProduct() { throw new Error('simulated editor navigation failure'); }
});
const callbackButton = findByClass(callbackRoot, 'sirevya-catalog-health-open');
assert.ok(callbackButton, 'the issue row exposes the host product-editor action');
assert.doesNotThrow(() => callbackButton.dispatch('click'),
  'a failing host product-editor callback must not break the catalog health panel');
callbackController.destroy();

const largeProducts = Array.from({ length: 105 }, (_, index) => ({
  id: 'bulk-' + index,
  name: '',
  code: 'BULK-' + String(index).padStart(3, '0'),
  sale_price: 10000,
  category: 'TEST',
  image_url: '/media/bulk.webp',
  quantity: 1
}));
const largeRoot = new FakeElement('div', sandbox.document);
let analyzedPriceCount = 0;
const largeController = sandbox.window.SirevyaCatalogHealth.mount(largeRoot, {
  products: largeProducts,
  getPrice(product) {
    analyzedPriceCount += 1;
    return product.sale_price;
  }
});
function findByClass(node, className) {
  if (String(node?.className || '').split(/\s+/).includes(className)) return node;
  for (const child of node?.children || []) {
    const found = findByClass(child, className);
    if (found) return found;
  }
  return null;
}
assert.equal(analyzedPriceCount, 105,
  'initial mount analyzes each product once');
let issueList = findByClass(largeRoot, 'sirevya-catalog-health-list');
assert.equal(issueList.children.length, 100,
  'the first render must bound a large issue list to 100 product rows');
let showMore = findByClass(largeRoot, 'sirevya-catalog-health-more');
assert.ok(showMore, 'the panel must expose a show-more control when more than 100 products need review');
assert.match(showMore.textContent, /Mostrar más productos/);
showMore.dispatch('click');
assert.equal(analyzedPriceCount, 105,
  'show-more UI rendering must reuse the current health report rather than analyze the same products again');
const issueSelect = findByClass(largeRoot, 'sirevya-catalog-health-select');
issueSelect.value = 'missing_name';
issueSelect.dispatch('change');
assert.equal(analyzedPriceCount, 105,
  'changing the issue filter must reuse the current health report');

issueList = findByClass(largeRoot, 'sirevya-catalog-health-list');
assert.equal(issueList.children.length, 100,
  'changing the issue filter resets visible rows but keeps the same computed report');
showMore = findByClass(largeRoot, 'sirevya-catalog-health-more');
assert.ok(showMore, 'the additional issue rows remain accessible after changing the filter');
showMore.dispatch('click');
issueList = findByClass(largeRoot, 'sirevya-catalog-health-list');
assert.equal(analyzedPriceCount, 105,
  'loading additional rows after a filter change must not repeat the catalog analysis');
assert.equal(issueList.children.length, 105,
  'the show-more action must reveal the remaining products without dropping existing rows');
assert.equal(findByClass(largeRoot, 'sirevya-catalog-health-more'), null,
  'the show-more control disappears when every issue row is visible');
largeController.refresh(largeProducts.slice(1));
assert.equal(analyzedPriceCount, 209,
  'refreshing with new catalog data invalidates the report and analyzes the updated rows');
assert.equal(largeController.getReport().total, 104);
largeController.destroy();

assert.equal(sandbox.window.__sirevyaCatalogHealthAdapter !== undefined, true);

sandbox.window.__sirevyaCatalogHealthAdapter.destroy();
assert.equal(sandbox.window.__sirevyaCatalogHealthAdapter, undefined,
  'the adapter exposes a clean teardown');
console.log('PASS admin_catalog_health_integration_regression: Sandbox-only guard, authenticated mount, reuse of existing inventory/products/openProduct, read-only metrics and teardown.');
