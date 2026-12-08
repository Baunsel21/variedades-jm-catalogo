import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const pages = [
  ['Production source', '../index.html'],
  ['Sandbox source', '../sandbox/index.html']
];

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.fail(`unclosed function ${name}`);
}

for (const [label, relativePath] of pages) {
  const html = fs.readFileSync(new URL(relativePath, import.meta.url), 'utf8');
  const mobileMenuStart = html.indexOf('<div id="mobileMenu"');
  const mainStart = html.indexOf('<main id="inicio"', mobileMenuStart);
  const panelStart = html.indexOf('<div id="filterPanel" class="filterPanel" hidden>');
  const searchStart = html.indexOf('<div class="catalogSearchRow" id="catalogSearchRow">');
  const countStart = html.indexOf('<div class="catalogCountLine">');
  const toggleStart = html.indexOf('<button id="catalogFilterToggle"');
  assert.ok(mobileMenuStart >= 0 && mainStart > mobileMenuStart, `${label}: mobile navigation markup exists`);
  const menuMarkup = html.slice(mobileMenuStart, mainStart);
  assert.ok(!menuMarkup.includes('id="filterPanel"'), `${label}: filters must not live inside the mobile navigation drawer`);
  assert.ok(!menuMarkup.includes('id="filterCategory"'), `${label}: filter controls must not be embedded in mobile navigation`);
  assert.ok(menuMarkup.includes('id="mobileMenuCategories"'), `${label}: mobile category navigation remains available`);
  assert.ok(panelStart > mainStart && panelStart > countStart && countStart > searchStart,
    `${label}: filter panel appears in catalog flow after search and filter toggle row`);
  assert.ok(toggleStart > countStart && toggleStart < panelStart,
    `${label}: visible filter button precedes the filter panel`);
  assert.match(html.slice(toggleStart, html.indexOf('</button>', toggleStart) + 9),
    /aria-controls="filterPanel"/, `${label}: filter button targets the panel`);
  assert.match(html.slice(toggleStart, html.indexOf('</button>', toggleStart) + 9),
    /aria-expanded="false"/, `${label}: filter panel starts collapsed`);
  const panelEnd = html.indexOf('id="cartBar"', panelStart);
  assert.ok(panelEnd > panelStart, `${label}: filter panel has a following catalog boundary`);
  const panelMarkup = html.slice(panelStart, panelEnd);
  for (const id of ['filterCategory', 'sort', 'catalogAvailabilityFilter', 'filterColorToggle', 'filterSizeToggle', 'filterClear']) {
    assert.ok(html.includes(`id="${id}"`) || (id === 'filterClear' && panelMarkup.includes('class="filterClear"')),
      `${label}: existing filter control ${id} is preserved`);
  }
  assert.match(html, /\.catalogFilterToggle:focus-visible/,
    `${label}: visible keyboard focus is styled for the filter control`);

  const context = vm.createContext({});
  const panel = { hidden: true };
  const attributes = new Map([['aria-expanded', 'false']]);
  const button = { setAttribute(name, value) { attributes.set(name, value); } };
  context.$ = id => id === 'filterPanel' ? panel : id === 'catalogFilterToggle' ? button : null;
  vm.runInContext(extractFunction(html, 'toggleFilterPanel'), context);
  context.toggleFilterPanel();
  assert.equal(panel.hidden, false, `${label}: filter button opens the panel`);
  assert.equal(attributes.get('aria-expanded'), 'true', `${label}: opening updates aria-expanded`);
  context.toggleFilterPanel(false);
  assert.equal(panel.hidden, true, `${label}: explicit close hides the panel`);
  assert.equal(attributes.get('aria-expanded'), 'false', `${label}: closing updates aria-expanded`);
  context.toggleFilterPanel(true);
  assert.equal(panel.hidden, false, `${label}: explicit open reveals the panel`);
}

console.log('PASS catalog_filter_panel_accessibility_regression: Production and Sandbox filters are outside the mobile drawer, reachable from the catalog, keyboard-visible and operable.');
