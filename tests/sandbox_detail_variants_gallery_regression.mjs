import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');

function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `Existe function ${name}() en Sandbox.`);
  const open = source.indexOf('{', start);
  assert.notEqual(open, -1, `${name} tiene cuerpo.`);
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  let regexLiteral = false;
  let regexCharacterClass = false;
  for (let i = open; i < source.length; i += 1) {
    const char = source[i], next = source[i + 1];
    if (lineComment) {
      if (char === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') { blockComment = false; i += 1; }
      continue;
    }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = '';
      continue;
    }
    if (regexLiteral) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === '[') regexCharacterClass = true;
      else if (char === ']') regexCharacterClass = false;
      else if (char === '/' && !regexCharacterClass) regexLiteral = false;
      continue;
    }
    if (char === '/' && next === '/') { lineComment = true; i += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; i += 1; continue; }
    if (char === '/') {
      const previous = source.slice(start, i).trimEnd().slice(-1);
      if (!previous || /[=(,:!&|?{[]/.test(previous)) { regexLiteral = true; continue; }
    }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    else if (char === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  assert.fail(`No se pudo extraer function ${name}().`);
}

function decodeHtml(value) {
  return String(value).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

class FakeClassList {
  constructor(initial = '') { this.values = new Set(String(initial).split(/\s+/).filter(Boolean)); }
  add(value) { this.values.add(value); }
  remove(value) { this.values.delete(value); }
  contains(value) { return this.values.has(value); }
  toggle(value, force) {
    if (force === true || (force === undefined && !this.values.has(value))) this.values.add(value);
    else this.values.delete(value);
    return this.values.has(value);
  }
}

class FakeElement {
  constructor({ className = '', dataset = {}, attributes = {} } = {}) {
    this.dataset = { ...dataset };
    this.classList = new FakeClassList(className);
    this.attributes = { ...attributes };
    this.disabled = false;
    this.textContent = '';
    this.hidden = false;
    this.handlers = new Map();
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  addEventListener(name, handler) { this.handlers.set(name, handler); }
  click(event = {}) { this.handlers.get('click')?.({ preventDefault() {}, stopPropagation() {}, ...event }); }
}

class FakeDetailCard extends FakeElement {
  constructor() {
    super();
    this.colorButtons = [];
    this.sizeButtons = [];
    this.selectionStatus = null;
    this._innerHTML = '';
  }
  set innerHTML(markup) {
    this._innerHTML = markup;
    this.colorButtons = [];
    this.sizeButtons = [];
    for (const match of markup.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
      const [, attrs, rawText] = match;
      const className = attrs.match(/\bclass="([^"]*)"/)?.[1] || '';
      const type = attrs.match(/data-variant-type="([^"]*)"/)?.[1] || '';
      const value = decodeHtml(attrs.match(/data-value="([^"]*)"/)?.[1] || '');
      const pressed = attrs.match(/aria-pressed="([^"]*)"/)?.[1] || 'false';
      const button = new FakeElement({ className, dataset: { variantType: type, value }, attributes: { 'aria-pressed': pressed } });
      button.disabled = /\sdisabled(?:\s|$)/.test(attrs);
      button.textContent = decodeHtml(rawText.replace(/<[^>]*>/g, ''));
      button.closest = selector => selector === '.detailCard' ? this : null;
      if (type === 'color') this.colorButtons.push(button);
      if (type === 'size') this.sizeButtons.push(button);
    }
    const status = markup.match(/<div class="variantSelectionStatus"[^>]*>([\s\S]*?)<\/div>/);
    if (status) {
      this.selectionStatus = new FakeElement();
      this.selectionStatus.textContent = decodeHtml(status[1].replace(/<[^>]*>/g, ''));
    }
  }
  get innerHTML() { return this._innerHTML; }
  querySelectorAll(selector) {
    if (selector === '.colorDot') return this.colorButtons;
    if (selector === '.sizeOption') return this.sizeButtons;
    return [];
  }
  querySelector(selector) {
    if (selector === '.colorDot.active') return this.colorButtons.find(button => button.classList.contains('active')) || null;
    if (selector === '.sizeOption.active') return this.sizeButtons.find(button => button.classList.contains('active')) || null;
    if (selector === '.variantSelectionStatus') return this.selectionStatus;
    return null;
  }
}

class FakeGallery extends FakeElement {
  constructor() { super(); this.thumbs = []; this._innerHTML = ''; }
  set innerHTML(markup) {
    this._innerHTML = markup;
    this.thumbs = [];
    for (const match of markup.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
      const [, attrs, body] = match;
      const url = decodeHtml(attrs.match(/data-detail-image-url="([^"]*)"/)?.[1] || '');
      if (!url) continue;
      const button = new FakeElement({
        className: attrs.match(/\bclass="([^"]*)"/)?.[1] || '',
        dataset: { detailImageUrl: url },
        attributes: { 'aria-pressed': attrs.match(/aria-pressed="([^"]*)"/)?.[1] || 'false' },
      });
      button.image = { src: url };
      button.querySelector = selector => selector === 'img' ? button.image : null;
      this.thumbs.push(button);
    }
  }
  get innerHTML() { return this._innerHTML; }
  querySelectorAll(selector) { return selector === 'button[data-detail-image-url]' ? this.thumbs : []; }
}

const detailCard = new FakeDetailCard();
const gallery = new FakeGallery();
const detailImage = { src: '', alt: '' };
const stockNotice = { hidden: true, textContent: '' };
const detailModal = { querySelector: selector => selector === '.detailCard' ? detailCard : null };
const toastMessages = [];
const elements = { detailImage, detailGalleryThumbs: gallery, detailStockNotice: stockNotice };
const document = {
  baseURI: 'https://store.example/sandbox/',
  querySelector: selector => selector === '#productDetailModal .detailCard' ? detailCard : null,
  querySelectorAll: selector => selector.startsWith('#detailGalleryThumbs ') ? gallery.thumbs : [],
};
const context = vm.createContext({
  URL,
  IMAGE_WORKER_URL: 'https://images.example.test',
  document,
  window: { matchMedia: () => ({ matches: true }) },
  $: id => elements[id] || null,
  esc: value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])),
  showToast: message => toastMessages.push(message),
});

