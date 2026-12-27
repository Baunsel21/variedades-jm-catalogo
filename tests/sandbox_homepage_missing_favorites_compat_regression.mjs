import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const runtime = fs.readFileSync('sandbox/_assets/_storefront-homepage-admin.js', 'utf8');
new vm.Script(runtime, { filename: 'sandbox/_assets/_storefront-homepage-admin.js' });

function extractFunction(source, name) {
  const match = source.match(new RegExp('(?:async )?function ' + name + '\\s*\\('));
  assert.ok(match, 'missing function ' + name);
  const start = match.index;
  const open = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = open; i < source.length; i += 1) {
    const char = source[i];
    const next = source[i + 1];
    if (lineComment) { if (char.charCodeAt(0) === 10) lineComment = false; continue; }
    if (blockComment) { if (char === '*' && next === '/') { blockComment = false; i += 1; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char.charCodeAt(0) === 92) { escaped = true; continue; }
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
  assert.fail('unclosed function ' + name);
}

const bannerId = 'fe5b07cc-d44d-4db5-933b-4d653e1256e2';
const rawSandboxConfig = {
  version: 1,
  slide_interval_ms: 7000,
  banners: [{
    id: bannerId,
    title: 'Tu estilo, a tu manera',
    subtitle: '',
    image_url: 'https://images.example/sandbox-hero.webp',
    mobile_image_url: '',
    alt_text: 'Portada de Sirevya Sandbox',
    button_label: 'Explorar',
    link_type: 'catalog',
    link_product_id: null,
    link_category_id: null,
    link_section_key: null,
    external_url: '',
    sort_order: 0,
    active: true,
    media_type: 'image',
    video_url: ''
  }],
  categories: [{
    category_id: '1',
    display_name: 'Catálogo Sandbox',
    image_url: 'https://images.example/sandbox-category.webp',
    alt_text: 'Catálogo Sandbox',
    is_featured: true,
    sort_order: 0,
    active: true
  }],
  sections: [
    { key: 'best_sellers', title: 'Más vendidos', active: true, product_limit: 8, show_view_more: true, sort_order: 0, layout: 'rail', product_ids: [] },
    { key: 'promotions', title: 'Promociones', active: false, product_limit: 8, show_view_more: false, sort_order: 1, layout: 'grid', product_ids: [] },
    { key: 'special_offers', title: 'Ofertas especiales', active: false, product_limit: 8, show_view_more: false, sort_order: 2, layout: 'rail', product_ids: [] }
  ],
  presentation: {
    [bannerId]: {
      desktop: { aspect_ratio: 'wide', object_fit: 'cover', object_position: '50% 50%' },
      mobile: { aspect_ratio: 'portrait', object_fit: 'cover', object_position: '50% 50%' }
    }
  }
};

const harness = vm.runInNewContext(`(() => {
  const SECTION_KEYS = ['best_sellers', 'promotions', 'favorites', 'special_offers'];
  const VISIBLE_SECTION_KEYS = ['best_sellers', 'promotions', 'special_offers'];
  const SECTION_DEFAULTS = { best_sellers: 'Más vendidos', promotions: 'Promociones', favorites: 'Legacy row', special_offers: 'Ofertas especiales' };
  const SECTION_LABELS = { best_sellers: 'Más vendidos', promotions: 'Promociones', special_offers: 'Ofertas especiales' };
  const SECTION_OPTIONS = [5000, 7000, 10000];
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const CATEGORY_ID_RE = /^(0|[1-9][0-9]{0,18})$/;
  const MAX_CATEGORY_ID = 9223372036854775807n;
  const OBJECT_POSITION_RE = /^([0-9]{1,2}|100)% ([0-9]{1,2}|100)%$/;
  const state = { data: null };
  function exactKeys(value, keys, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label + ': expected object');
    const actual = Object.keys(value).sort();
    const expected = [...keys].sort();
    if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) throw new Error(label + ': keys mismatch');
  }
  function integer(value, min, max, label) {
    const number = Number(value);
    if (!Number.isInteger(number) || number < min || number > max) throw new Error(label + ': integer out of range');
    return number;
  }
  function httpsUrl(value, { allowEmpty = false } = {}) {
    const text = String(value ?? '').trim();
    if (allowEmpty && text === '') return '';
    try {
      const parsed = new URL(text);
      if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) return '';
      return parsed.href;
    } catch {
      return '';
    }
  }
  ${extractFunction(runtime, 'safeVideoUrl')}
  ${extractFunction(runtime, 'normalizePresentation')}
  ${extractFunction(runtime, 'normalizeRemoteConfig')}
  ${extractFunction(runtime, 'buildRemotePayload')}
  return { state, normalizeRemoteConfig, buildRemotePayload };
})()`, { URL, URLSearchParams, Object, Number, String, BigInt, Map, Set, Array, Error, JSON, RegExp });

const normalized = harness.normalizeRemoteConfig(rawSandboxConfig);
assert.equal(normalized.sections.length, 4, 'a Sandbox config with three stored sections must be upgraded in memory to the four-row RPC contract');
const favorites = normalized.sections.find(row => row.key === 'favorites');
assert.ok(favorites, 'the compatibility row must exist');
assert.equal(favorites.title, 'Legacy row');
assert.equal(favorites.active, false, 'the compatibility row must stay hidden');
assert.equal(favorites.show_view_more, false);
assert.equal(favorites.sort_order, 99);
assert.equal(favorites.layout, 'rail');
assert.deepEqual(JSON.parse(JSON.stringify(favorites.product_ids)), []);
assert.deepEqual(JSON.parse(JSON.stringify(normalized.sections.filter(row => ['best_sellers', 'promotions', 'special_offers'].includes(row.key)).map(row => row.key))),
  ['best_sellers', 'promotions', 'special_offers'], 'the three commercial sections keep their visible order');

harness.state.data = normalized;
const outgoing = harness.buildRemotePayload();
assert.equal(outgoing.sections.length, 4, 'the save RPC receives exactly four legacy-compatible section rows');
const outgoingFavorites = outgoing.sections.find(row => row.key === 'favorites');
assert.deepEqual(Object.keys(outgoingFavorites).sort(),
  ['key', 'title', 'active', 'product_limit', 'show_view_more', 'sort_order', 'layout', 'product_ids'].sort(),
  'the synthetic row has the exact key shape accepted by the existing Sandbox RPC');
assert.equal(outgoingFavorites.active, false);
assert.equal(outgoingFavorites.show_view_more, false);
assert.equal(outgoingFavorites.sort_order, 99);
assert.equal(outgoingFavorites.product_limit, 8);
assert.deepEqual(JSON.parse(JSON.stringify(outgoingFavorites.product_ids)), []);

const twoSections = { ...rawSandboxConfig, sections: rawSandboxConfig.sections.slice(0, 2) };
assert.throws(() => harness.normalizeRemoteConfig(twoSections), /tamaños no admitidos/,
  'an incomplete two-section configuration must not be silently normalized');
const fiveSections = { ...rawSandboxConfig, sections: [...rawSandboxConfig.sections, favorites, favorites] };
assert.throws(() => harness.normalizeRemoteConfig(fiveSections), /tamaños no admitidos/,
  'an overfull configuration must be rejected');

console.log('PASS sandbox_homepage_missing_favorites_compat_regression: three persisted sections normalize to the exact four-row hidden-legacy RPC contract.');
