import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../storefront-homepage-admin.js', import.meta.url), 'utf8');

function extractFunction(text, name) {
  const start = text.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing function ${name}`);
  const open = text.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  assert.fail(`unclosed function ${name}`);
}

const compare = vm.runInNewContext(`(${extractFunction(source, 'sortByConfiguredOrder')})`, { BigInt });
const banners = [
  { id: 'z-last', sort_order: 8 },
  { id: 'b-tie', sort_order: 2 },
  { id: 'a-first', sort_order: 2 },
  { id: 'missing-order', sort_order: null }
].sort(compare);
assert.deepEqual(banners.map(row => row.id), ['missing-order', 'a-first', 'b-tie', 'z-last'],
  'banners use sort_order and stable ID tie-breaks, with missing order treated as zero');

const categories = [
  { category_id: '9223372036854775807', sort_order: 0 },
  { category_id: '10', sort_order: 0 },
  { category_id: '3', sort_order: 0 },
  { category_id: '3', sort_order: 1 }
].sort(compare);
assert.deepEqual(categories.map(row => `${row.sort_order}:${row.category_id}`), [
  '0:3', '0:10', '0:9223372036854775807', '1:3'
], 'category ID tie-breaks preserve exact bigint order without Number precision loss');

assert.match(source, /state\.data\.banners\.filter\(row => row\.active\)\.sort\(sortByConfiguredOrder\)/,
  'banner preview applies the same configured ordering as the storefront');
assert.match(source, /\.sort\(\(left, right\) => sortByConfiguredOrder\(left\.row, right\.row\)\)/,
  'category preview calls the now-defined order comparator and cannot throw ReferenceError');

console.log('PASS storefront_homepage_admin_preview_order_regression: banners sort by configured order, mosaics use a defined comparator, and bigint category IDs break ties exactly.');
