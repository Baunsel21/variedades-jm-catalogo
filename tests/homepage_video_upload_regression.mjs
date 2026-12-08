import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const editor = await readFile(path.join(root, 'storefront-homepage-admin.js'), 'utf8');
const migration = await readFile(path.join(root, 'supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261205052759_sandbox_homepage_video_upload_bucket_20261205.sql'), 'utf8');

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

new vm.Script(editor, { filename: 'storefront-homepage-admin.js' });
assert.match(editor, /const VIDEO_UPLOAD_BUCKET = 'sirevya-sandbox-homepage-video'/);
assert.match(editor, /const EXPECTED_PROJECT_REF = 'xfrxvpzmderenmudegqt'/);
assert.match(editor, /const MAX_VIDEO_BYTES = 20 \* 1024 \* 1024/);
assert.match(editor, /if \(!isSandboxProject\(\)\)/);
assert.match(editor, /await assertAdminContext\(context\)/);
assert.match(editor, /input\.accept = 'video\/mp4,video\/webm,\.mp4,\.webm'/);
assert.match(editor, /const objectPath = `homepage-video\/\$\{context\.userId\}\/\$\{crypto\.randomUUID\(\)\}\.\$\{details\.extension\}`/);
assert.match(editor, /sb\.storage\.from\(VIDEO_UPLOAD_BUCKET\)/);
assert.match(editor, /upsert:\s*false/);
assert.match(editor, /const publicUrl = safeVideoUrl\(publicResult\?\.data\?\.publicUrl\)/);
assert.match(editor, /row\.video_url = publicUrl/);
assert.doesNotMatch(editor, /storage\.remove\s*\(/);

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

const videoFileDetails = vm.runInNewContext(`(() => {
  ${extractAsyncFunction(editor, 'readHomepageVideoFileBytes')}
  ${extractAsyncFunction(editor, 'snapshotHomepageVideoFile')}
  ${extractAsyncFunction(editor, 'videoFileDetails')}
  return videoFileDetails;
})()`, {
  MAX_VIDEO_BYTES: 20 * 1024 * 1024,
  ArrayBuffer,
  Uint8Array,
  File: TestHomepageVideoFile,
  Date,
  Response,
  ReadableStream
});
const file = (name, type, bytes, size = bytes.length) => {
  const data = Uint8Array.from(bytes);
  return {
    name, type, size,
    arrayBuffer: async () => data.slice().buffer,
    slice: (start = 0, end = size) => ({ arrayBuffer: async () => data.slice(start, end).buffer })
  };
};
const mp4Bytes = [0,0,0,24,0x66,0x74,0x79,0x70,0,0,0,0];
const sourceMp4 = file('clip.mp4', 'video/mp4', mp4Bytes);
const mp4 = await videoFileDetails(sourceMp4);
assert.equal(mp4.extension, 'mp4');
assert.equal(mp4.mimeType, 'video/mp4');
assert.ok(mp4.file instanceof TestHomepageVideoFile, 'validated upload must return a stable File snapshot');
assert.notEqual(mp4.file, sourceMp4, 'the upload snapshot must not alias the selected input object');
assert.equal(mp4.file.name, 'clip.mp4');
assert.equal(mp4.file.type, 'video/mp4');
assert.deepEqual([...new Uint8Array(await mp4.file.arrayBuffer())], mp4Bytes);
const webm = await videoFileDetails(file('clip.webm', 'video/webm', [0x1a,0x45,0xdf,0xa3,0,0,0,0,0,0,0,0]));
assert.equal(webm.extension, 'webm');
assert.equal(webm.mimeType, 'video/webm');
assert.equal(webm.file.type, 'video/webm');
await assert.rejects(videoFileDetails(file('clip.mp4', 'video/webm', [0,0,0,24,0x66,0x74,0x79,0x70,0,0,0,0])), /MIME/);
await assert.rejects(videoFileDetails(file('clip.avi', 'video/mp4', [0,0,0,24,0x66,0x74,0x79,0x70,0,0,0,0])), /\.mp4 o \.webm/);
await assert.rejects(videoFileDetails(file('large.mp4', 'video/mp4', [0,0,0,24,0x66,0x74,0x79,0x70,0,0,0,0], 20 * 1024 * 1024 + 1)), /20 MiB/);
await assert.rejects(videoFileDetails(file('fake.mp4', 'video/mp4', [0,0,0,0,0,0,0,0,0,0,0,0])), /firma del archivo/);

const bannerId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const userId = '11111111-1111-4111-8111-111111111111';
const uploadedId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const publicUrl = `https://xfrxvpzmderenmudegqt.supabase.co/storage/v1/object/public/sirevya-sandbox-homepage-video/homepage-video/${userId}/${uploadedId}.mp4`;
const canApplyUploadToField = vm.runInNewContext(`(${extractFunction(editor, 'canApplyUploadToField')})`);
function makeUploadHarness({ sandbox = true, authorized = true, storageError = null, duringUpload = null } = {}) {
  const row = { id: bannerId, media_type: 'video', video_url: '' };
  const adminContext = { key: `${userId}:1`, userId, isCurrent: () => true };
  const state = { data: { banners: [row] }, contextKey: adminContext.key, uploadKeys: new Set() };
  const statuses = [];
  const storageCalls = [];
  let dirtyCount = 0;
  const storage = {
    upload: async (...args) => {
      storageCalls.push(args);
      if (typeof duringUpload === 'function') duringUpload(row);
      return { error: storageError };
    },
    getPublicUrl: (objectPath) => ({ data: { publicUrl: objectPath.endsWith(`${uploadedId}.mp4`) ? publicUrl : '' } })
  };
  const uploadVideo = vm.runInNewContext(`(${extractAsyncFunction(editor, 'uploadVideo')})`, {
    EXPECTED_PROJECT_REF: 'xfrxvpzmderenmudegqt',
    VIDEO_UPLOAD_BUCKET: 'sirevya-sandbox-homepage-video',
    state,
    currentContext: () => adminContext,
    setStatus: (message) => statuses.push(String(message)),
    isSandboxProject: () => sandbox,
    renderEditors: () => {},
    crypto: { randomUUID: () => uploadedId },
    assertAdminContext: async () => { if (!authorized) throw new Error('ADMIN_AUTH_INVALID'); },
    videoFileDetails,
    canApplyUploadToField,
    sb: { storage: { from: (bucket) => { assert.equal(bucket, 'sirevya-sandbox-homepage-video'); return storage; } } },
    safeVideoUrl: (value) => value === publicUrl ? value : '',
    isUuid: (value) => value === bannerId,
    markDirty: () => { dirtyCount += 1; }
  });
  return { row, state, statuses, storageCalls, uploadVideo, dirtyCount: () => dirtyCount };
}

const successfulUpload = makeUploadHarness();
await successfulUpload.uploadVideo(0, file('clip.mp4', 'video/mp4', [0,0,0,24,0x66,0x74,0x79,0x70,0,0,0,0]));
assert.equal(successfulUpload.storageCalls.length, 1);
assert.equal(successfulUpload.storageCalls[0][0], `homepage-video/${userId}/${uploadedId}.mp4`);
assert.equal(successfulUpload.storageCalls[0][1].name, 'clip.mp4');
assert.deepEqual(JSON.parse(JSON.stringify(successfulUpload.storageCalls[0][2])), { upsert: false, contentType: 'video/mp4', cacheControl: '31536000' });
assert.equal(successfulUpload.row.video_url, publicUrl, 'a successful upload must update the draft with the public MP4 URL');
assert.equal(successfulUpload.dirtyCount(), 1, 'a successful upload must mark the config draft dirty, not save it automatically');
assert.equal(successfulUpload.state.uploadKeys.size, 0, 'upload guard must be cleared after completion');

const concurrentEdit = makeUploadHarness({ duringUpload: row => { row.video_url = 'https://media.example.test/newer-edit.webm'; } });
await concurrentEdit.uploadVideo(0, file('clip.mp4', 'video/mp4', [0,0,0,24,0x66,0x74,0x79,0x70,0,0,0,0]));
assert.equal(concurrentEdit.row.video_url, 'https://media.example.test/newer-edit.webm',
  'an edit made during upload must not be replaced by the earlier upload result');
assert.equal(concurrentEdit.dirtyCount(), 0);
assert.match(concurrentEdit.statuses.at(-1), /URL del video cambió durante la carga/);
assert.equal(concurrentEdit.state.uploadKeys.size, 0);

const productionBlocked = makeUploadHarness({ sandbox: false });
await productionBlocked.uploadVideo(0, file('clip.mp4', 'video/mp4', [0,0,0,24,0x66,0x74,0x79,0x70,0,0,0,0]));
assert.equal(productionBlocked.storageCalls.length, 0, 'a non-Sandbox project must never reach Storage.upload');
assert.equal(productionBlocked.row.video_url, '', 'blocked project must not mutate the draft');

const adminBlocked = makeUploadHarness({ authorized: false });
await adminBlocked.uploadVideo(0, file('clip.mp4', 'video/mp4', [0,0,0,24,0x66,0x74,0x79,0x70,0,0,0,0]));
assert.equal(adminBlocked.storageCalls.length, 0, 'failed server-side admin verification must block Storage.upload');
assert.equal(adminBlocked.row.video_url, '', 'failed admin verification must not mutate the draft');

const storageRejected = makeUploadHarness({ storageError: { message: 'RLS denied test upload' } });
await storageRejected.uploadVideo(0, file('clip.mp4', 'video/mp4', [0,0,0,24,0x66,0x74,0x79,0x70,0,0,0,0]));
assert.equal(storageRejected.row.video_url, '', 'Storage rejection must not publish a URL into the draft');
assert.match(storageRejected.statuses.at(-1), /RLS denied test upload/);

assert.match(migration, /20971520/);
assert.match(migration, /ARRAY\['video\/mp4','video\/webm'\]::text\[\]/);
assert.match(migration, /CREATE POLICY homepage_video_admin_insert ON storage\.objects\s+FOR INSERT TO authenticated/);
assert.match(migration, /public\.is_store_admin\(\)/);
assert.match(migration, /auth\.uid\(\)::text/);
assert.doesNotMatch(migration, /FOR\s+(?:SELECT|UPDATE|DELETE|ALL)\s+TO\s+(?:anon|authenticated)/i);
assert.doesNotMatch(migration, /GRANT\s+.*\b(?:DELETE|UPDATE|SELECT)\b.*storage\.objects/i);
assert.match(migration, /HOMEPAGE_VIDEO_STORAGE_PREFLIGHT_POLICY_NAME_COLLISION/);
assert.match(migration, /HOMEPAGE_VIDEO_STORAGE_PREFLIGHT_BUCKET_NAME_OR_CONFIG_COLLISION/);

console.log('PASS: homepage video upload handler (mock Storage), Sandbox/admin fail-closed guards, MP4/WebM signatures and size validation, draft-only URL updates, and restricted Storage policy.');
