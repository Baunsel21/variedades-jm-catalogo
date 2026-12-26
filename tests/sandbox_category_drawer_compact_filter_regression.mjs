import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const html=fs.readFileSync(path.join(root,'sandbox/index.html'),'utf8');
const css=fs.readFileSync(path.join(root,'sirevya-catalog-filter.css'),'utf8');

const menuStart=html.indexOf('<div id="mobileMenu"');
const menuEnd=html.indexOf('\n<main id="inicio"',menuStart);
assert.ok(menuStart>=0&&menuEnd>menuStart,'Sandbox mobile drawer must exist');
const menu=html.slice(menuStart,menuEnd);
assert.ok(menu.includes('id="mobileMenuCategories"'),'drawer must show categories');
assert.ok(menu.includes('>Categorías</div>'),'drawer category label must be simple');
for(const forbidden of ['id="filterPanel"','mobileMenuFilterSection','Explora y filtra','mobileMenuCart','Mi carrito','>Inicio<','>Catálogo<','>Contáctanos</','✦ ']){
  assert.ok(!menu.includes(forbidden),'drawer must not contain '+forbidden);
}

const countStart=html.indexOf('<div class="catalogCountLine">');
const cartStart=html.indexOf('<section id="cartBar"',countStart);
assert.ok(countStart>=0&&cartStart>countStart,'catalog count row exists before cart');
const count=html.slice(countStart,cartStart);
assert.ok(count.includes('id="catalogFilterToggle"'),'compact filter trigger sits beside catalog count');
assert.ok(count.includes('aria-controls="filterPanel"'),'trigger is linked to the filter panel');
assert.ok(count.includes('aria-expanded="false"'),'filter begins collapsed');
assert.ok(count.includes('<span>Filtrar</span>'),'trigger uses the approved short label');
assert.ok(count.includes('<svg'),'trigger uses the subtle slider icon');
assert.ok(count.includes('id="filterPanel" hidden'),'the filter panel starts hidden');
for(const id of ['filterCategory','sort','filterFeatured','filterNew','filterOffers','filterColorToggle','filterSizeToggle','filterClear']){
  assert.ok(count.includes(id),'existing filter control is preserved: '+id);
}
assert.ok(!count.includes('catalogAvailabilityFilter'),'availability is no longer an offered filter');
assert.equal((html.match(/id="filterPanel"/g)||[]).length,1,'there must be one filter panel in the whole page');

const toggleStart=html.indexOf('function toggleFilterPanel(force)');
const toggleEnd=html.indexOf('function applyFilterCategory',toggleStart);
const toggle=html.slice(toggleStart,toggleEnd);
assert.ok(toggle.includes('panel.hidden=!open'),'filter toggle opens and closes the existing panel');
assert.ok(toggle.includes("trigger.setAttribute('aria-expanded',String(open))"),'trigger exposes expanded state');
assert.ok(html.includes('function closeCatalogFilterPanelOnEscape(event)'),'Escape handler exists');
assert.ok(html.includes("toggleFilterPanel(false)"),'dismissal closes the panel');
assert.ok(html.includes("$('catalogFilterToggle')?.focus({preventScroll:true})"),'Escape returns focus to the trigger');
assert.ok(html.includes('function closeCatalogFilterPanelOutside(event)'),'outside-click handler exists');
assert.ok(html.includes('panel.contains(target)||trigger?.contains(target)'),'inside clicks keep the popover open');
assert.ok(html.includes("document.addEventListener('keydown',closeCatalogFilterPanelOnEscape)"),'Escape handler is registered');
assert.ok(html.includes("document.addEventListener('click',closeCatalogFilterPanelOutside)"),'outside click is registered');

const menuRenderStart=html.indexOf('function openMobileMenu(event)');
const menuRenderEnd=html.indexOf('function closeMobileMenu',menuRenderStart);
const menuRender=html.slice(menuRenderStart,menuRenderEnd);
assert.ok(menuRender.includes('data-mobile-category='),'category buttons are rendered in the drawer');
assert.ok(!menuRender.includes('✦'),'drawer category renderer contains no star');
assert.ok(!menuRender.includes('categoryIcon('),'drawer does not use decorative category icons');

assert.ok(css.includes('.catalogFilterTrigger'),'compact trigger styling exists');
assert.match(css,/\.catalogFilterTrigger\s*\{[^}]*display:\s*inline-flex/,'trigger is inline/compact, not a full-width toolbar');
assert.ok(css.includes('position:absolute!important'),'filter opens as a popover');
assert.ok(css.includes('#filterPanel[hidden] { display:none!important;'),'collapsed panel remains hidden');
assert.ok(!css.includes('homepage-category-tile'),'filter stylesheet does not override homepage image presentation');

const homepageLink=html.indexOf('/sandbox/storefront-homepage.css');
const filterLink=html.indexOf('/sirevya-catalog-filter.css');
assert.ok(homepageLink>=0&&filterLink>homepageLink,'compact filter styling loads after the homepage layer without editing homepage presentation');

console.log('PASS sandbox_category_drawer_compact_filter_regression: drawer contains categories only and no star/filter/cart links; one compact accessible filter popover preserves category, order, color, size, and commercial filters without availability, closes on Escape/outside click, and does not override homepage image styles.');
