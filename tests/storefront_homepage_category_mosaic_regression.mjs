// Selectively integrated from PR #240, then adapted to the approved editorial design.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const css = read('sandbox/storefront-homepage.css');
const runtime = read('sandbox/storefront-homepage.js');
assert.match(css, /#homepageCategoryTiles\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/s);
assert.match(css, /#homepageCategoryTiles\s*>\s*\.homepage-category-tile:first-child\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/s);
assert.match(css, /#homepageCategoryTiles\s*>\s*\.homepage-category-tile:first-child\s*\{[^}]*aspect-ratio:/s);
assert.match(css, /#homepageCategoryTiles\s*>\s*\.homepage-category-tile:not\(:first-child\)\s*\{[^}]*aspect-ratio:/s);
assert.match(css, /\.homepage-category-tile img\s*\{[^}]*object-fit:\s*cover/s);
assert.match(css, /\.homepage-category-tile>span:not\(\.homepage-image-fallback\)\s*\{[^}]*background:\s*linear-gradient/s);
assert.match(read('sandbox/index.html'), /class="homepage-collections-title">Nuestras Colecciones<\/h2>/);
assert.doesNotMatch(read('sandbox/_preview/preview-review.css'), /Encuentra tu estilo/);

const start = runtime.indexOf('function renderFeaturedCategories()');
const end = runtime.indexOf('\n  function ', start + 10);
assert.ok(start >= 0 && end > start);
const renderer = runtime.slice(start, end);
assert.match(renderer, /homepageConfig\.categories\.filter/);
assert.doesNotMatch(renderer, /categories\.sort\(/, 'Administrator order must drive the lead tile.');
assert.match(renderer, /safeHttpsUrl\(category\.image_url\)/);
const selectedCategory = [];
const rendererGrid = {
  markup: '', buttons: [],
  set innerHTML(value) {
    this.markup = String(value);
    this.buttons = [...this.markup.matchAll(/data-home-category="([^"]+)"/g)].map(match => ({
      dataset: { homeCategory: match[1] },
      addEventListener(type, handler) { if (type === 'click') this.click = handler; }
    }));
  },
  get innerHTML() { return this.markup; },
  querySelectorAll(selector) { return selector === '[data-home-category]' ? this.buttons : []; }
};
const rendererRegion = { hidden: true };
const category = (id, name, order, extra = {}) => ({ category_id: id, category_name: name,
  display_name: name, show_name: true, active: true, is_featured: true,
  image_url: `https://images.example.test/${id}.webp`, sort_order: order, ...extra });
const context = {
  HIDDEN_CATEGORY_LABEL_SENTINEL: '\u200B',
  homepageConfig: { categories: [category('corsets', 'Corsets', 10), category('lingerie', 'Lencería', 20),
    category('bodys', 'Bodys', 30), category('empty', 'Sin productos', 40),
    category('image-title-only', 'Etiqueta impresa', 45, { display_name: '', show_name: false }),
    category('hidden', 'Oculta', 50, { active: false }),
    category('not-featured', 'No destacada', 60, { is_featured: false }),
    category('unnamed', '', 70)] },
  categorySignature: null,
  node(id) { return id === 'homepageFeaturedCategories' ? rendererRegion : id === 'homepageCategoryTiles' ? rendererGrid : null; },
  safeHttpsUrl(value) { try { const u = new URL(value); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; } },
  html(value) { return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); },
  bindHomepageImageFallbacks() {},
  selectCategory(value) { selectedCategory.push(value); }
};
vm.runInNewContext(renderer, context, { timeout: 1000 });
context.renderFeaturedCategories();
assert.equal(rendererRegion.hidden, false);
assert.deepEqual(rendererGrid.buttons.map(button => button.dataset.homeCategory), ['Corsets', 'Lencería', 'Bodys', 'Sin productos', 'Etiqueta impresa'],
  'Configured collections remain visible without stock, including image-title-only tiles; inactive/unfeatured/unnamed entries stay hidden.');
assert.doesNotMatch(rendererGrid.markup, new RegExp('<span>Etiqueta impresa</span>'), 'Image-embedded title must not be duplicated.');
assert.match(rendererGrid.markup, /src="https:\/\/images\.example\.test\/corsets\.webp"/);
assert.equal(new Set([...rendererGrid.markup.matchAll(/src="([^"]+)"/g)].map(match => match[1])).size, 5);
for (const button of rendererGrid.buttons) button.click();
assert.deepEqual(selectedCategory, ['Corsets', 'Lencería', 'Bodys', 'Sin productos', 'Etiqueta impresa']);
context.homepageConfig.categories = [category('bodys', 'Bodys', 0), category('corsets', 'Corsets', 1)];
context.renderFeaturedCategories();
assert.equal(rendererGrid.buttons[0].dataset.homeCategory, 'Bodys', 'Changing administrator order changes the full-width lead tile.');
context.homepageConfig.categories = [];
context.renderFeaturedCategories();
assert.equal(rendererRegion.hidden, true);
assert.equal(rendererGrid.innerHTML, '');

const admin = read('sandbox/_assets/_storefront-homepage-admin.js');
assert.match(admin, /La primera categoría visible y destacada ocupa todo el ancho/);
assert.match(admin, /Mostrar nombre sobre la imagen/);
assert.match(admin, /HIDDEN_CATEGORY_LABEL_SENTINEL/);
assert.match(admin, /label:'Panorámica 21:9'/);
assert.match(admin, /label:'Horizontal 16:9'/);
assert.match(admin, /La descarga no cambia ninguna configuración ni sube archivos/);
console.log('PASS category mosaic (#240 adapted): real renderer, administrator order/visibility/destinations, empty collections, independent photos, semantic heading and truthful aspect-ratio labels.');
