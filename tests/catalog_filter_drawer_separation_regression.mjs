import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'sirevya-catalog-filter.css'), 'utf8');
const categoryRouter = fs.readFileSync(path.join(root, 'sirevya-category-view-router.js'), 'utf8');

const menuStart = html.indexOf('<div id="mobileMenu"');
const menuEnd = html.indexOf('\n<main id="inicio"', menuStart);
assert.ok(menuStart >= 0 && menuEnd > menuStart, 'mobile drawer markup must exist');
const menu = html.slice(menuStart, menuEnd);

assert.match(menu, /id="mobileMenuCategories"/);
assert.doesNotMatch(menu, /mobileMenuCart|Mi carrito|>Catálogo</);
assert.match(menu, /class="mobileMenuQuickLink mobileMenuHomeLink"[^>]*>Inicio<\/a>/,
  'The side drawer starts with a direct Inicio option.');
assert.ok(menu.indexOf('mobileMenuHomeLink') < menu.indexOf('<div class="mobileMenuLabel">Categorías</div>'),
  'Inicio appears before category navigation.');
assert.match(menu, /id="mobileMenuCategories"[\s\S]*mobileMenuQuickLink mobileMenuContactLink[^>]*>Contáctanos<\/a>/,
  'Contáctanos appears after the dynamic category list.');
assert.match(menu, /closeMobileMenu\(\);openContact\(event\)/,
  'Contáctanos closes the drawer and opens the existing contact modal.');
assert.match(html, /https:\/\/www\.facebook\.com\/share\/1FDRRXzGTb\//);
assert.match(html, /mailto:sirevya99@gmail\.com/);
assert.match(html, /https:\/\/wa\.me\/573243683383/);

assert.doesNotMatch(menu, /id="filterPanel"|mobileMenuFilterSection|Explora y filtra|Filtrar por color|Ordenar por/);
assert.match(html, /mobileMenuCategories/);
assert.match(html, /sirevya-catalog-filter\.css\?v=20261211-category-search-reopen1/, 'Production must request the current text-only filter stylesheet.');
assert.doesNotMatch(html, /data-mobile-category=.{0,100}✦/s);

const countStart = html.indexOf('<div class="catalogCountLine">');
const cartStart = html.indexOf('<section id="cartBar"', countStart);
assert.ok(countStart >= 0 && cartStart > countStart, 'catalog count line must exist before cart');
const countLine = html.slice(countStart, cartStart);
assert.match(countLine, /id="catalogFilterToggle"/);
assert.match(countLine, />Filtrar<\/span>/);
assert.doesNotMatch(countLine, /<svg\b/i, 'The official filter control must not render the oversized filter glyph.');
assert.match(categoryRouter, /function ensureCategoryRouteHeader\(\)/, 'A category must open with its own in-page heading and return control.');
assert.match(categoryRouter, /function renderCategoryRouteHeader\(route\)/, 'The selected collection title must follow the current route.');
assert.match(categoryRouter, /window\.updateCategoryUrl/, 'Category selection still synchronizes the selected category.');
assert.doesNotMatch(categoryRouter, /originalSelectCategory\(category\)/, 'The legacy scroll-to-grid handler must never run during category navigation.');
assert.match(categoryRouter, /if \(!clean\) return navigateCatalog\(\)/, 'Choosing all categories must open the full catalog, not jump back to the home page.');
assert.match(css, /catalogFilterToggle\.catalogFilterTrigger > svg\s*\{\s*display:\s*none\s*!important;/, 'Legacy filter SVGs are hidden as a cache-safe fallback.');
assert.match(css, /body\.sirevya-category-view #sirevyaCategoryRouteHeader/, 'Category route header is visible only on the category/catalog view.');
assert.match(countLine, /aria-controls="filterPanel"/);
assert.match(countLine, /id="filterPanel"[^>]*hidden/);
assert.match(countLine, /id="filterBackdrop"[^>]*hidden/);
assert.match(countLine, /role="dialog" aria-modal="true"/);
assert.match(countLine, /id="filterDrawerClose"/);
assert.match(countLine, /id="filterMinPrice"/);
assert.match(countLine, /id="filterMaxPrice"/);
assert.match(countLine, /id="filterColorToggle"/);
assert.match(countLine, /id="filterSizeToggle"/);
assert.doesNotMatch(countLine, /catalogAvailabilityFilter|Agotados/);
assert.match(countLine, /id="sort"/);

const toggleStart = html.indexOf('function toggleFilterPanel(force)');
const toggleEnd = html.indexOf('\nfunction applyFilterCategory', toggleStart);
assert.ok(toggleStart >= 0 && toggleEnd > toggleStart, 'filter toggle handler must exist');
const toggle = html.slice(toggleStart, toggleEnd);
assert.doesNotMatch(toggle, /closest\('#mobileMenu'\)/);
assert.match(toggle, /panel\.hidden=!open/);
assert.match(toggle, /aria-expanded/);
assert.ok(html.includes('function closeCatalogFilterPanelOnEscape(event)'), 'Escape handler exists');
assert.ok(html.includes("$('catalogFilterToggle')?.focus({preventScroll:true})"), 'Escape returns focus to the filter button');
assert.ok(html.includes('function closeCatalogFilterPanelOutside(event)'), 'outside-click handler exists');
assert.ok(html.includes('panel.contains(target)||trigger?.contains(target)'), 'inside clicks keep the panel open');
assert.ok(html.includes("document.addEventListener('keydown',closeCatalogFilterPanelOnEscape)"), 'Escape handler is registered');
assert.ok(html.includes("document.addEventListener('click',closeCatalogFilterPanelOutside)"), 'outside-click handler is registered');


assert.match(css, /\.catalogFilterTrigger/);
assert.match(css, /#filterPanel\.filterPanel\s*\{[\s\S]*?inset: 0 auto 0 0/);
assert.match(css, /#filterBackdrop\.filterBackdrop/);
assert.match(css, /filterDrawerFooter/);
assert.match(css, /sirevyaFilterDrawerIn/);
assert.match(css, /#filterPanel\[hidden\]\s*\{\s*display:none!important/);
assert.match(css, /#mobileMenu \.mobileMenuCategories button::after/);
assert.match(css, /prefers-reduced-motion/);

console.log('PASS Sirevya compact filters: clean category drawer, no star glyph, compact filter trigger, preserved variant filters, accessible open/close state and responsive Ruby/Blush styling.');
