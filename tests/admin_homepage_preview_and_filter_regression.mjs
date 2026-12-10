import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const editor = read('../admin/_assets/_storefront-homepage-admin.js');
const sandboxEditor = read('../sandbox/_assets/_storefront-homepage-admin.js');
const officialHomepage = read('../sirevya-official-homepage.js');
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

const sandboxSessionHandler = sliceBetween(sandboxEditor, 'async function syncSession(session)', 'async function makeWebp(');
assert.match(sandboxSessionHandler, /previewFrame\.getAttribute\('src'\) !== previewUrl/);
assert.doesNotMatch(sandboxSessionHandler, /previewFrame\.src = '\/sandbox\/\?editor-preview=1'/,
  'Sandbox auth refreshes must not reload an already-loaded preview iframe.');

assert.doesNotMatch(editor, /editorContent\.addEventListener\('input'/,
  'Text editing must not redraw the preview on every keystroke.');
assert.match(editor, /editorContent\.addEventListener\('change'/,
  'Committed edits, selectors and checkboxes must still update the preview.');

const draftHandler = sliceBetween(renderer, 'function handleConnectedDraftMessage(event)', "document.addEventListener('DOMContentLoaded'");
assert.doesNotMatch(draftHandler, /bannerSignature\s*=|categorySignature\s*=|sectionSignature\s*=/,
  'Connected preview messages must preserve content signatures to avoid rebuilding unchanged sections.');
assert.match(draftHandler, /aún no se han guardado en Producción/,
  'Preview status must accurately identify Production rather than Sandbox.');

const categoryRenderer = renderer.slice(renderer.indexOf('function renderFeaturedCategories()'), renderer.indexOf('function sectionProducts('));
assert.match(categoryRenderer, /homepageConfig\.labels\?\.product_image_placeholder/,
  'A changed missing-image label must invalidate the collection rendering signature.');
const sectionRenderer = renderer.slice(renderer.indexOf('function renderEditorialSections()'), renderer.indexOf('function renderHomepage()'));
assert.match(sectionRenderer, /homepageConfig\.labels\?\.product_image_placeholder/,
  'A changed missing-image label must invalidate the product-block rendering signature.');

assert.match(adminHtml, /_storefront-homepage-admin\.js\?v=20261210-homepage-editor-stable3/,
  'The Production admin must request the debounced preview script rather than a cached earlier build.');
assert.match(adminHtml, /id="store-preview"[^>]*loading="eager"/,
  'The connected preview should start loading before the user scrolls to its panel.');
assert.match(index, /sirevya-catalog-filter\.css\?v=20261210-3/);
assert.match(index, /id="catalogFilterToggle" class="catalogFilterTrigger"/);
assert.match(filterCss, /#catalogFilterToggle\.catalogFilterTrigger\s*\{/);
assert.match(filterCss, /width:\s*auto\s*!important/,
  'The filter control should be text-only rather than a fixed oversized icon button.');
assert.match(filterCss, /height:\s*32px\s*!important/);
assert.match(filterCss, /catalogFilterTrigger > svg\s*\{\s*display:\s*none\s*!important;/,
  'The filter symbol must be removed even when a cached legacy markup is present.');
const countStart = index.indexOf('<div class="catalogCountLine">');
const cartStart = index.indexOf('<section id="cartBar"', countStart);
assert.ok(countStart >= 0 && cartStart > countStart);
assert.doesNotMatch(index.slice(countStart, cartStart), /<svg\b/i,
  'The official filter button must not contain the large SVG at all.');

const editorInputHandler = sliceBetween(editor, 'function handleEditorInput(event)', 'function handleEditorClick(event)');
assert.doesNotMatch(editorInputHandler, /renderEditors\(\)/,
  'Checkboxes and ordinary selectors must not rebuild the entire homepage editor.');
assert.match(editorInputHandler, /refreshDependentBannerCard\(input\)/,
  'Only banner selectors with dependent fields may refresh their own card.');
const dependentCardRenderer = sliceBetween(editor, 'function refreshDependentBannerCard(input)', 'function handleEditorInput(event)');
assert.match(dependentCardRenderer, /currentCard\.replaceWith\(replacement\)/);
assert.doesNotMatch(dependentCardRenderer, /editorContent\\.replaceChildren/);
assert.match(editorInputHandler, /refreshSectionComparePrices\(input\)/,
  'Changing selected products must keep promotion previous-price fields synchronized.');
const sectionPricesRenderer = sliceBetween(editor, 'function refreshSectionComparePrices(input)', 'function handleEditorInput(event)');
assert.match(sectionPricesRenderer, /currentCard\.querySelector\('\.discount-prices-editor'\)/);
assert.match(sectionPricesRenderer, /currentPanel\.replaceWith\(nextPanel\)/,
  'Only the dependent price editor is replaced so the native multi-select remains mounted.');
assert.doesNotMatch(sectionPricesRenderer, /currentCard\.replaceWith/);
assert.match(sectionPricesRenderer, /comparePricesControl\(row, index\)/);
const sandboxInputHandler = sliceBetween(sandboxEditor, 'function handleEditorInput(event)', 'function handleEditorClick(event)');
assert.match(sandboxInputHandler, /refreshSectionComparePrices\(input\)/);
const sandboxSectionPricesRenderer = sliceBetween(sandboxEditor, 'function refreshSectionComparePrices(input)', 'function handleEditorInput(event)');
assert.match(sandboxSectionPricesRenderer, /currentPanel\.replaceWith\(nextPanel\)/);
const sandboxInputHandler = sliceBetween(sandboxEditor, 'function handleEditorInput(event)', 'function handleEditorClick(event)');
assert.doesNotMatch(sandboxInputHandler, /renderEditors\(\)/,
  'Sandbox toggles must not rebuild the full editor either.');
assert.match(editor, /lastConnectedPreviewSignature/);
assert.match(editor, /signature === lastConnectedPreviewSignature/);
assert.match(editor, /previewFrame\.onload = \(\) => \{ lastConnectedPreviewSignature = '';/);

const officialPreviewHandler = sliceBetween(officialHomepage, "window.addEventListener('message', function (event)", 'window.setSirevyaOfficialHomepageVisibility');
assert.doesNotMatch(officialPreviewHandler, /lastCatalogSignature\s*=\s*''/,
  'Preview drafts must not invalidate the public catalog signature on every edit.');
assert.match(officialPreviewHandler, /previewBannerSignature/);
assert.match(officialPreviewHandler, /previewCategorySignature/);
assert.match(officialPreviewHandler, /previewSectionSignature/);
assert.match(officialHomepage, /if \(!isConnectedEditorPreview && !window\.matchMedia/);

assert.match(editor, /const PREVIEW_UPDATE_DELAY_MS = 180/);
assert.match(editor, /function scheduleConnectedPreview\(\)/);
assert.match(editor, /if \(previewSendTimer\) window\.clearTimeout\(previewSendTimer\)/);

console.log('admin_homepage_preview_and_filter_regression: PASS (stable preview, committed field updates, eager iframe, compact mobile filter)');
