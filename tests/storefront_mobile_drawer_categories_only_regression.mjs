import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const pages = [
  ['Production source', '../index.html'],
  ['Sandbox source', '../sandbox/index.html'],
];

for (const [label, relativePath] of pages) {
  const html = fs.readFileSync(new URL(relativePath, import.meta.url), 'utf8');
  const drawerStart = html.indexOf('<div id="mobileMenu"');
  const mainStart = html.indexOf('<main id="inicio"', drawerStart);
  assert.ok(drawerStart >= 0 && mainStart > drawerStart, label + ': mobile drawer exists');

  const drawer = html.slice(drawerStart, mainStart);
  const anchors = [...drawer.matchAll(/<a\b([^>]*)>/g)];
  assert.equal(anchors.length, 1, label + ': the only drawer link is the Sirevya brand/home link');
  assert.match(anchors[0][1], /class="mobileMenuDrawerBrand"/,
    label + ': the brand link remains as the drawer header');

  const buttons = [...drawer.matchAll(/<button\b([^>]*)>/g)];
  assert.equal(buttons.length, 1, label + ': only the drawer close button remains outside dynamic categories');
  assert.match(buttons[0][1], /aria-label="Cerrar menú"/,
    label + ': the close button keeps its accessible name');

  assert.match(drawer, /role="navigation" aria-label="Navegación por categorías"/,
    label + ': the drawer is announced as category navigation');
  assert.match(drawer, /class="mobileMenuLabel">Categorías<\/div>/,
    label + ': the menu title is Categories');
  assert.match(drawer, /id="mobileMenuCategories"/,
    label + ': dynamic category entries remain available');

  assert.doesNotMatch(drawer, /mobileMenuCart|Mi carrito|mobileMenuTools|mobileMenuFilterSection|id="filterPanel"|id="catalogFilterToggle"/,
    label + ': cart and filter controls are not duplicated inside the drawer');
  assert.doesNotMatch(drawer, />\s*(?:Inicio|Catálogo|Contáctanos)\s*</,
    label + ': general links are not mixed into the category-only menu');

  assert.match(html.slice(0, drawerStart), /class="[^"]*mobileMenuBtn[^"]*"/,
    label + ': the hamburger entry point remains available');
  assert.match(html.slice(0, drawerStart), /class="[^"]*cartTop[^"]*"/,
    label + ': the header cart remains available outside the drawer');

  const searchStart = html.indexOf('<div class="catalogSearchRow" id="catalogSearchRow">', mainStart);
  const filterStart = html.indexOf('<button id="catalogFilterToggle"', mainStart);
  const filterPanelStart = html.indexOf('<div id="filterPanel" class="filterPanel" hidden>', mainStart);
  assert.ok(searchStart > mainStart && filterStart > searchStart && filterPanelStart > filterStart,
    label + ': search and filters remain in the catalog flow, outside the drawer');
}


/* Sandbox category entries must be clean, expose the selected state, and return focus after selection. */
const sandbox = fs.readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const rendererStart = sandbox.indexOf('box.innerHTML=cats.map');
const rendererEnd = sandbox.indexOf('box.onclick=event=>', rendererStart);
assert.ok(rendererStart >= 0 && rendererEnd > rendererStart, 'Sandbox category renderer exists');
const categoryRenderer = sandbox.slice(rendererStart, rendererEnd);
assert.match(categoryRenderer, /data-mobile-category=/);
assert.match(categoryRenderer, /aria-pressed=/, 'selected category is announced to assistive technology');
assert.match(sandbox, /id="mobileMenuCategories" class="mobileMenuCategories" role="group" aria-label="Categorías disponibles"/, 'category toggles are exposed as a named accessible group');
assert.doesNotMatch(categoryRenderer, /[✦★☆⭐]/, 'category names have no decorative stars or icons');

const selectionStart = sandbox.indexOf('function selectCategoryFromMenu(');
assert.ok(selectionStart >= 0, 'Sandbox category selection handler exists');
const selectionOpen = sandbox.indexOf('{', selectionStart);
let selectionDepth = 0;
let selectionEnd = -1;
for (let i = selectionOpen; i < sandbox.length; i += 1) {
  if (sandbox[i] === '{') selectionDepth += 1;
  else if (sandbox[i] === '}') {
    selectionDepth -= 1;
    if (selectionDepth === 0) { selectionEnd = i + 1; break; }
  }
}
assert.ok(selectionEnd > selectionOpen, 'Sandbox category selection handler is complete');
const calls = [];
const context = vm.createContext({
  closeMobileMenu: (...args) => calls.push(['close', ...args]),
  $: () => ({ classList: { contains: () => false } }),
  selectCategory: value => calls.push(['select', value])
});
vm.runInContext(sandbox.slice(selectionStart, selectionEnd), context);
context.selectCategoryFromMenu('Bodys');
assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['close', null, true], ['select', 'Bodys']],
  'selecting a category closes the drawer, restores focus to its opener, and applies the selected category');

console.log('PASS storefront_mobile_drawer_categories_only_regression: drawer contains only brand/close/category navigation; header cart and catalog filters remain in their own locations.');
