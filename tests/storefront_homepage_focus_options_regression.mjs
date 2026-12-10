import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const runtime = fs.readFileSync('sandbox/_assets/_storefront-homepage-admin.js', 'utf8');
new vm.Script(runtime, { filename: 'sandbox/_assets/_storefront-homepage-admin.js' });

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const signatureEnd = source.indexOf(') {', start);
  assert.notEqual(signatureEnd, -1, `missing function body ${name}`);
  const open = signatureEnd + 2;
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = open; i < source.length; i += 1) {
    const char = source[i];
    const next = source[i + 1];
    if (lineComment) { if (char === '\n') lineComment = false; continue; }
    if (blockComment) { if (char === '*' && next === '/') { blockComment = false; i += 1; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = '';
      continue;
    }
    if (char === '/' && next === '/') { lineComment = true; i += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; i += 1; continue; }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`unclosed function ${name}`);
}

const bannerId = '11111111-1111-4111-8111-111111111111';
const validPresentation = {
  [bannerId]: {
    desktop: { aspect_ratio: 'wide', object_fit: 'cover', object_position: '50% 50%' },
    mobile: { aspect_ratio: 'portrait', object_fit: 'cover', object_position: '70% 50%' }
  }
};
const normalized = vm.runInNewContext(`(() => {
  const OBJECT_POSITION_RE = /^([0-9]{1,2}|100)% ([0-9]{1,2}|100)%$/;
  ${extractFunction(runtime, 'normalizePresentation')}
  return normalizePresentation(${JSON.stringify(validPresentation)}, [{ id: '${bannerId}' }]);
})()`);
assert.equal(normalized[bannerId].mobile.object_position, '70% 50%', 'normalization must retain the valid non-preset position');

const invalidPresentation = JSON.parse(JSON.stringify(validPresentation));
invalidPresentation[bannerId].mobile.object_position = '101% 50%';
assert.throws(() => vm.runInNewContext(`(() => {
  const OBJECT_POSITION_RE = /^([0-9]{1,2}|100)% ([0-9]{1,2}|100)%$/;
  ${extractFunction(runtime, 'normalizePresentation')}
  return normalizePresentation(${JSON.stringify(invalidPresentation)}, [{ id: '${bannerId}' }]);
})()`), /Presentación mobile inválida/, 'invalid focal positions must still be rejected');

const rendered = vm.runInNewContext(`(() => {
  class MockElement {
    constructor(tag) { this.tagName = String(tag).toUpperCase(); this.children = []; this.dataset = {}; }
    append(...nodes) { this.children.push(...nodes); }
  }
  const state = { data: { presentation: ${JSON.stringify(normalized)} }, catalogCategories: [], localMode: false };
  function create(tag, className = '', text = '') {
    const node = new MockElement(tag);
    node.className = className;
    if (text !== '') node.textContent = String(text);
    return node;
  }
  function card() { return create('article'); }
  function makeField() { return create('label'); }
  function makeCheck() { return create('label'); }
  function makeImagePreview() { return create('img'); }
  function makeImageUpload() { return create('input'); }
  const OBJECT_POSITION_RE = /^([0-9]{1,2}|100)% ([0-9]{1,2}|100)%$/;
  ${extractFunction(runtime, 'focusPositionOptions')}
  ${extractFunction(runtime, 'makeSelect')}
  ${extractFunction(runtime, 'bannerCard')}
  const row = { id: '${bannerId}', title: 'Hero', subtitle: '', button_label: '', alt_text: 'Hero', image_url: '', mobile_image_url: '', link_type: 'none', active: true, sort_order: 0 };
  const banner = bannerCard(row, 0, 1);
  const fields = banner.children[0];
  const selectFor = field => fields.children
    .flatMap(label => label.children)
    .find(node => node.tagName === 'SELECT' && node.dataset.field === field);
  const mobile = selectFor('mobile.object_position');
  const desktop = selectFor('desktop.object_position');
  return {
    mobileOptions: mobile.children.map(option => ({ value: option.value, label: option.textContent, selected: option.selected })),
    desktopOptions: desktop.children.map(option => ({ value: option.value, label: option.textContent, selected: option.selected })),
    invalidOptionValues: focusPositionOptions('101% 50%').map(option => option.value)
  };
})()`);

const renderedOptions = JSON.parse(JSON.stringify(rendered));
const mobileSelected = renderedOptions.mobileOptions.filter(option => option.selected);
assert.equal(mobileSelected.length, 1, 'the actual mobile focus must be the only selected option');
assert.deepEqual(mobileSelected[0], { value: '70% 50%', label: '70% 50% (actual)', selected: true });
assert.equal(renderedOptions.mobileOptions.length, 10, 'the nine presets and one valid current value should be available');
const desktopSelected = renderedOptions.desktopOptions.filter(option => option.selected);
assert.deepEqual(desktopSelected[0], { value: '50% 50%', label: '50% 50%', selected: true }, 'preset labels should remain unchanged');
assert.equal(renderedOptions.desktopOptions.length, 9, 'presets should not be duplicated');
assert.equal(renderedOptions.invalidOptionValues.includes('101% 50%'), false, 'invalid coordinates must not become an option');

console.log('PASS storefront_homepage_focus_options_regression: valid custom focal position is normalized, labeled, and selected; presets stay unchanged; invalid positions remain rejected and unavailable.');
