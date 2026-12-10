import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const editor = read('../admin/_assets/_storefront-homepage-admin.js');
const renderer = read('../storefront-homepage.js');
const adminHtml = read('../admin-homepage.html');
const index = read('../index.html');
const filterCss = read('../sirevya-catalog-filter.css');

function sliceBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, 'Missing source marker: ' + startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(end, -1, 'Missing end marker: ' + endMarker);
  return source.slice(start, end);
}

const sessionHandler = sliceBetween(editor, 'async function syncSession(session)', 'async function makeWebp(');
assert.match(sessionHandler, /const previewUrl = '\/\?editor-preview=1'/);
assert.match(sessionHandler, /previewFrame\.getAttribute\('src'\) !== previewUrl/);
assert.match(sessionHandler, /else if \(state\.loaded\) sendConnectedPreview\(\)/);
assert.doesNotMatch(sessionHandler, /previewFrame\.src = '\/\?editor-preview=1'/,
  'Session refreshes must not reload an already-loaded iframe.');

assert.doesNotMatch(editor, /editorContent\.addEventListener\('input'/,
  'Text editing must not redraw the preview on every keystroke.');
assert.match(editor, /editorContent\.addEventListener\('change'/,
  'Committed edits, selectors and checkboxes must still update the preview.');

const draftHandler = sliceBetween(renderer, 'function handleConnectedDraftMessage(event)', "document.addEventListener('DOMContentLoaded'");
assert.doesNotMatch(draftHandler, /bannerSignature\s*=|categorySignature\s*=|sectionSignature\s*=/,
  'Connected preview messages must preserve content signatures to avoid rebuilding unchanged sections.');
assert.match(draftHandler, /todavía no se han guardado en Producción/,
  'Preview status must accurately identify Production rather than Sandbox.');

const categoryRenderer = renderer.slice(renderer.indexOf('function renderFeaturedCategories()'), renderer.indexOf('function sectionProducts('));
assert.match(categoryRenderer, /homepageConfig\.labels\?\.product_image_placeholder/,
  'A changed missing-image label must invalidate the collection rendering signature.');
const sectionRenderer = renderer.slice(renderer.indexOf('function renderEditorialSections()'), renderer.indexOf('function renderHomepage()'));
assert.match(sectionRenderer, /homepageConfig\.labels\?\.product_image_placeholder/,
  'A changed missing-image label must invalidate the product-block rendering signature.');

assert.match(adminHtml, /id="store-preview"[^>]*loading="eager"/,
  'The connected preview should start loading before the user scrolls to its panel.');
assert.match(index, /sirevya-catalog-filter\.css\?v=20261210-2/);
assert.match(index, /id="catalogFilterToggle" class="catalogFilterTrigger"/);
assert.match(filterCss, /#catalogFilterToggle\.catalogFilterTrigger\s*\{/);
assert.match(filterCss, /width:\s*16px\s*!important/);
assert.match(filterCss, /max-height:\s*34px\s*!important/);

console.log('admin_homepage_preview_and_filter_regression: PASS (stable preview, committed field updates, eager iframe, compact mobile filter)');