const functionNames = [
  'normalizeText', 'normalizeVariantKeyText', 'parseVariantList', 'normalizeVariants', 'variantList',
  'productStockTotal', 'colorToCss', 'variantStock', 'colorStock', 'publicImage', 'productImages',
  'variantImageUrl', 'detailGalleryImages', 'normalizeImageUrl', 'renderDetailGallery',
  'animateGalleryImage', 'selectDetailImage', 'renderDetailVariants', 'updateDetailVariantAvailability',
  'updateDetailStockNotice', 'detailSelectColor', 'detailSelectSize', 'getCardVariants', 'validateVariants',
];
vm.runInContext(`let detailProduct;\n${functionNames.map(extractFunction).join('\n\n')}`, context);

const product = {
  id: 'sandbox-synthetic-crossed',
  name: 'Producto sintético',
  colors: ['Rojo', 'Azul'],
  sizes: ['S', 'M', 'L'],
  image_url: 'catalog/front.jpg',
  image_paths: ['catalog/back.jpg'],
  variants: [
    { color: 'Rojo', size: 'S', stock: 3, image_path: 'variants/red-s.jpg' },
    { color: 'Rojo', size: 'M', stock: 0, image_path: 'variants/red-m.jpg' },
    { color: 'Rojo', size: 'L', stock: 2, image_path: 'variants/red-l.jpg' },
    { color: 'Azul', size: 'S', stock: 0, image_path: 'variants/blue-s.jpg' },
    { color: 'Azul', size: 'M', stock: 4, image_path: 'variants/blue-m.jpg' },
    { color: 'Azul', size: 'L', stock: 0, image_path: 'variants/blue-l.jpg' },
  ],
};
context.syntheticProduct = product;
vm.runInContext('detailProduct = syntheticProduct;', context);

const sizeStock = (color, size) => context.variantStock(product, color, size);
assert.deepEqual(
  [['S', 'M', 'L'].map(size => sizeStock('Rojo', size)), ['S', 'M', 'L'].map(size => sizeStock('Azul', size))],
  [[3, 0, 2], [0, 4, 0]],
  'Cada combinación color/talla usa su propio stock, incluidos los cruces agotados.',
);

detailCard.innerHTML = context.renderDetailVariants(product, 'Rojo', 'S');
context.updateDetailVariantAvailability();
assert.equal(detailCard.colorButtons.find(button => button.dataset.value === 'Rojo').disabled, false);
assert.equal(detailCard.colorButtons.find(button => button.dataset.value === 'Azul').disabled, false);
assert.equal(detailCard.sizeButtons.find(button => button.dataset.value === 'S').disabled, false);
assert.equal(detailCard.sizeButtons.find(button => button.dataset.value === 'M').disabled, true, 'Rojo/M agotado queda deshabilitado.');
assert.equal(detailCard.sizeButtons.find(button => button.dataset.value === 'L').disabled, false);

