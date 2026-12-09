import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'sirevya-catalog-filter.css'), 'utf8');

const menuStart = html.indexOf('<div id="mobileMenu"');
const menuEnd = html.indexOf('\n<main id="inicio"', menuStart);
assert.ok(menuStart >= 0 && menuEnd > menuStart, 'mobile drawer markup must exist');
const menu = html.slice(menuStart, menuEnd);

assert.match(menu, /id="mobileMenuCategories"/);
assert.doesNotMatch(menu, /mobileMenuCart|Mi carrito|>Inicio<|>Catálogo<|>Contáctanos</);

assert.doesNotMatch(menu, /id="filterPanel"|mobileMenuFilterSection|Explora y filtra|Filtrar por color|Ordenar por/);
assert.match(html, /mobileMenuCategories/);
assert.doesNotMatch(html, /data-mobile-category=.{0,100}✦/s);

const countStart = html.indexOf('<div class="catalogCountLine">');
const cartStart = html.indexOf('<section id="cartBar"', countStart);
assert.ok(countStart >= 0 && cartStart > countStart, 'catalog count line must exist before cart');
const countLine = html.slice(countStart, cartStart);
assert.match(countLine, /id="catalogFilterToggle"/);
assert.match(countLine, />Filtrar<\/span>/);
assert.match(countLine, /aria-controls="filterPanel"/);
assert.match(countLine, /id="filterPanel"[^>]*hidden/);
assert.match(countLine, /id="filterColorToggle"/);
assert.match(countLine, /id="filterSizeToggle"/);
assert.match(countLine, /id="catalogAvailabilityFilter"/);
assert.match(countLine, /id="sort"/);

const toggleStart = html.indexOf('function toggleFilterPanel(force)');
const toggleEnd = html.indexOf('\nfunction applyFilterCategory', toggleStart);
assert.ok(toggleStart >= 0 && toggleEnd > toggleStart, 'filter toggle handler must exist');
const toggle = html.slice(toggleStart, toggleEnd);
assert.doesNotMatch(toggle, /closest\('#mobileMenu'\)/);
assert.match(toggle, /panel\.hidden=!open/);
assert.match(toggle, /aria-expanded/);
assert.match(html,/function closeCatalogFilterPanelOnEscape\\(event\\)/);
assert.match(html,/toggleFilterPanel\\(false\\);\\s*\\$\\('catalogFilterToggle'\\)\\?\\.focus\\(\\{preventScroll:true\\}\\)/);
assert.match(html,/function closeCatalogFilterPanelOutside\\(event\\)/);
assert.match(html,/panel\\.contains\\(target\\)\\|\\|trigger\\?\\.contains\\(target\\)/);
assert.match(html,/document\\.addEventListener\\('keydown',closeCatalogFilterPanelOnEscape\\)/);
assert.match(html,/document\\.addEventListener\\('click',closeCatalogFilterPanelOutside\\)/);


assert.match(css, /\.catalogFilterTrigger/);
assert.match(css, /#filterPanel\[hidden\]\s*\{\s*display:none!important/);
assert.match(css, /#mobileMenu \.mobileMenuCategories button::after/);
assert.match(css, /prefers-reduced-motion/);

console.log('PASS Sirevya compact filters: clean category drawer, no star glyph, compact filter trigger, preserved variant filters, accessible open/close state and responsive Ruby/Blush styling.');
