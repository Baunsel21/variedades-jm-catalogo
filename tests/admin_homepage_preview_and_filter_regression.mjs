import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const editor = read('../admin/_assets/_storefront-homepage-admin.js');
const sandboxEditor = read('../sandbox/_assets/_storefront-homepage-admin.js');
const sandboxAdminHtml = read('../sandbox/_admin.html');
const renderer = read('../storefront-homepage.js');
const officialRenderer = read('../sirevya-official-homepage.js');
const sandboxRenderer = read('../sandbox/storefront-homepage.js');
const adminHtml = read('../admin-homepage.html');
const adminCss = read('../admin/_assets/_storefront-homepage-admin.css');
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
assert.match(sessionHandler, /const userChanged = state\.userId !== userId;/,
  'A same-user JWT refresh must be distinguished from an actual account switch.');
assert.match(sessionHandler, /if \(userChanged \|\| state\.sessionEpoch === 0\) state\.sessionEpoch \+= 1;/,
  'TOKEN_REFRESHED for the same user must not invalidate an in-flight homepage save.');
assert.match(editor, /state\.generation \+= 1;\s*state\.sessionEpoch \+= 1;\s*state\.data = null;/,
  'Changing or clearing the remote session must invalidate stale save operations.');
assert.match(editor, /window\.addEventListener\('beforeunload', event => \{\s*if \(!state\.dirty\) return;/,
  'The editor warns before navigating away with an unsaved homepage draft.');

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

assert.match(adminHtml, /_storefront-homepage-admin\.css\?v=20261229-category-toggle-switch1/,
  'The Production homepage editor must load the Ruby/Blush admin palette.');
assert.match(adminCss, /--ruby: #7b1730/);
assert.match(adminCss, /--ruby-dark: #5b1024/);
assert.match(adminCss, /--accent: #c88d9e/);
assert.match(adminHtml, /_storefront-homepage-admin\.js\?v=20261229-category-toggle-switch1/,
  'The Production admin must request the debounced preview script rather than a cached earlier build.');
assert.match(adminHtml, /id="store-preview"[^>]*loading="eager"/,
  'The connected preview should start loading before the user scrolls to its panel.');
assert.match(index, /sirevya-catalog-filter\.css\?v=20261229-single-price-border-black-apply1/);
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
assert.match(editor, /const PREVIEW_UPDATE_DELAY_MS = 420/);
assert.match(editor, /function scheduleConnectedPreview\(\)/);
assert.match(editor, /if \(previewSendTimer\) window\.clearTimeout\(previewSendTimer\)/);

const productionInputHandler = sliceBetween(editor, 'function handleEditorInput(event)', 'function handleEditorClick(event)');
assert.doesNotMatch(productionInputHandler, /renderEditors\(\)/,
  'Ordinary checkboxes and selectors must not rebuild the complete production editor.');
assert.match(productionInputHandler, /refreshDependentBannerCard\(input\)/);
assert.match(productionInputHandler, /refreshSectionComparePrices\(input\)/);
const bannerRefresh = sliceBetween(editor, 'function refreshDependentBannerCard(input)', 'function refreshSectionComparePrices(input)');
assert.match(bannerRefresh, /currentCard\.replaceWith\(replacement\)/);
const priceRefresh = sliceBetween(editor, 'function refreshSectionComparePrices(input)', 'function handleEditorInput(event)');
assert.match(priceRefresh, /currentPanel\.replaceWith\(nextPanel\)/);
assert.doesNotMatch(priceRefresh, /currentCard\.replaceWith/);
assert.match(editor, /signature === lastConnectedPreviewSignature/);
assert.match(editor, /previewFrame\.onload = \(\) => \{ lastConnectedPreviewSignature = '';/);
const productionBannerRenderer = sliceBetween(renderer, 'function renderBannerArea()', 'function bindSlider(');
assert.match(productionBannerRenderer, /mediaSignature/);
assert.match(productionBannerRenderer, /copySignature/);
assert.match(productionBannerRenderer, /patchBannerCopy\(slide, banner\)/);
assert.doesNotMatch(productionBannerRenderer, /activeSlideIndex\s*=\s*0/,
  'A headline-only edit must not rebuild hero media or reset the selected slide.');
assert.match(renderer, /function patchBannerCopy\(slide, banner\)/);
assert.match(renderer, /function isConnectedEditorPreview\(\)/);
const productionAutoplay = sliceBetween(renderer, 'function syncAutoplay()', 'function scrollToElementWithStickyOffset(');
assert.match(productionAutoplay, /isConnectedEditorPreview\(\)/);

assert.match(officialRenderer, /function isConnectedEditorPreview\(\)/);
const officialHeroRenderer = sliceBetween(officialRenderer, 'function renderHero()', 'function renderCategories(');
assert.match(officialHeroRenderer, /!isConnectedEditorPreview\(\)/,
  'The official connected editor preview must not auto-advance the banner while it is being edited.');
const officialPreviewHandler = sliceBetween(
  officialRenderer,
  "window.addEventListener('message'",
  'window.setSirevyaOfficialHomepageVisibility'
);
assert.match(officialPreviewHandler, /currentBannerId/,
  'The official preview must preserve the selected banner when a draft changes.');
assert.doesNotMatch(officialPreviewHandler, /heroSlideIndex\s*=\s*0/,
  'A draft update must not reset the selected banner to the first slide.');
assert.match(officialPreviewHandler, /previewBannerSignature/);
assert.match(officialPreviewHandler, /previewCategorySignature/);
assert.match(officialPreviewHandler, /previewSectionSignature/);
assert.match(officialPreviewHandler, /renderCategories\(lastProducts, lastCategoryOrder\)/);
assert.match(officialPreviewHandler, /renderConfiguredSections\(lastProducts\)/);
const sandboxBannerRenderer = sliceBetween(sandboxRenderer, 'function renderBannerArea()', 'function bindSlider(');
assert.match(sandboxBannerRenderer, /mediaSignature/);
assert.match(sandboxBannerRenderer, /patchBannerCopy\(slide, banner\)/);
assert.doesNotMatch(sandboxBannerRenderer, /activeSlideIndex\s*=\s*0/);
assert.match(sandboxRenderer, /function isConnectedEditorPreview\(\)/);
assert.match(sandboxEditor, /const PREVIEW_UPDATE_DELAY_MS = 420/);


assert.match(sandboxAdminHtml, /_storefront-homepage-admin\.js\?v=20261229-category-toggle-switch1/);
const sandboxInputHandler = sliceBetween(sandboxEditor, 'function handleEditorInput(event)', 'function handleEditorClick(event)');
assert.doesNotMatch(sandboxInputHandler, /renderEditors\(\)/,
  'Sandbox selectors must not rebuild the full editor either.');
assert.match(sandboxInputHandler, /refreshDependentBannerCard\(input\)/);
assert.match(sandboxEditor, /signature === lastConnectedPreviewSignature/);
assert.match(sandboxEditor, /const previewUrl = '\/sandbox\/\?editor-preview=1'/);
assert.match(sandboxEditor, /function productIdOptions\(value\)/);
assert.match(sandboxEditor, /makeSelect\('Producto de destino', row\.link_product_id, productIdOptions\(row\.link_product_id\)/);
assert.match(sandboxEditor, /previewFrame\.getAttribute\('src'\) !== previewUrl/);

console.log('admin_homepage_preview_and_filter_regression: PASS (stable preview, committed field updates, eager iframe, compact mobile filter)');
