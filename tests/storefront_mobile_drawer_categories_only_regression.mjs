import assert from 'node:assert/strict';
import fs from 'node:fs';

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

console.log('PASS storefront_mobile_drawer_categories_only_regression: drawer contains only brand/close/category navigation; header cart and catalog filters remain in their own locations.');
