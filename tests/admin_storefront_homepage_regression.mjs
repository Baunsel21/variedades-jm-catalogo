import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const editorPath = path.join(repoRoot, 'storefront-homepage-admin.js');
const editor = await readFile(editorPath, 'utf8');
const sandboxAdminPath = path.join(repoRoot, 'sandbox/admin.sandbox-test.html');
const sandboxAdmin = existsSync(sandboxAdminPath) ? await readFile(sandboxAdminPath, 'utf8') : null;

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

function extractAsyncFunction(source, name) {
  const start = source.indexOf(`async function ${name}(`);
  assert.notEqual(start, -1, `Missing async function ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.fail(`Unclosed async function ${name}`);
}

// Parse the standalone implementation without executing its browser integrations.
new vm.Script(editor, { filename: 'storefront-homepage-admin.js' });

const layoutPreviewNode = (tagName, text = '') => ({
  tagName,
  textContent: String(text),
  className: '',
  children: [],
  append(...nodes) { this.children.push(...nodes); },
});
const layoutPreviewState = {
  data: {
    banners: [],
    categories: [],
    sections: ['best_sellers', 'promotions', 'favorites', 'special_offers'].map((key, sort_order) => ({
      key, title: ({ best_sellers: 'Más vendidos', promotions: 'Promociones', favorites: 'Favoritos', special_offers: 'Ofertas especiales' })[key],
      active: false, sort_order, product_ids: []
    }))
  }
};
const renderPreviewLayoutMap = vm.runInNewContext(
  `(${extractFunction(editor, 'renderPreviewLayoutMap')})`,
  {
    element: layoutPreviewNode,
    state: layoutPreviewState,
    SECTION_LABELS: { best_sellers: 'Más vendidos', promotions: 'Promociones', special_offers: 'Ofertas especiales' },
    VISIBLE_SECTION_KEYS: ['best_sellers', 'promotions', 'special_offers']
  }
);
const layoutPreviewRoot = layoutPreviewNode('div');
renderPreviewLayoutMap(layoutPreviewRoot);
function flattenPreviewText(node) {
  return [node.textContent, ...node.children.map(flattenPreviewText)].filter(Boolean).join(' ');
}
const layoutPreviewText = flattenPreviewText(layoutPreviewRoot);
assert.match(layoutPreviewText, /Mapa visual de la portada · DEMO/, 'the local editor preview must show the complete homepage layout guide');
assert.match(layoutPreviewText, /Imagen para escritorio y móvil/, 'the guide must reserve a responsive Hero slot');
assert.match(layoutPreviewText, /Categorías destacadas/, 'the guide must show the featured categories area');
assert.doesNotMatch(layoutPreviewText, /Favoritos/, 'the removed Favorites section must not appear in the admin layout guide');
for (const label of ['Más vendidos', 'Promociones', 'Ofertas especiales']) {
  assert.ok(layoutPreviewText.includes(label), `the guide must include the ${label} section`);
}
assert.match(layoutPreviewText, /Los bloques de ejemplo no se publican/, 'the guide must clearly identify placeholders as non-published demo content');
assert.doesNotMatch(layoutPreviewText, /Producto Sandbox A|Producto Sandbox B|SBX-WOMPI-001|SBX-WOMPI-002/, 'the guide must never use Sandbox test products as homepage content');

const isCategoryId = vm.runInNewContext(`(${extractFunction(editor, 'isCategoryId')})`, {
  CATEGORY_ID_PATTERN: /^(0|[1-9][0-9]{0,18})$/,
  MAX_CATEGORY_ID: '9223372036854775807'
});
assert.equal(isCategoryId('101'), true, 'PostgreSQL bigint category IDs must be accepted');
assert.equal(isCategoryId('9223372036854775807'), true, 'the maximum PostgreSQL bigint category ID must be accepted');
assert.equal(isCategoryId('9223372036854775808'), false, 'category IDs must not overflow PostgreSQL bigint');
assert.equal(isCategoryId('0101'), false, 'non-canonical decimal IDs must be rejected');
assert.equal(isCategoryId('11111111-1111-4111-8111-111111111111'), false, 'category IDs must not be treated as product UUIDs');

const homepageProducts = [
  { id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', code: 'SBX-WOMPI-001', name: 'Producto Sandbox A' },
  { id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002', code: 'SBX-WOMPI-002', name: 'Producto Sandbox B' },
  { id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003', code: 'TEST-CODE-003', name: 'Producto   Sandbox   A' },
  { id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000004', code: 'TEST-CODE-004', name: 'Producto Sandbox B colección comercial' },
  { id: '11111111-1111-4111-8111-111111111111', code: 'SKU-REAL-001', name: 'Producto comercial real' }
];
const isCommercialHomepageProduct = vm.runInNewContext(`(${extractFunction(editor, 'isCommercialHomepageProduct')})`, {
  NON_COMMERCIAL_PRODUCT_CODES: new Set(['SBX-WOMPI-001', 'SBX-WOMPI-002']),
  NON_COMMERCIAL_PRODUCT_NAMES: new Set(['producto sandbox a', 'producto sandbox b'])
});
const isNonCommercialHomepageProductId = vm.runInNewContext(`(${extractFunction(editor, 'isNonCommercialHomepageProductId')})`, {
  productos: homepageProducts,
  isCommercialHomepageProduct
});
const editorProductOptions = vm.runInNewContext(`(${extractFunction(editor, 'productOptions')})`, {
  productos: homepageProducts,
  isUuid: value => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || '')),
  isCommercialHomepageProduct
});
assert.deepEqual(JSON.parse(JSON.stringify(editorProductOptions().map(row => row.id))), [homepageProducts[3].id, homepageProducts[4].id],
  'the editor selector must omit exact normalized Wompi Sandbox names/codes while retaining similar commercial catalog products');

const requiredFields = [
  'version', 'slide_interval_ms', 'banners', 'categories', 'sections',
  'id', 'title', 'subtitle', 'image_url', 'mobile_image_url', 'media_type', 'video_url', 'alt_text', 'button_label',
  'link_type', 'link_product_id', 'link_category_id', 'link_section_key', 'external_url', 'sort_order', 'active',
  'category_id', 'display_name', 'is_featured', 'key', 'product_limit', 'show_view_more', 'layout', 'product_ids'
];
for (const field of requiredFields) assert.ok(editor.includes(field), `Missing homepage config field: ${field}`);
for (const type of ['none', 'catalog', 'product', 'category', 'section', 'url']) assert.ok(editor.includes(`'${type}'`), `Missing link target type: ${type}`);
assert.match(editor, /image_url: String\(row\?\.image_url\s*\|\|\s*''\)/);
assert.match(editor, /mobile_image_url: String\(row\?\.mobile_image_url\s*\|\|\s*''\)/);
assert.match(editor, /function makeSlideIntervalSelect\(value, parent\)/);
assert.match(editor, /Duración de cada diapositiva/);
assert.match(editor, /slide_interval_ms: normalizeSlideInterval\(config\.slide_interval_ms\)/);
assert.match(editor, /slide_interval_ms: saveSlideInterval\(state\.data\.slide_interval_ms\)/);
assert.match(editor, /state\.data\[field\] = value/);

const intervalOptions = [5000, 7000, 10000];
const normalizeSlideInterval = vm.runInNewContext(`(${extractFunction(editor, 'normalizeSlideInterval')})`, {
  SLIDE_INTERVAL_OPTIONS: intervalOptions
});
const saveSlideInterval = vm.runInNewContext(`(${extractFunction(editor, 'saveSlideInterval')})`, {
  SLIDE_INTERVAL_OPTIONS: intervalOptions
});
const sectionKeys = ['best_sellers', 'promotions', 'favorites', 'special_offers'];
const normalizeContext = {
  SECTION_KEYS: sectionKeys,
  VISIBLE_SECTION_KEYS: ['best_sellers', 'promotions', 'special_offers'],
  LINK_TYPES: ['none', 'catalog', 'product', 'category', 'section', 'url'],
  SLIDE_INTERVAL_OPTIONS: intervalOptions,
  unwrapRpcData: value => value,
  normalizeSlideInterval,
  isUuid: () => false,
  clampInteger: (value, min, max, fallback) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.trunc(number))) : fallback;
  },
  crypto: { randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }
};
const normalizeConfig = vm.runInNewContext(`(${extractFunction(editor, 'normalizeConfig')})`, normalizeContext);
const safeHttpsUrl = vm.runInNewContext(`(${extractFunction(editor, 'safeHttpsUrl')})`, { URL });
const safeVideoUrl = vm.runInNewContext(`(${extractFunction(editor, 'safeVideoUrl')})`, { URL, safeHttpsUrl });
assert.equal(safeVideoUrl('https://media.example.test/hero.mp4'), 'https://media.example.test/hero.mp4');
assert.equal(safeVideoUrl('https://media.example.test/hero.webm'), 'https://media.example.test/hero.webm');
assert.equal(safeVideoUrl('http://media.example.test/hero.mp4'), '');
assert.equal(safeVideoUrl('https://user:pass@media.example.test/hero.mp4'), '');
assert.equal(safeVideoUrl('https://media.example.test/hero.m3u8'), '');
assert.equal(safeVideoUrl('https://media.example.test/hero.mp4?token=private'), '');
assert.equal(safeVideoUrl('https://media.example.test/hero.mp4#fragment'), '');
assert.match(editor, /makeInput\('Texto del botón',[^\n]+maxLength: 40/);
assert.match(editor, /makeInput\('Texto alternativo',[^\n]+maxLength: 200/);
assert.match(editor, /makeInput\('Nombre visible',[^\n]+maxLength: 80/);
assert.match(editor, /makeInput\('Título visible',[^\n]+maxLength: 80/);
const payloadState = {
  loaded: true,
  migrationReady: true,
  data: null,
  products: editorProductOptions()
};
const buildPayload = vm.runInNewContext(`(${extractFunction(editor, 'buildPayload')})`, {
  state: payloadState,
  LINK_TYPES: ['none', 'catalog', 'product', 'category', 'section', 'url'],
  SECTION_KEYS: sectionKeys,
  VISIBLE_SECTION_KEYS: ['best_sellers', 'promotions', 'special_offers'],
  productos: homepageProducts,
  isNonCommercialHomepageProductId,
  SECTION_LABELS: { best_sellers: 'Más vendidos', promotions: 'Promociones', special_offers: 'Ofertas especiales' },
  isUuid: value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(value || '')),
  isCategoryId,
  safeHttpsUrl,
  safeVideoUrl,
  saveSlideInterval,
  clampInteger: normalizeContext.clampInteger,
  crypto: { randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }
});
const validHomepagePayload = {
  version: 1,
  slide_interval_ms: 7000,
  banners: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', title: 'Banner Sandbox', subtitle: '', image_url: 'https://media.example.test/banner.webp', mobile_image_url: '', media_type: 'image', video_url: '', alt_text: 'Banner principal', button_label: 'Ver catálogo', link_type: 'none', link_product_id: null, link_category_id: null, link_section_key: null, external_url: '', sort_order: 0, active: false }],
  categories: [{ category_id: '101', display_name: 'Sandbox', image_url: 'https://media.example.test/category.webp', alt_text: 'Categoría Sandbox', is_featured: false, sort_order: 0, active: false }],
  sections: sectionKeys.map((key, sort_order) => ({ key, title: key, active: false, product_limit: 8, show_view_more: true, sort_order, layout: 'rail', product_ids: [] }))
};
function buildPayloadFor(config) {
  payloadState.data = JSON.parse(JSON.stringify(config));
  return buildPayload();
}
assert.equal(buildPayloadFor(validHomepagePayload).banners[0].active, false, 'valid inactive banners remain saveable');
assert.equal(buildPayloadFor(validHomepagePayload).categories[0].active, false, 'valid inactive category tiles remain saveable');
assert.throws(() => buildPayloadFor({ ...validHomepagePayload, sections: validHomepagePayload.sections.map((section, index) => index ? section : { ...section, product_ids: [homepageProducts[0].id] }) }), /productos Wompi de prueba/i,
  'the editor must reject an already-loaded config that tries to save a test SKU as editorial content');
assert.throws(() => buildPayloadFor({ ...validHomepagePayload, banners: [{ ...validHomepagePayload.banners[0], link_type: 'product', link_product_id: homepageProducts[1].id }] }), /producto de prueba del banner/i,
  'a banner cannot link commercially to a Wompi test product');
assert.equal(buildPayloadFor({ ...validHomepagePayload, banners: [{ ...validHomepagePayload.banners[0], image_url: 'HTTPS://MEDIA.EXAMPLE.TEST/banner.webp' }] }).banners[0].image_url, 'https://media.example.test/banner.webp', 'safe URLs are normalized to the lowercase HTTPS form accepted by SQL');
assert.throws(() => buildPayloadFor({ ...validHomepagePayload, banners: [{ ...validHomepagePayload.banners[0], title: '' }] }), /título de 1–120/i, 'inactive blank banners must fail before calling the save RPC');
assert.throws(() => buildPayloadFor({ ...validHomepagePayload, banners: [{ ...validHomepagePayload.banners[0], image_url: '' }] }), /imagen principal o el poster/i, 'every banner requires a valid image/poster URL');
assert.throws(() => buildPayloadFor({ ...validHomepagePayload, banners: [{ ...validHomepagePayload.banners[0], alt_text: '' }] }), /texto alternativo del banner/i, 'every banner requires accessible alt text');
assert.throws(() => buildPayloadFor({ ...validHomepagePayload, banners: [{ ...validHomepagePayload.banners[0], button_label: 'x'.repeat(41) }] }), /no puede superar 40/i, 'button labels cannot exceed the database limit');
assert.throws(() => buildPayloadFor({ ...validHomepagePayload, categories: [{ ...validHomepagePayload.categories[0], image_url: '' }] }), /imagen de la categoría/i, 'every category tile requires an HTTPS image URL');
assert.throws(() => buildPayloadFor({ ...validHomepagePayload, categories: [{ ...validHomepagePayload.categories[0], alt_text: '' }] }), /texto alternativo de la categoría/i, 'every category tile requires accessible alt text');
assert.throws(() => buildPayloadFor({ ...validHomepagePayload, categories: [{ ...validHomepagePayload.categories[0], display_name: 'x'.repeat(81) }] }), /nombre visible.*1 y 80/i, 'category names cannot exceed the database limit');
assert.throws(() => buildPayloadFor({ ...validHomepagePayload, sections: validHomepagePayload.sections.map((section, index) => index ? section : { ...section, title: 'x'.repeat(81) }) }), /título de la sección.*1 y 80/i, 'section titles cannot exceed the database limit');
class TestHomepageVideoFile {
  constructor(parts, name, options = {}) {
    this._bytes = new Uint8Array(parts[0]);
    this.name = name;
    this.type = options.type || '';
    this.lastModified = options.lastModified || 1;
    this.size = this._bytes.byteLength;
  }
  async arrayBuffer() { return this._bytes.slice().buffer; }
  slice(start = 0, end = this.size) {
    const bytes = this._bytes.slice(start, end);
    return { arrayBuffer: async () => bytes.slice().buffer };
  }
}
const videoFunctions = await vm.runInNewContext(`(async () => {
  ${extractAsyncFunction(editor, 'readHomepageVideoFileBytes')}
  ${extractAsyncFunction(editor, 'snapshotHomepageVideoFile')}
  ${extractAsyncFunction(editor, 'videoFileDetails')}
  return videoFileDetails;
})()`, {
  MAX_VIDEO_BYTES: 20 * 1024 * 1024,
  ArrayBuffer, Uint8Array, File: TestHomepageVideoFile, Date, Response, ReadableStream
});
const mp4Bytes = Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0, 1, 2, 3, 4]);
const webmBytes = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4]);
const mp4File = (bytes = mp4Bytes, type = 'video/mp4') => ({
  name: 'hero.mp4', type, size: bytes.length,
  arrayBuffer: async () => bytes.slice().buffer,
  slice: (start = 0, end = bytes.length) => ({ arrayBuffer: async () => bytes.slice(start, end).buffer })
});
const webmFile = (bytes = webmBytes, type = 'video/webm') => ({
  name: 'hero.webm', type, size: bytes.length,
  arrayBuffer: async () => bytes.slice().buffer,
  slice: (start = 0, end = bytes.length) => ({ arrayBuffer: async () => bytes.slice(start, end).buffer })
});
const mp4Details = await videoFunctions(mp4File());
const webmDetails = await videoFunctions(webmFile());
assert.equal(mp4Details.extension, 'mp4');
assert.equal(mp4Details.mimeType, 'video/mp4');
assert.equal(mp4Details.file.type, 'video/mp4');
assert.equal(mp4Details.file.size, mp4Bytes.length);
assert.deepEqual([...mp4Details.file._bytes], [...mp4Bytes], 'video upload must use a stable full-byte snapshot');
assert.equal(webmDetails.extension, 'webm');
assert.equal(webmDetails.mimeType, 'video/webm');
assert.equal(webmDetails.file.type, 'video/webm');
assert.deepEqual([...webmDetails.file._bytes], [...webmBytes]);
await assert.rejects(videoFunctions({ ...mp4File(), size: 20 * 1024 * 1024 + 1 }), /20 MiB/);
await assert.rejects(videoFunctions(mp4File(mp4Bytes, 'video/webm')), /MIME/);
const fakeVideoBytes = new Uint8Array(16);
await assert.rejects(videoFunctions({
  name: 'fake.mp4', type: 'video/mp4', size: fakeVideoBytes.length,
  arrayBuffer: async () => fakeVideoBytes.slice().buffer,
  slice: (start = 0, end = fakeVideoBytes.length) => ({ arrayBuffer: async () => fakeVideoBytes.slice(start, end).buffer })
}), /firma del archivo/);

// Android-like provider: arrayBuffer rejects, but Blob.slice provides a complete source.
const sliceOnlyVideo = {
  name: 'mobile.mp4', type: 'video/mp4', size: mp4Bytes.length,
  arrayBuffer: async () => { throw new Error('temporary provider read failure'); },
  slice: (start = 0, end = mp4Bytes.length) => ({ arrayBuffer: async () => mp4Bytes.slice(start, end).buffer })
};
const recoveredVideo = await videoFunctions(sliceOnlyVideo);
assert.deepEqual([...recoveredVideo.file._bytes], [...mp4Bytes],
  'a video provider with a broken arrayBuffer must be recovered through Blob.slice');

const streamOnlyVideo = {
  name: 'stream.mp4', type: 'application/octet-stream', size: mp4Bytes.length,
  stream: () => new ReadableStream({
    start(controller) { controller.enqueue(mp4Bytes); controller.close(); }
  })
};
const streamedVideo = await videoFunctions(streamOnlyVideo);
assert.equal(streamedVideo.mimeType, 'video/mp4',
  'a generic Android MIME type can be safely inferred only after MP4 signature verification');
assert.deepEqual([...streamedVideo.file._bytes], [...mp4Bytes],
  'video data must be recoverable from a stream-only provider');


// Do not accept a silently truncated provider even when no fallback can recover it.
const truncatedVideo = {
  name: 'truncated.mp4', type: 'video/mp4', size: 64,
  arrayBuffer: async () => new Uint8Array(12).buffer,
  slice: () => ({ arrayBuffer: async () => new Uint8Array(12).buffer })
};
await assert.rejects(videoFunctions(truncatedVideo), /lectura del video quedó incompleta/i);
const editableState = { data: { slide_interval_ms: 7000 } };
let dirtyUpdates = 0;
const setDataField = vm.runInNewContext(`(${extractFunction(editor, 'setDataField')})`, {
  state: editableState,
  SLIDE_INTERVAL_OPTIONS: intervalOptions,
  markDirty: () => { dirtyUpdates += 1; }
});
for (const [index, interval] of intervalOptions.entries()) {
  const config = {
    version: 1,
    slide_interval_ms: interval,
    banners: [],
    categories: [],
    sections: sectionKeys.map((key, sort_order) => ({ key, title: key, active: false, product_limit: 8, show_view_more: true, sort_order, layout: 'rail', product_ids: [] }))
  };
  assert.equal(normalizeConfig(config).slide_interval_ms, interval, `read must preserve ${interval} ms`);
  assert.equal(setDataField({ dataset: { configField: 'true', field: 'slide_interval_ms' }, value: String(interval) }), true, `editor must accept ${interval} ms`);
  const savedInterval = saveSlideInterval(editableState.data.slide_interval_ms);
  assert.equal(savedInterval, interval, `save must preserve ${interval} ms`);
  assert.equal(normalizeConfig({ ...config, slide_interval_ms: savedInterval }).slide_interval_ms, interval, `reloaded config must preserve ${interval} ms`);
}
assert.equal(dirtyUpdates, intervalOptions.length, 'every accepted slider interval change must mark the editor dirty');
const previousInterval = editableState.data.slide_interval_ms;
assert.equal(setDataField({ dataset: { configField: 'true', field: 'slide_interval_ms' }, value: '8000' }), false, 'unsupported interval must be rejected');
assert.equal(editableState.data.slide_interval_ms, previousInterval, 'unsupported interval must not change config');
assert.throws(() => saveSlideInterval(8000), /5, 7 o 10 segundos/, 'save must reject unsupported interval');
assert.equal(normalizeSlideInterval(8000), 7000, 'invalid remote interval must fail closed to the established default');

const tiedOrderConfig = {
  version: 1,
  slide_interval_ms: 7000,
  banners: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', media_type: 'video', video_url: 'https://media.example.test/hero.mp4' }],
  categories: [],
  sections: sectionKeys.map((key, index) => ({ key, title: key, active: false, product_limit: 8, show_view_more: true, sort_order: [2, 2, 1, 2][index], layout: 'rail', product_ids: [] }))
};
const normalizedOrder = normalizeConfig(tiedOrderConfig);
assert.deepEqual(JSON.parse(JSON.stringify(normalizedOrder.sections.map(({ key, sort_order }) => [key, sort_order]))), [
  ['best_sellers', 0], ['promotions', 1], ['special_offers', 2], ['favorites', 3]
], 'order must be loaded deterministically and normalized to unique contiguous slots');
assert.equal(normalizedOrder.banners[0].media_type, 'video');
assert.equal(normalizedOrder.banners[0].video_url, 'https://media.example.test/hero.mp4');
const moveState = { data: { sections: normalizedOrder.sections } };
let moveDirty = 0;
const reorder = vm.runInNewContext(`(${extractFunction(editor, 'reorder')})`, {
  state: moveState,
  markDirty: () => { moveDirty += 1; },
  renderEditors: () => {},
  clampInteger: (value, min, max, fallback) => Number.isFinite(Number(value)) ? Math.max(min, Math.min(max, Math.trunc(Number(value)))) : fallback
});
reorder('sections', 1, 1);
assert.deepEqual(JSON.parse(JSON.stringify(moveState.data.sections.map(({ key, sort_order }) => [key, sort_order]))), [
  ['best_sellers', 0], ['special_offers', 1], ['promotions', 2], ['favorites', 3]
], 'the arrow control must persist a contiguous order after moving a section');
assert.equal(moveDirty, 1, 'moving a section must mark the editor dirty');
const reorderedPayload = buildPayloadFor({ ...validHomepagePayload, sections: moveState.data.sections });
assert.deepEqual(normalizeConfig(reorderedPayload).sections.map(({ key }) => key), [
  'best_sellers', 'special_offers', 'promotions', 'favorites'
], 'the saved payload must render the persisted order immediately instead of snapping back to canonical key order');
assert.match(editor, /state\.data = persistedConfig/,
  'successful save must render the configuration read back from authenticated Supabase persistence');
assert.match(editor, /product_limit:\s*clampInteger\([^\n]+1,\s*12/);
assert.match(editor, /sort_order:\s*clampInteger\([^\n]+0,\s*99/);
assert.match(editor, /layout:\s*row\.layout\s*===\s*'grid'\s*\?\s*'grid'\s*:\s*'rail'/);

// Exact read/save RPC contract; there are no direct writes to store_settings or any fallback table.
assert.match(editor, /sb\.rpc\('admin_get_homepage_config'\)/);
assert.match(editor, /sb\.rpc\('admin_save_homepage_config',\s*\{\s*p_config:\s*payload\s*\}\)/);
assert.doesNotMatch(editor, /sb\.from\(['"]store_settings['"]\)\s*\.\s*(?:insert|update|upsert|delete)\s*\(/i);
assert.doesNotMatch(editor, /store_settings/i);
assert.match(editor, /RPCs? must independently enforce server-side admin permission/i);

// Image and video file pickers must be disabled unless the same authorized Sandbox session is current.
const imagePickerSource = extractFunction(editor, 'makeFileInput');
const videoPickerSource = extractFunction(editor, 'makeVideoFileInput');
assert.match(imagePickerSource, /const adminContext = currentContext\(\)/);
assert.match(imagePickerSource, /input\.disabled = !sandboxProject \|\| !adminContext \|\| !converterReady/);
assert.match(imagePickerSource, /Inicia sesión y verifica permisos administrativos para cargar imágenes/);
assert.match(videoPickerSource, /input\.disabled = !isSandboxProject\(\) \|\| !currentContext\(\)/);

const guardedLoadConfig = extractAsyncFunction(editor, 'loadConfig');
const guardedSaveConfig = extractAsyncFunction(editor, 'saveConfig');
assert.match(guardedLoadConfig, /if \(state\.uploadKeys\.size > 0\)[\s\S]*?return;/,
  'configuration reload must not race a pending media upload');
assert.match(guardedSaveConfig, /if \(state\.uploadKeys\.size > 0\)[\s\S]*?return;/,
  'public save entry point must reject direct saves while media uploads are pending');

// Public editor entry points must serialize loads, saves and media uploads.
assert.match(guardedLoadConfig, /if \(state\.saving\)[\s\S]*?return;/,
  'a configuration reload must not invalidate an in-flight save');
assert.match(guardedSaveConfig, /if \(state\.saving\)[\s\S]*?return;/,
  'the public save entry point must reject a duplicate save');
assert.match(guardedSaveConfig, /if \(state\.loading\)[\s\S]*?return;/,
  'the public save entry point must not run against a configuration that is still loading');

// A late upload response must never replace a newer manual URL edit.
const canApplyUploadToField = vm.runInNewContext(`(${extractFunction(editor, 'canApplyUploadToField')})`);
const uploadFieldDraft = { image_url: 'https://images.example.test/original.webp', video_url: '' };
const originalImageUrl = uploadFieldDraft.image_url;
assert.equal(canApplyUploadToField(uploadFieldDraft, 'image_url', originalImageUrl), true);
uploadFieldDraft.image_url = 'https://images.example.test/manual-edit.webp';
assert.equal(canApplyUploadToField(uploadFieldDraft, 'image_url', originalImageUrl), false,
  'a late image upload must not overwrite a newer manual URL edit');
const originalVideoUrl = uploadFieldDraft.video_url;
uploadFieldDraft.video_url = 'https://media.example.test/manual-edit.mp4';
assert.equal(canApplyUploadToField(uploadFieldDraft, 'video_url', originalVideoUrl), false,
  'a late video upload must not overwrite a newer manual URL edit');
assert.match(editor, /canApplyUploadToField\(row, field, startingFieldValue\)/);
assert.match(editor, /canApplyUploadToField\(row, 'video_url', startingVideoUrl\)/);

// Sandbox storage must keep the existing WebP path intact and isolate bounded, admin-only video uploads.
assert.match(editor, /const UPLOAD_BUCKET = 'sirevya-sandbox-admin'/);
assert.match(editor, /const VIDEO_UPLOAD_BUCKET = 'sirevya-sandbox-homepage-video'/);
assert.match(editor, /const EXPECTED_PROJECT_REF = 'xfrxvpzmderenmudegqt'/);
assert.match(editor, /const MAX_VIDEO_BYTES = 20 \* 1024 \* 1024/);
assert.match(editor, /host\.split\('\.'\)\[0\]\s*===\s*EXPECTED_PROJECT_REF/);
assert.match(editor, /if\s*\(!isSandboxProject\(\)\)/);
assert.match(editor, /const objectPath = `homepage\/\$\{context\.userId\}\/\$\{crypto\.randomUUID\(\)\}\.webp`/);
assert.match(editor, /sb\.storage\.from\(UPLOAD_BUCKET\)/);
assert.match(editor, /storage\.upload\(objectPath,\s*prepared,\s*\{\s*upsert:\s*false,\s*contentType:\s*'image\/webp'\s*\}\)/);
assert.match(editor, /storage\.getPublicUrl\(objectPath\)/);
assert.match(editor, /window\.prepareProductImageForUpload\(sourceFile\)/);
assert.match(editor, /las imágenes del catálogo son públicas/i);
assert.match(editor, /prepared\.type\s*\|\|\s*''\)\.toLowerCase\(\)\s*!==\s*'image\/webp'/);
assert.match(editor, /const MAX_WEBP_BYTES = 5 \* 1024 \* 1024/);
assert.match(editor, /Number\(prepared\.size\)\s*>\s*MAX_WEBP_BYTES/);
assert.match(editor, /function makeVideoFileInput\(index, rowId\)/);
assert.match(editor, /input\.accept = 'video\/mp4,video\/webm,\.mp4,\.webm'/);
assert.match(editor, /function videoFileDetails\(file\)/);
assert.ok(editor.includes('async function readHomepageVideoFileBytes(file)'), 'video uploads must use a full-file reader with Android-safe fallbacks');
assert.ok(editor.includes('async function snapshotHomepageVideoFile(file, mimeType)'), 'video uploads must snapshot a temporary mobile file before asynchronous storage upload');
assert.ok(editor.includes('const snapshot = await snapshotHomepageVideoFile(file, mimeType)'));
assert.match(editor, /const objectPath = `homepage-video\/\$\{context\.userId\}\/\$\{crypto\.randomUUID\(\)\}\.\$\{details\.extension\}`/);
assert.match(editor, /sb\.storage\.from\(VIDEO_UPLOAD_BUCKET\)/);
assert.ok(editor.includes('storage.upload(objectPath, details.file, {'));
assert.match(editor, /adminSessionAuthorized/);
assert.match(editor, /row\.media_type !== 'video'/);
assert.match(editor, /assertAdminContext\(context\)/);
assert.match(editor, /adminAuthOperationStillCurrent\(userId, authEpoch\)/);
assert.doesNotMatch(editor, /cloudflare|\bR2\b|storage\.remove\s*\(|FOR\s+DELETE\s+TO\s+authenticated/i);
assert.doesNotMatch(editor, /\b(?:sb_secret_[a-z0-9_]+|service_role["'=: ]+[a-z0-9._-]{8,})/i);

// Three customer-visible sections remain editable; the legacy Favorites key is internal and disabled.
for (const key of ['best_sellers', 'promotions', 'special_offers']) {
  assert.ok(editor.includes(`'${key}'`), `Missing independently editable section ${key}`);
}
assert.match(editor, /active: key !== 'favorites' && row\.active === true/);
assert.match(editor, /VISIBLE_SECTION_KEYS\.includes\(row\.key\)/);
assert.doesNotMatch(editor, /favorites:\s*['"]Favoritos['"]/);
assert.match(editor, /section-add-product/);
assert.match(editor, /move-product/);
assert.match(editor, /remove-product/);
assert.match(editor, /product_ids\.push\(id\)/);
assert.match(editor, /show_view_more/);
assert.match(editor, /product_limit/);
assert.match(editor, /row\.sort_order\s*=\s*collection === 'sections'/);
assert.match(editor, /button\('↑', 'move-item', \{ collection: 'sections'/);
assert.match(editor, /button\('↓', 'move-item', \{ collection: 'sections'/);
assert.doesNotMatch(extractFunction(editor, 'renderSection'), /makeInput\('Orden/,
  'section order is controlled by arrows rather than duplicateable numeric order inputs');
assert.match(editor, /media_type: mediaType/);
assert.match(editor, /video_url: videoUrl/);
assert.match(editor, /readVideoPreview\(row\.video_url, row\.image_url/);

const previewProducts = [
  { id: 'product-real', name: 'Producto real Sandbox', image_url: 'products/real.webp', image_paths: ['products/gallery-one.webp'], sale_price: 25700 },
  { id: 'product-no-media', name: 'Producto sin imagen o precio', image_url: '', sale_price: null },
  { id: 'product-invalid', name: 'Producto con datos inválidos', image_url: 'http://images.example.test/item.jpg', sale_price: -1 },
  { id: 'product-sandbox-b', code: 'SBX-WOMPI-002', name: 'Producto Sandbox B', image_url: 'https://images.example.test/test.webp', sale_price: 1000 }
];
const productPreviewData = vm.runInNewContext(`(${extractFunction(editor, 'productPreviewData')})`, {
  state: { productGalleryByProduct: new Map() },
  productos: previewProducts,
  isCommercialHomepageProduct,
  getImageUrl: value => value === 'products/real.webp' ? 'https://images.example.test/products/real.webp' : value,
  productImages: product => product.image_paths?.map(path => path === 'products/gallery-one.webp' ? 'https://images.example.test/gallery-one.webp' : path) || [],
  productPromotionPrice: product => product.id === 'product-real' ? 19900 : null,
  saleAvailableQuantity: product => product.id === 'product-real' ? 4 : product.id === 'product-no-media' ? 0 : Number.NaN,
  productStockTotal: product => product.id === 'product-real' ? 99 : product.id === 'product-no-media' ? 8 : 7,
  safeHttpsUrl
});
assert.deepEqual(JSON.parse(JSON.stringify(productPreviewData('product-real'))), {
  name: 'Producto real Sandbox', imageUrl: 'https://images.example.test/gallery-one.webp', salePrice: 25700, promoPrice: 19900, stock: 4
}, 'homepage preview must read the real catalog photo and sale price');
assert.deepEqual(JSON.parse(JSON.stringify(productPreviewData('product-no-media'))), {
  name: 'Producto sin imagen o precio', imageUrl: '', salePrice: null, promoPrice: null, stock: 0
}, 'missing photo and price must remain missing rather than being invented');
assert.deepEqual(JSON.parse(JSON.stringify(productPreviewData('product-invalid'))), {
  name: 'Producto con datos inválidos', imageUrl: '', salePrice: null, promoPrice: null, stock: null
}, 'unsafe image URLs and negative sale prices must fail closed');
assert.deepEqual(JSON.parse(JSON.stringify(productPreviewData('product-sandbox-b'))), {
  name: 'Producto de prueba Sandbox (excluido del contenido comercial)', imageUrl: '', salePrice: null, promoPrice: null, stock: null
}, 'the local preview must not disclose a test SKU as commercial product content');
const productPreviewSource = extractFunction(editor, 'productPreviewData');
assert.ok(productPreviewSource.indexOf("typeof saleAvailableQuantity") < productPreviewSource.indexOf("typeof productStockTotal"),
  'homepage editor preview must prefer the admin availability helper that accounts for reservations');
assert.match(productPreviewSource, /productPromotionPrice\(product\)/);
assert.ok(productPreviewSource.indexOf("typeof saleAvailableQuantity") < productPreviewSource.indexOf("typeof productStockTotal"),
  'homepage editor preview must prefer the admin availability helper that accounts for reservations');
const fallbackProductPreviewData = vm.runInNewContext(`(${extractFunction(editor, 'productPreviewData')})`, {
  state: { productGalleryByProduct: new Map() },
  productos: previewProducts,
  isCommercialHomepageProduct,
  getImageUrl: () => '',
  productImages: () => [],
  productPromotionPrice: () => null,
  productStockTotal: product => product.id === 'product-real' ? 6 : 0,
  safeHttpsUrl
});
assert.equal(fallbackProductPreviewData('product-real').stock, 6,
  'public stock helper remains a fallback only when the admin availability helper is unavailable');

assert.deepEqual(JSON.parse(JSON.stringify(productPreviewData('product-removed'))), {
  name: 'Producto no disponible en el catálogo', imageUrl: '', salePrice: null, promoPrice: null, stock: null
}, 'stale IDs must not be presented as a valid catalog product');
// Product preview gallery is loaded once in batches from the optional, read-only product_images table.
assert.match(editor, /async function loadProductGalleryForPreview\(context\)/);
assert.match(editor, /\.from\('product_images'\)[\s\S]*?\.in\('product_id', batch\)/);
assert.match(editor, /state\.productGalleryByProduct/);
assert.match(editor, /state\.productGalleryContextKey !== context\.key/);
const galleryLoaderSource = extractAsyncFunction(editor, 'loadProductGalleryForPreview');
const galleryLoaderState = {
  data: { sections: [{ product_ids: ['11111111-1111-4111-8111-111111111111'] }] },
  preview: true, contextKey: 'admin:epoch-1', operation: 7,
  productGalleryByProduct: new Map(), productGalleryLoadedIds: new Set(),
  productGalleryContextKey: 'admin:epoch-1', productGalleryLoadPromise: null, productGalleryNote: ''
};
let galleryQueryCount = 0;
const galleryContext = { key: 'admin:epoch-1', isCurrent: () => true };
const galleryLoader = vm.runInNewContext(`(${galleryLoaderSource})`, {
  state: galleryLoaderState,
  sb: { from: table => ({
    select: columns => ({
      in: (column, ids) => ({
        order: (field, options) => ({
          range: async (start, end) => {
            galleryQueryCount += 1;
            return { data: [{ product_id: ids[0], image_path: 'products/11111111-1111-4111-8111-111111111111/gallery/one.webp', sort_order: 0 }], error: null };
          }
        })
      })
    })
  }) },
  isSandboxProject: () => true,
  assertAdminContext: async () => {},
  isUuid: value => /^[0-9a-f-]{36}$/i.test(String(value)),
  isOptionalProductGalleryTableMissing: () => false
});
const galleryLoaded = await galleryLoader(galleryContext);
assert.equal(galleryLoaded, true);
assert.deepEqual(JSON.parse(JSON.stringify([...galleryLoaderState.productGalleryByProduct.entries()])), [
  ['11111111-1111-4111-8111-111111111111', ['products/11111111-1111-4111-8111-111111111111/gallery/one.webp']]
]);
assert.equal(galleryLoaderState.productGalleryLoadedIds.has('11111111-1111-4111-8111-111111111111'), true);
assert.equal(galleryQueryCount, 1, 'selected product gallery references are fetched with one batched query');

const previewSource = extractFunction(editor, 'renderPreview');
assert.match(previewSource, /productPreviewData\(id\)/);
assert.match(previewSource, /image\.src = data\.imageUrl/);
assert.match(previewSource, /data\.promoPrice !== null/);
assert.match(previewSource, /data\.stock === null/);
assert.match(previewSource, /data\.stock > 0/);
assert.match(previewSource, /Agotado: no aparecerá en la portada pública/);
assert.match(productPreviewSource, /productPromotionPrice\(product\)/);
assert.match(productPreviewSource, /productImages\(product\)/);
assert.match(previewSource, /regularPrice\.className = 'commercialOldPrice'/);
assert.match(previewSource, /promotionalPrice\.className = 'commercialPromoPrice'/);
assert.match(previewSource, /formatPrice\(data\.salePrice\)/);
assert.match(previewSource, /Sin fotografía configurada/);
assert.match(previewSource, /Precio no configurado/);
assert.match(extractFunction(editor, 'sectionsHelp'), /Promociones de un producto con otro/);
assert.match(extractFunction(editor, 'sectionsHelp'), /seleccionar productos aquí no crea una oferta con descuento/);
assert.match(extractFunction(editor, 'sectionsHelp'), /SBX-WOMPI-001 y SBX-WOMPI-002 quedan excluidos/);

class PreviewNode {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.style = {};
    this.className = '';
    this.attributes = {};
    this.listeners = {};
    this._textContent = '';
  }
  set textContent(value) { this._textContent = String(value ?? ''); this.children = []; }
  get textContent() { return this._textContent + this.children.map(child => child.textContent).join(''); }
  get lastElementChild() { return this.children.at(-1) || null; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this._textContent = ''; this.children = []; this.append(...children); }
  addEventListener(type, listener) { this.listeners[type] = listener; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
}
const previewElement = (tag, text = '') => {
  const node = new PreviewNode(tag);
  if (text !== '') node.textContent = String(text);
  return node;
};
const readImagePreviewForTest = vm.runInNewContext(`(${extractFunction(editor, 'readImagePreview')})`, {
  safeHttpsUrl, element: previewElement
});
const readResponsiveImagePreviewForTest = vm.runInNewContext(`(${extractFunction(editor, 'readResponsiveImagePreview')})`, {
  safeHttpsUrl, readImagePreview: readImagePreviewForTest, element: previewElement
});
const renderedPreview = previewElement('div');
const previewRenderer = vm.runInNewContext(`(${previewSource})`, {
  shell: { preview: renderedPreview },
  state: { data: {
    banners: [
      { active: true, title: 'Hero responsive', subtitle: '', image_url: 'https://images.example.test/desktop.webp', mobile_image_url: 'https://images.example.test/mobile.webp', media_type: 'image', alt_text: 'Banner adaptable', button_label: '', link_type: 'none', sort_order: 0 },
      { active: true, title: 'Hero desktop', subtitle: '', image_url: 'https://images.example.test/desktop-fallback.webp', mobile_image_url: '', media_type: 'image', alt_text: 'Banner de escritorio', button_label: '', link_type: 'none', sort_order: 1 }
    ], categories: [],
    sections: [{ key: 'best_sellers', title: 'Más vendidos', active: true, sort_order: 0, layout: 'grid', product_limit: 3,
      product_ids: ['product-real', 'product-no-media', 'product-removed'], show_view_more: true }]
  } },
  injectPreviewStyles: () => {},
  renderPreviewLayoutMap: () => {},
  sortByConfiguredOrder: vm.runInNewContext(`(${extractFunction(editor, 'sortByConfiguredOrder')})`),
  element: previewElement,
  readResponsiveImagePreview: readResponsiveImagePreviewForTest,
  emptyMessage: text => { const node = previewElement('p', text); node.className = 'homepage-admin-empty'; return node; },
  productPreviewData,
  VISIBLE_SECTION_KEYS: ['best_sellers', 'promotions', 'special_offers'],
  SECTION_LABELS: { best_sellers: 'Más vendidos' },
  LINK_LABELS: { none: 'Sin enlace' },
  money: value => `COP ${value}`
});
previewRenderer();
const bannerPicture = findPreviewNodes(renderedPreview, node => node.tagName === 'picture')[0];
assert.ok(bannerPicture, 'an active banner with a mobile image must render through picture');
const responsiveSource = findPreviewNodes(bannerPicture, node => node.tagName === 'source')[0];
const responsiveImage = findPreviewNodes(bannerPicture, node => node.tagName === 'img')[0];
assert.equal(responsiveSource?.attributes.media, '(max-width: 780px)');
assert.equal(responsiveSource?.attributes.srcset, 'https://images.example.test/mobile.webp',
  'the mobile banner URL must be selected by the responsive source');
assert.equal(responsiveImage?.src, 'https://images.example.test/desktop.webp',
  'the img element must retain the desktop URL as its fallback');
const desktopOnlyBanner = findPreviewNodes(renderedPreview, node => node.tagName === 'img' && node.src === 'https://images.example.test/desktop-fallback.webp')[0];
assert.ok(desktopOnlyBanner, 'a banner without a mobile image must keep its desktop image fallback');
function findPreviewNodes(node, predicate, matches = []) {
  if (predicate(node)) matches.push(node);
  for (const child of node.children) findPreviewNodes(child, predicate, matches);
  return matches;
}
const renderedProductCards = findPreviewNodes(renderedPreview, node => node.className === 'homepage-admin-preview-product');
assert.equal(renderedProductCards.length, 3, 'local preview must render the selected products');
assert.equal(findPreviewNodes(renderedProductCards[0], node => node.tagName === 'img')[0]?.src,
  'https://images.example.test/gallery-one.webp', 'local preview card must prefer the first valid gallery photo used by the public catalog');
assert.match(renderedProductCards[0].textContent, /Producto real Sandbox.*COP 25700/,
  'local preview card must render the real product name and price');
assert.match(renderedProductCards[1].textContent, /Sin fotografía configurada.*Precio no configurado/,
  'local preview must explain missing catalog photo and price');
assert.match(renderedProductCards[2].textContent, /Producto no disponible en el catálogo.*Precio no configurado/,
  'local preview must not display a stale product ID as valid content');
assert.match(renderedProductCards[0].textContent, /Disponible para la portada pública/);
assert.match(renderedProductCards[1].textContent, /Agotado: no aparecerá en la portada pública/);
assert.match(renderedProductCards[2].textContent, /Existencias no verificadas/);

// Existing categories are read-only selection sources; duplicate category tiles are rejected.
assert.match(editor, /sb\.from\('categories'\)\.select\('id,name'\)/);
assert.match(editor, /filter\(row => isCategoryId\(row\?\.id\)/);
assert.match(editor, /state\.categories\.filter\(row => isCategoryId\(row\.id\)/);
assert.match(editor, /type === 'category' && !isCategoryId\(row\.link_category_id\)/);
assert.match(editor, /if \(!isCategoryId\(id\) \|\| seenCategories\.has\(id\)\)/);
assert.match(editor, /state\.data\.categories\.some\(item => String\(item\.category_id\) === id\)/);
assert.match(editor, /category_id:\s*id/);
assert.match(editor, /display_name:/);
assert.match(editor, /is_featured:/);

// Local preview, lazy view navigation, accessible status and fail-closed save/load behavior.
assert.match(editor, /if \(id === 'homepage'\)[\s\S]*?void loadConfig\(false\)/);
assert.match(editor, /admin_get_homepage_config/);
assert.match(editor, /admin_save_homepage_config/);
assert.match(editor, /toggle-preview/);
assert.match(editor, /Vista previa local/);
assert.match(editor, /state\.preview\) renderPreview\(\)/);
assert.match(editor, /state\.migrationReady = false/);
assert.match(editor, /No se habilitó Guardar cambios/);
assert.match(editor, /role', 'status'/);
assert.match(editor, /aria-live', 'polite'/);
assert.doesNotMatch(editor, /\.innerHTML\s*=/);

// The Production admin is deliberately outside this regression. The private Sandbox panel
// is checked locally only when its untracked HTML is present; CI must remain self-contained.
if (sandboxAdmin) {
  assert.match(sandboxAdmin, /data-view="homepage"[^>]*show\('homepage',this\)/, 'private Sandbox admin lacks the homepage sidebar view');
  assert.match(sandboxAdmin, /<section id="homepage" class="view"[^>]*>\s*<div id="storefrontHomepageAdmin"><\/div>/, 'private Sandbox admin lacks the editor mount');
  assert.ok(sandboxAdmin.includes('<script src="../storefront-homepage-admin.js"></script>'), 'private Sandbox admin has the wrong editor script path');
  assert.equal((sandboxAdmin.match(/data-view="clientes"/g) || []).length, 1, 'private Sandbox admin must preserve a single Clients navigation entry');
  assert.match(sandboxAdmin, /const SUPABASE_URL="https:\/\/xfrxvpzmderenmudegqt\.supabase\.co"/);
  const sandboxCsvPreviewPath = path.join(repoRoot, 'sandbox/scripts/admin_csv_preview.mjs');
  if (existsSync(sandboxCsvPreviewPath)) {
    const sandboxCsvPreviewEntry = await readFile(sandboxCsvPreviewPath, 'utf8');
    assert.match(sandboxAdmin, /<script type="module" src="\.\/scripts\/admin_csv_preview\.mjs"><\/script>/,
      'private Sandbox admin must load the relative CSV preview module');
    assert.match(sandboxCsvPreviewEntry, /^import '\.\.\/\.\.\/scripts\/admin_csv_preview\.mjs';$/m,
      'private Sandbox CSV path must delegate to the canonical module without duplicating it');
  }
} else {
  console.log('SKIP: private Sandbox admin HTML is not tracked and is unavailable in this clean checkout.');
}

// The homepage editor must fail closed before even reading configuration outside Sandbox.
const homepageAdminLoad = extractAsyncFunction(editor, 'loadConfig');
const homepageAdminSave = extractAsyncFunction(editor, 'saveConfig');
const loadSandboxGuard = homepageAdminLoad.indexOf('if (!isSandboxProject())');
const loadConfigRpc = homepageAdminLoad.indexOf("sb.rpc('admin_get_homepage_config'");
assert.ok(loadSandboxGuard >= 0 && loadConfigRpc > loadSandboxGuard,
  'the editor must reject Production before querying its homepage config RPC');
assert.match(homepageAdminLoad, /No se consultó ni modificó Producción/);
const saveSandboxGuard = homepageAdminSave.indexOf('if (!isSandboxProject())');
const saveConfigRpc = homepageAdminSave.indexOf("sb.rpc('admin_save_homepage_config'");
assert.ok(saveSandboxGuard >= 0 && saveConfigRpc > saveSandboxGuard,
  'the editor must reject Production before calling its homepage save RPC');
assert.match(homepageAdminSave, /No se modificó Producción/);
assert.match(homepageAdminSave, /const verification = await sb\.rpc\('admin_get_homepage_config'\)/,
  'a successful save must be read back through the authenticated admin RPC');
const readBackRpc = homepageAdminSave.indexOf("sb.rpc('admin_get_homepage_config'");
assert.ok(readBackRpc > saveConfigRpc,
  'the persistence read-back must happen after the write RPC');
assert.match(homepageAdminSave, /const persistedConfig = normalizeConfig\(verification\?\.data\)/);
assert.match(homepageAdminSave, /JSON\.stringify\(persistedConfig\) !== JSON\.stringify\(submittedConfig\)/,
  'the UI must compare the server-persisted state to the submitted configuration');
assert.match(homepageAdminSave, /state\.data = persistedConfig/);
assert.match(homepageAdminSave, /state\.dirty = false/);
assert.match(homepageAdminSave, /const startingRevision = state\.revision/);
assert.match(homepageAdminSave, /state\.revision !== startingRevision \|\| state\.uploadKeys\.size > 0/,
  'a save must preserve local edits or uploads started while the request is in flight');
assert.match(editor, /state\.revision \+= 1/);


assert.match(editor, /const EXPECTED_PROJECT_REF = 'xfrxvpzmderenmudegqt'/,
  'the editor must use the explicitly authorized Sandbox project identifier');


async function runHomepageSaveReadback(verifiedConfig, options = {}) {
  const payload = {
    version: 1, slide_interval_ms: 5000,
    banners: [], categories: [],
    sections: [
      { key: 'best_sellers', title: 'Más vendidos', active: false, product_limit: 8, show_view_more: true, sort_order: 0, layout: 'rail', product_ids: [] },
      { key: 'promotions', title: 'Promociones', active: false, product_limit: 8, show_view_more: true, sort_order: 1, layout: 'rail', product_ids: [] },
      { key: 'favorites', title: 'Favoritos', active: false, product_limit: 8, show_view_more: true, sort_order: 2, layout: 'rail', product_ids: [] },
      { key: 'special_offers', title: 'Ofertas', active: false, product_limit: 8, show_view_more: true, sort_order: 3, layout: 'rail', product_ids: [] }
    ]
  };
  return await vm.runInNewContext(`(async () => {
    const state = { loaded: true, migrationReady: true, dirty: true, saving: false, operation: 0, revision: 0, uploadKeys: new Set(), data: { ...payload } };
    const context = { userId: 'sandbox-admin', authEpoch: 1, isCurrent: () => true };
    const calls = [];
    let status = '';
    let statusType = '';
    let rendered = 0;
    async function assertAdminContext() {}
    function currentContext() { return context; }
    function isSandboxProject() { return true; }
    function buildPayload() { return { ...payload, slide_interval_ms: state.data.slide_interval_ms }; }
    function normalizeConfig(value) { return value; }
    function unwrapRpcData(value) { return value; }
    function setStatus(value, type) { status = value; statusType = type; }
    function syncSaveButton() {}
    function renderEditors() { rendered += 1; }
    function displayError(error) { return String(error?.message || error); }
    const sb = { rpc: async name => {
      calls.push(name);
      if (name === 'admin_save_homepage_config') { if (options.changeDuringSave) { state.data.slide_interval_ms = 7000; state.revision += 1; } if (options.uploadDuringSave) state.uploadKeys.add('banners:pending'); return { data: { success: true } }; }
      if (name === 'admin_get_homepage_config') return { data: verificationData };
      throw new Error('Unexpected RPC ' + name);
    } };
    ${extractAsyncFunction(editor, 'saveConfig')}
    await saveConfig();
    return { calls, dirty: state.dirty, saving: state.saving, status, statusType, rendered, data: state.data, slideInterval: state.data.slide_interval_ms };
  })()`, { payload, verificationData: verifiedConfig, options });
}

const homepageSavedPayload = {
  version: 1, slide_interval_ms: 5000, banners: [], categories: [],
  sections: [
    { key: 'best_sellers', title: 'Más vendidos', active: false, product_limit: 8, show_view_more: true, sort_order: 0, layout: 'rail', product_ids: [] },
    { key: 'promotions', title: 'Promociones', active: false, product_limit: 8, show_view_more: true, sort_order: 1, layout: 'rail', product_ids: [] },
    { key: 'favorites', title: 'Favoritos', active: false, product_limit: 8, show_view_more: true, sort_order: 2, layout: 'rail', product_ids: [] },
    { key: 'special_offers', title: 'Ofertas', active: false, product_limit: 8, show_view_more: true, sort_order: 3, layout: 'rail', product_ids: [] }
  ]
};
const verifiedSave = await runHomepageSaveReadback(homepageSavedPayload);
assert.deepEqual(JSON.parse(JSON.stringify(verifiedSave.calls)),
  ['admin_save_homepage_config', 'admin_get_homepage_config'],
  'a successful write must be followed by an authenticated persisted-state read');
assert.equal(verifiedSave.dirty, false, 'the editor clears dirty only after persisted state matches');
assert.equal(verifiedSave.saving, false, 'the save lock is always released after successful verification');
assert.match(verifiedSave.status, /guardada correctamente/i);
assert.equal(verifiedSave.statusType, 'ok');
assert.equal(verifiedSave.rendered, 1);

const mismatchedServerConfig = {
  ...homepageSavedPayload, slide_interval_ms: 7000
};
const unverifiedSave = await runHomepageSaveReadback(mismatchedServerConfig);
assert.equal(unverifiedSave.dirty, true,
  'a mismatched read-back must preserve the local dirty state for recovery');
assert.equal(unverifiedSave.saving, false, 'the save lock is released after verification failure');
assert.match(unverifiedSave.status, /lectura de verificación no coincide/i);
assert.equal(unverifiedSave.statusType, 'err');
assert.equal(unverifiedSave.rendered, 0,
  'an unverified save must not render the server response as a confirmed success');

const editedDuringSave = await runHomepageSaveReadback(homepageSavedPayload, { changeDuringSave: true });
assert.equal(editedDuringSave.dirty, true,
  'edits made after a save starts must remain marked as unsaved');
assert.equal(editedDuringSave.slideInterval, 7000,
  'the editor must retain the newer local value instead of replacing it with the older persisted snapshot');
assert.match(editedDuringSave.status, /cambios nuevos.*pendientes/i);
assert.equal(editedDuringSave.statusType, '');

const uploadDuringSave = await runHomepageSaveReadback(homepageSavedPayload, { uploadDuringSave: true });
assert.equal(uploadDuringSave.dirty, true,
  'a pending banner/media upload must not be cleared by an older save completion');
assert.match(uploadDuringSave.status, /cambios nuevos.*pendientes/i);



console.log('PASS: storefront homepage editor contract, Sandbox project guard, RPC-only writes, bounded WebP/video uploads, section editing and local preview.');
console.log('NOTE: this static regression cannot prove server-side RPC permissions; admin RPCs must enforce authorization independently.');
