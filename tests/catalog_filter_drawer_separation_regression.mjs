import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const sandboxHtml = fs.readFileSync(path.join(root, 'sandbox/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'sirevya-catalog-filter.css'), 'utf8');
const categoryRouter = fs.readFileSync(path.join(root, 'sirevya-category-view-router.js'), 'utf8');
const indexSource = html;
const gold = fs.readFileSync(path.join(root, 'sirevya-gold-redesign.css'), 'utf8');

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
assert.match(html, /sirevya-catalog-filter\.css\?v=20261229-single-price-border-black-apply1/, 'Production must request the current left-side filter drawer stylesheet.');
assert.doesNotMatch(html, /data-mobile-category=.{0,100}✦/s);

const countStart = html.indexOf('<div class="catalogCountLine">');
const cartStart = html.indexOf('<section id="cartBar"', countStart);
assert.ok(countStart >= 0 && cartStart > countStart, 'catalog count line must exist before cart');
const countLine = html.slice(countStart, cartStart);
const index = indexSource;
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
assert.match(css, /#filterPanel\[hidden\]\s*\{\s*display:none!important/);
assert.match(css, /#mobileMenu \.mobileMenuCategories button::after/);
assert.match(css, /prefers-reduced-motion/);


assert.match(index, /<body class="sirevya-filter-drawer">/, 'El drawer lateral se limita al storefront público.');
assert.match(sandboxHtml, /<body>/, 'Sandbox keeps its own compact filter shell.');
assert.doesNotMatch(sandboxHtml, /<body class="sirevya-filter-drawer">/, 'The production drawer scope is not applied to Sandbox.');
assert.match(countLine, /id="catalogFilterBackdrop"[^>]*hidden/);
assert.match(countLine, /role="dialog" aria-modal="true" aria-labelledby="filterDrawerTitle"/);
assert.match(countLine, /class="filterDrawerClose"/);
assert.match(countLine, /class="filterDrawerApply"[^>]*>Ver productos/);
assert.match(countLine, /id="filterMinPrice"/);
assert.match(countLine, /id="filterMaxPrice"/);
assert.match(css, /body\.sirevya-filter-drawer #filterPanel\.filterPanel\s*\{[\s\S]*?position:\s*fixed\s*!important;[\s\S]*?inset:\s*0 auto 0 0\s*!important;/);
assert.match(css, /body\.sirevya-filter-drawer \.catalogFilterBackdrop\s*\{[\s\S]*?position:\s*fixed\s*!important;/);
assert.match(css, /#filterPanel \.filterDrawerActions/);
assert.match(css, /body\\.sirevya-filter-drawer #filterPanel \\.filterPriceInputWrap input\\s*\\{[\\s\\S]*?border:\\s*0\\s*!important;[\\s\\S]*?box-shadow:\\s*none\\s*!important;/,
  'El campo de precio tiene un solo contorno exterior, sin borde interno anidado.');
assert.match(css, /body\\.sirevya-filter-drawer #filterPanel \\.filterDrawerApply\\s*\\{[\\s\\S]*?background:\\s*#111\\s*!important;[\\s\\S]*?color:\\s*#fff\\s*!important;/,
  'Ver productos usa fondo negro y texto blanco, igual que Comprar ahora.');
assert.match(index, /sirevya-catalog-filter\\.css\\?v=20261229-single-price-border-black-apply1/);
assert.match(index, /function readCatalogPriceBounds\(\)/);
assert.match(index, /catalogProductMatchesPriceBounds\(p,priceBounds\)/);

assert.match(index, /if\(!productIsPubliclyPurchasable\(p\)\)return false/,
  'El render conserva la regla que excluye productos sin existencias públicas.');
assert.match(index, /function availableColorsForProduct\(p\)[\s\S]*?productStockTotal\(p\)<=0\)return \[\]/,
  'Los filtros de color no ofrecen variantes agotadas.');
assert.match(index, /function availableCatalogSizesForProduct\(p\)[\s\S]*?productStockTotal\(p\)<=0\)return \[\]/,
  'Los filtros de talla no ofrecen variantes agotadas.');
assert.match(index, /variantList\(p\)\.some\(v=>Number\(v\.stock\)>0&&chosenColors\.has\(normalizeText\(v\.color\)\)&&chosenSizes\.has\(catalogSizeFilterKey\(v\.size\)\)\)/,
  'Color y talla combinados deben coincidir en la misma variante con stock.');

assert.match(gold, /#sirevyaCategoryShowcase \.sirevya-category-card span\s*\{[\s\S]*?font-size: clamp\(22px, 2\.2vw, 25px\)/);
assert.match(gold, /@media \(max-width: 760px\)[\s\S]*?#sirevyaCategoryShowcase \.sirevya-category-card span\s*\{[\s\S]*?font-size: clamp\(19px, 5vw, 22px\)/);

assert.match(html, /sirevya-gold-redesign\.css\?v=20261229-gold10-filter-drawer1/);

console.log('PASS Sirevya left filter drawer: price range, color, size, category/sort, in-stock variant preservation, close/backdrop/Escape and larger category labels.');
