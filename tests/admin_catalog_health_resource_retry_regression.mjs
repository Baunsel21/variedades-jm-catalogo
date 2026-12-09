import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const adapterSource = fs.readFileSync(new URL('../admin/catalog-health-panel-integration.js', import.meta.url), 'utf8');
const healthSource = fs.readFileSync(new URL('../admin/catalog-health-panel.js', import.meta.url), 'utf8');

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName; this.ownerDocument = ownerDocument; this.children = [];
    this.attributes = new Map(); this.dataset = {}; this.listeners = new Map();
    this.parentNode = null; this.classList = { add() {}, remove() {} };
    this.hidden = false; this.value = ''; this.textContent = ''; this.id = ''; this.className = '';
  }
  appendChild(child) { child.parentNode = this; this.children.push(child); return child; }
  append(...children) { children.forEach(child => this.appendChild(child)); }
  prepend(child) { child.parentNode = this; this.children.unshift(child); }
  insertBefore(child, before) {
    const index = this.children.indexOf(before); child.parentNode = this;
    if (index < 0) this.children.push(child); else this.children.splice(index, 0, child);
    return child;
  }
  replaceChildren(...children) {
    this.children.forEach(child => { child.parentNode = null; });
    this.children = []; children.forEach(child => this.appendChild(child));
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  addEventListener(name, callback) {
    if (!this.listeners.has(name)) this.listeners.set(name, []);
    this.listeners.get(name).push(callback);
  }
  querySelector(selector) {
    if (selector === '.searchbar') return this.children.find(child => child.className === 'searchbar') || null;
    return null;
  }
  remove() {
    const index = this.parentNode?.children?.indexOf(this) ?? -1;
    if (index >= 0) this.parentNode.children.splice(index, 1);
    this.parentNode = null;
  }
}

const document = {
  head: null, body: null, inventory: null, inventoryCards: null,
  createElement(tagName) { return new FakeElement(tagName, document); },
  querySelector(selector) {
    if (selector === 'meta[name="sirevya-environment"]') return { content: 'sandbox' };
    if (selector === 'link[data-sirevya-catalog-health-style]') {
      return document.head.children.find(child => child.dataset?.sirevyaCatalogHealthStyle) || null;
    }
    return null;
  },
  getElementById(id) {
    if (id === 'inventario') return document.inventory;
    if (id === 'inventoryCards') return document.inventoryCards;
    if (id === 'sirevyaCatalogHealthPanel') return document.inventory.children.find(child => child.id === id) || null;
    return null;
  }
};
document.head = new FakeElement('head', document);
document.body = new FakeElement('body', document);
document.inventory = new FakeElement('section', document);
document.inventory.id = 'inventario';
const searchbar = new FakeElement('div', document); searchbar.className = 'searchbar';
document.inventoryCards = new FakeElement('div', document); document.inventoryCards.id = 'inventoryCards';
document.inventory.append(searchbar, document.inventoryCards);

const window = {
  document, console: { warn() {}, error() {} },
  getImageUrl(value) { return String(value); },
  availableQuantity(product) { return product.quantity; },
  openProduct() {}, renderProductos: async () => true
};
const context = {
  window, document, console: window.console,
  productos: [{ id: 'p1', name: 'Corset', code: 'COR-01', sale_price: 50000,
    category: 'Corsets', image_url: '/media/corset.webp', quantity: 3 }],
  adminSessionAuthorized: true, adminSessionUserId: 'sandbox-admin', adminAuthEpoch: 2,
  adminAuthOperationStillCurrent(userId, epoch) { return userId === 'sandbox-admin' && epoch === 2; }
};

vm.runInNewContext(adapterSource, context);
assert.equal(typeof window.__sirevyaCatalogHealthAdapter?.refresh, 'function');
const scripts = () => document.head.children.filter(element => element.tagName === 'script');
assert.equal(scripts().length, 1, 'the first authenticated mount requests the health module');
const failedScript = scripts()[0];
assert.equal(failedScript.src, './admin/catalog-health-panel.js');
failedScript.onerror();
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(scripts().length, 0, 'a failed script element is removed');

const retryPromise = window.__sirevyaCatalogHealthAdapter.refresh();
assert.equal(scripts().length, 1, 'a later authenticated refresh retries after transient failure');
const retryScript = scripts()[0];
vm.runInNewContext(healthSource, context);
retryScript.onload();
await retryPromise;
assert.ok(document.getElementById('sirevyaCatalogHealthPanel')?.children.length,
  'the panel mounts after the resource retry');
assert.equal(document.head.children.filter(element => element.dataset?.sirevyaCatalogHealthStyle).length, 1,
  'retrying does not duplicate the stylesheet');
await window.__sirevyaCatalogHealthAdapter.refresh();
assert.equal(scripts().length, 1, 'a later refresh reuses the loaded module');
window.__sirevyaCatalogHealthAdapter.destroy();
console.log('PASS admin_catalog_health_resource_retry_regression: transient script failure is recoverable.');
