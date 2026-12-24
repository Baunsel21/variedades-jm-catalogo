import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('sandbox/storefront-homepage.js', 'utf8');
function part(name, endMarker) {
  const plainStart = source.indexOf(`function ${name}(`);
  const asyncStart = source.indexOf(`async function ${name}(`);
  const start = asyncStart >= 0 && (plainStart < 0 || asyncStart < plainStart) ? asyncStart : plainStart;
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `missing ${name}`);
  return source.slice(start, end).trim();
}
const messageFunction = part('handleConnectedDraftMessage', "document.addEventListener('DOMContentLoaded'");
const presentationFunction = part('applyBannerPresentation', 'function renderBannerArea(');
const normalizeFunction = part('normalizeConfig', 'function node(');
const loadFunction = part('loadHomepageConfig', 'function refreshStorefrontHomepage(');

function fixture({ sandbox = true, local = false, framed = true, search = '?editor-preview=1' } = {}) {
  const parent = {};
  const nodes = new Map();
  const writes = [];
  const win = { parent, location: { origin: 'https://review.example', search } };
  if (!framed) win.parent = win;
  const fn = vm.runInNewContext(`(() => {
    let connectedDraftConfig = null, homepageConfig = null;
    let bannerMediaSignature = 'before', bannerCopySignature = 'before', bannerPresentationSignature = 'before';
    let bannerIntervalSignature = 'before', bannerCatalogSignature = 'before', activeBannerId = 'before';
    let categorySignature = 'before', sectionSignature = 'before';
    ${messageFunction}
    return { handle: handleConnectedDraftMessage, get: () => ({ connectedDraftConfig, homepageConfig, bannerMediaSignature, bannerCopySignature, bannerPresentationSignature, bannerIntervalSignature, bannerCatalogSignature, activeBannerId, categorySignature, sectionSignature }) };
  })()`, {
    window: win,
    URLSearchParams,
    isSandboxStorefrontPage: () => sandbox,
    isLocalHomepagePreview: () => local,
    normalizeConfig: value => value,
    renderHomepage: () => writes.push('render'),
    node: id => nodes.get(id) || (id === 'inicio' ? { prepend(item) { nodes.set(item.id, item); } } : null),
    document: { createElement: () => ({ setAttribute() {} }) },
    localStorage: { setItem() { throw Error('draft must not write localStorage'); } },
    sb: { rpc() { throw Error('draft must not call RPC'); } }
  });
  const config = { version: 1, banners: [], categories: [{ category_id: '1', display_name: 'Catálogo', active: true, is_featured: true }], sections: [] };
  return { ...fn, win, parent, writes, nodes, event: { source: parent, origin: win.location.origin, data: { type: 'SIREVYA_HOME_PREVIEW_CONFIG', config, catalog: { categories: [{ category_id: '1', name: 'Sandbox' }] } } } };
}
for (const args of [{ sandbox: false }, { local: true }, { framed: false }, { search: '' }, { search: '?editor-preview=0' }]) {
  const f = fixture(args); f.handle(f.event); assert.equal(f.get().connectedDraftConfig, null); assert.equal(f.writes.length, 0);
}
for (const change of [e => { e.origin = 'https://evil.example'; }, e => { e.source = {}; }, e => { e.data.type = 'OTHER'; }, e => { e.data.config.version = 2; }, e => { e.data.config.banners = Array(21).fill({}); }, e => { e.data.config.categories = Array(1001).fill({}); }, e => { e.data.config.sections = Array(5).fill({}); }]) {
  const f = fixture(); change(f.event); f.handle(f.event); assert.equal(f.get().connectedDraftConfig, null); assert.equal(f.writes.length, 0);
}
const valid = fixture(); valid.handle(valid.event);
assert.equal(valid.get().connectedDraftConfig, valid.event.data.config);
assert.equal(valid.get().homepageConfig, valid.event.data.config);
assert.equal(valid.get().homepageConfig.categories[0].category_name, 'Sandbox', 'editor preview resolves the real category name by numeric ID');
for (const key of ['bannerMediaSignature', 'bannerCopySignature', 'bannerPresentationSignature', 'bannerIntervalSignature', 'bannerCatalogSignature', 'categorySignature', 'sectionSignature']) {
  assert.equal(valid.get()[key], null, `${key} is invalidated so the connected draft rerenders`);
}
assert.equal(valid.get().activeBannerId, '');
assert.deepEqual(valid.writes, ['render']);
assert.match(valid.nodes.get('homepageConnectedDraftNotice').textContent, /todavía no está guardado en Sandbox/);
valid.handle(valid.event); assert.equal(valid.nodes.size, 1, 'one persistent draft notice');
assert.doesNotMatch(messageFunction, /localStorage|\.rpc\(|fetch\(|\.from\(/, 'draft receiver is memory-only');

let finishRpc;
const rpcPromise = new Promise(resolve => { finishRpc = resolve; });
const raceMetrics = { renders: 0, hides: 0, rpcCalls: 0 };
const raceFixture = vm.runInNewContext(`(async () => {
  let connectedDraftConfig = null, homepageConfig = null;
  let configPromise = null;
  ${loadFunction}
  const pending = loadHomepageConfig();
  connectedDraftConfig = { version: 1, banners: [], categories: [{ category_id: '1', display_name: 'Catálogo' }], sections: [] };
  homepageConfig = { version: 1, banners: [], categories: [{ category_id: '1', display_name: 'Catálogo', category_name: 'Sandbox' }], sections: [] };
  finishRpc({ data: null, error: new Error('read failed') });
  await pending;
  return { connectedDraftConfig, homepageConfig };
})()`, {
  isLocalHomepagePreview: () => false,
  isSandboxStorefrontPage: () => true,
  sb: { rpc() { raceMetrics.rpcCalls += 1; return rpcPromise; } },
  finishRpc,
  normalizeConfig: value => value,
  renderHomepage() { raceMetrics.renders += 1; }, hideHomepage() { raceMetrics.hides += 1; }
});
finishRpc({ data: null, error: new Error('simulated read failure after the draft arrived') });
const raceResult = await raceFixture;
assert.ok(raceResult.homepageConfig, 'a network failure after the message keeps the connected draft in memory');
assert.equal(raceResult.homepageConfig.categories[0].category_name, 'Sandbox', 'a pending RPC failure preserves real category enrichment already applied');
assert.equal(raceMetrics.hides, 0, 'RPC failure cannot hide a received unsaved draft');
assert.equal(raceMetrics.rpcCalls, 1, 'only the read already in flight is observed');

const config = { banners: [{ id: 'banner-a' }], presentation: { 'banner-a': { desktop: { aspect_ratio: 'wide', object_fit: 'contain', object_position: '0% 100%' }, mobile: { aspect_ratio: 'tall', object_fit: 'cover', object_position: '100% 0%' } } } };
const css = {};
const apply = vm.runInNewContext(`(() => { ${presentationFunction}; return applyBannerPresentation; })()`, {
  homepageConfig: config, activeSlideIndex: 0, node: id => id === 'homepageSlider' ? { style: { setProperty: (key, value) => { css[key] = value; } } } : null
});
apply();
assert.equal(css['--home-desktop-ratio'], '21 / 9');
assert.equal(css['--home-mobile-ratio'], '9 / 16');
assert.equal(css['--home-desktop-fit'], 'contain');
assert.equal(css['--home-mobile-position'], '100% 0%');
config.presentation['banner-a'] = { desktop: { aspect_ratio: 'url(evil)', object_fit: 'stretch', object_position: '101% 50%' }, mobile: { aspect_ratio: 'bad', object_fit: 'bad', object_position: '50%; color:red' } };
apply();
assert.equal(css['--home-desktop-ratio'], '21 / 9');
assert.equal(css['--home-mobile-ratio'], '4 / 5');
assert.equal(css['--home-desktop-fit'], 'cover');
assert.equal(css['--home-mobile-position'], '50% 50%');
const normalize = vm.runInNewContext(`(() => { ${normalizeFunction}; return normalizeConfig; })()`, {
  SECTION_KEYS: new Set(['best_sellers', 'promotions', 'special_offers']), LINK_TYPES: new Set(['catalog']), sortRows: rows => rows
});
assert.equal(normalize({ version: 1, slide_interval_ms: 7000, banners: [], categories: [], sections: [], presentation: config.presentation }).presentation, config.presentation);
assert.equal(normalize({ version: 999, banners: [], categories: [], sections: [] }), null);
assert.match(source, /const duration = 1900/,
  'The Sandbox hero crossfades slowly between slides.');
console.log('PASS storefront_homepage_connected_renderer_regression: parent/same-origin/iframe/query guards, bounded memory-only draft, unsaved notice, independent desktop/mobile ratios/fit/focus, and CSS sanitization.');