detailImage.src = context.variantImageUrl(product, 'Rojo', 'S');
const detailEvent = { currentTarget: { closest: selector => selector === '#productDetailModal' ? detailModal : null } };
const validInitial = context.validateVariants(product, detailEvent);
assert.equal(validInitial?.color, 'Rojo');
assert.equal(validInitial?.size, 'S');

const redL = detailCard.sizeButtons.find(button => button.dataset.value === 'L');
context.detailSelectSize(redL, { preventDefault() {}, stopPropagation() {} });
assert.ok(detailImage.src.endsWith('/variants/red-l.jpg'), 'Cambiar talla actualiza la foto a la variante Rojo/L.');
assert.equal(detailCard.querySelector('.sizeOption.active')?.dataset.value, 'L');
assert.equal(stockNotice.hidden, false);
assert.match(stockNotice.textContent, /2 unidades/);
assert.equal(gallery.thumbs.length, 3, 'La galería incluye foto activa y fotos base adicionales.');
assert.ok(gallery.thumbs[0].dataset.detailImageUrl.endsWith('/variants/red-l.jpg'));
assert.equal(gallery.thumbs[0].classList.contains('active'), true, 'La miniatura activa sigue la talla seleccionada.');

gallery.thumbs[1].click();
assert.ok(detailImage.src.endsWith('/catalog/front.jpg'), 'Una miniatura cambia la foto principal.');
assert.equal(gallery.thumbs[1].classList.contains('active'), true);
assert.equal(gallery.thumbs[0].classList.contains('active'), false);

const blue = detailCard.colorButtons.find(button => button.dataset.value === 'Azul');
context.detailSelectColor(blue, { preventDefault() {}, stopPropagation() {} });
assert.equal(detailCard.querySelector('.sizeOption.active')?.dataset.value, 'M', 'Al cruzar a Azul, selecciona la primera talla disponible cuando L no existe.');
assert.ok(detailImage.src.endsWith('/variants/blue-m.jpg'), 'El cambio de color conserva la foto exacta de color y talla.');
assert.equal(detailCard.sizeButtons.find(button => button.dataset.value === 'S').disabled, true, 'Azul/S queda agotado.');
assert.equal(detailCard.sizeButtons.find(button => button.dataset.value === 'M').disabled, false);
assert.equal(detailCard.sizeButtons.find(button => button.dataset.value === 'L').disabled, true, 'Azul/L queda agotado.');
assert.match(stockNotice.textContent, /4 unidades/);
const validBlue = context.validateVariants(product, detailEvent);
assert.equal(validBlue?.color, 'Azul');
assert.equal(validBlue?.size, 'M');

// Even a manually forced active selection cannot bypass the existing cart guard for zero stock.
detailCard.colorButtons.forEach(button => button.classList.toggle('active', button.dataset.value === 'Azul'));
const blueS = detailCard.sizeButtons.find(button => button.dataset.value === 'S');
detailCard.sizeButtons.forEach(button => button.classList.remove('active'));
blueS.classList.add('active');
assert.equal(context.validateVariants(product, detailEvent), null);
assert.equal(toastMessages.at(-1), 'Esa combinación está agotada.');

// Normalized duplicate combinations remain unavailable rather than summing ambiguous rows.
const duplicate = {
  id: 'sandbox-synthetic-duplicate',
  name: 'Producto duplicado sintético',
  colors: ['Rojo'],
  sizes: ['S'],
  variants: [
    { color: 'Rojo', size: 'S', stock: 2, image_path: 'variants/duplicate-one.jpg' },
    { color: 'ROJO', size: 's', stock: 5, image_path: 'variants/duplicate-two.jpg' },
  ],
};
context.duplicateProduct = duplicate;
vm.runInContext('detailProduct = duplicateProduct;', context);
assert.equal(context.variantStock(duplicate, 'Rojo', 'S'), 0, 'Las filas duplicadas/alias de la misma combinación fallan cerradas.');
detailCard.innerHTML = context.renderDetailVariants(duplicate, 'Rojo', 'S');
context.updateDetailVariantAvailability();
assert.equal(detailCard.sizeButtons[0].disabled, true, 'Una combinación duplicada no vendible se presenta deshabilitada.');
assert.equal(detailCard.sizeButtons[0].classList.contains('active'), false);
detailCard.sizeButtons[0].classList.add('active');
assert.equal(context.validateVariants(duplicate, detailEvent), null, 'La validación del carrito también rechaza la combinación ambigua.');
assert.equal(toastMessages.at(-1), 'Esa combinación está agotada.');

console.log('sandbox_detail_variants_gallery_regression: PASS (matriz cruzada y stock cero, imagen por talla, galería/miniaturas, validación y duplicados fallan cerrados; sin red).');
