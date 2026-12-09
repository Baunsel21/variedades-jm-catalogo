import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync('sandbox/index.html', 'utf8');
const polish = readFileSync('sandbox/storefront-visual-polish.css', 'utf8');
const finish = readFileSync('sandbox/storefront-experience-finish.css', 'utf8');
const homepage = readFileSync('sandbox/storefront-homepage.js', 'utf8');

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `Missing function ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.fail(`Unclosed function ${name}`);
}

assert.match(html, /id="favoritesOnlyToggle" class="favoritesFilterButton"/,
  'the existing catalog favorites filter must remain available after a favorite is saved');
assert.match(html, /function updateFavoriteControls\(/);
assert.match(html, /favoriteProductIds\.size/);
assert.match(polish, /#favoritesOnlyToggle\.favoritesFilterButton\[aria-label\$="0 guardados\."\]\s*\{\s*display:\s*none\s*!important;?\s*\}/,
  'hide the favorites filter only while its accessible saved-count label is zero');
assert.doesNotMatch(finish, /(?:#favoritesOnlyToggle|\.favoritesFilterButton|\.productFavoriteButton|\.homepage-favorite-button|#homepage-section-favorites|data-home-section="favorites")[^{]*\{\s*display:\s*none/i,
  'the new visual finish must not remove the personal favorites filter, card hearts, or saved state');
assert.match(html, /class="productFavoriteButton"/,
  'individual product heart controls must remain visible so the user can create the first favorite');
assert.match(homepage, /class="homepage-favorite-button"/,
  'homepage product heart controls must remain visible');

const button = {
  attributes: {},
  innerHTML: '',
  setAttribute(name, value) { this.attributes[name] = String(value); }
};
const favorites = new Set();
const state = {
  $: () => button,
  catalogFavoritesOnly: false,
  favoriteProductIds: favorites
};
const update = vm.runInNewContext(`(${extractFunction(html, 'updateFavoriteControls')})`, state);

update();
assert.equal(button.attributes['aria-pressed'], 'false');
assert.equal(button.attributes['aria-label'], 'Mostrar solo mis favoritos. 0 guardados.');
assert.match(button.innerHTML, /Favoritos[\s\S]*>0</);

favorites.add('product-1');
update();
assert.equal(button.attributes['aria-label'], 'Mostrar solo mis favoritos. 1 guardados.');
assert.match(button.innerHTML, /Favoritos[\s\S]*>1</);

state.catalogFavoritesOnly = true;
update();
assert.equal(state.catalogFavoritesOnly, true, 'the filter stays active while at least one favorite exists');
assert.equal(button.attributes['aria-pressed'], 'true');

favorites.clear();
update();
assert.equal(state.catalogFavoritesOnly, false,
  'removing the final favorite must automatically deactivate the filter');
assert.equal(button.attributes['aria-pressed'], 'false',
  'the accessible toggle state must not remain pressed while the button is hidden');
assert.equal(button.attributes['aria-label'], 'Mostrar solo mis favoritos. 0 guardados.',
  'the filter must return to its hidden state when the last favorite is removed');

console.log('PASS storefront_favorites_filter_visibility_regression: preserve an active filter with favorites and deactivate it when the last favorite is removed.');
