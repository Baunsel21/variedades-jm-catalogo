import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

function extractFunction(source, name) {
  let start = source.indexOf('async function ' + name + '(');
  if (start < 0) start = source.indexOf('function ' + name + '(');
  assert.notEqual(start, -1, 'missing function ' + name);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail('unclosed function ' + name);
}

const counters = { readerCalls: 0, failReader: false, abortReader: false, decodedInput: null, canvasCalls: 0 };

class TestBlob {
  constructor(bytes, type) {
    this._bytes = new Uint8Array(bytes);
    this.type = type;
    this.size = this._bytes.byteLength;
  }
  async arrayBuffer() {
    return this._bytes.slice().buffer;
  }
}

class TestFile {
  constructor(parts, name, options = {}) {
    const chunks = parts.map(part => {
      if (part instanceof ArrayBuffer) return new Uint8Array(part);
      if (ArrayBuffer.isView(part)) return new Uint8Array(part.buffer, part.byteOffset, part.byteLength);
      if (part && part._bytes instanceof Uint8Array) return part._bytes;
      return new TextEncoder().encode(String(part));
    });
    const size = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
    this._bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      this._bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    this.name = name;
    this.type = options.type || '';
    this.lastModified = options.lastModified || 0;
    this.size = this._bytes.byteLength;
  }
  async arrayBuffer() {
    return this._bytes.slice().buffer;
  }
}

class TestFileReader {
  readAsArrayBuffer(file) {
    counters.readerCalls += 1;
    if (counters.failReader) {
      this.error = new Error('temporary Android file handle unavailable');
      this.onerror?.();
      return;
    }
    if (counters.abortReader) {
      this.error = new Error('Android file read aborted');
      this.onabort?.();
      return;
    }
    this.result = file._bytes.slice().buffer;
    this.onload?.();
  }
}

const webpBytes = new Uint8Array(12);
webpBytes.set([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);

const pngBytes = new Uint8Array(24);
pngBytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
new DataView(pngBytes.buffer).setUint32(16, 2, false);
new DataView(pngBytes.buffer).setUint32(20, 2, false);

const api = vm.runInNewContext(
  '(() => { const adminUploadFileSnapshots = new WeakMap(); const adminProductWebpConversions = new WeakMap(); ' +
    extractFunction(admin, 'readAdminUploadFileBytes') + '\n' +
    extractFunction(admin, 'snapshotAdminUploadFile') + '\n' +
    extractFunction(admin, 'uploadBaseName') + '\n' +
    extractFunction(admin, 'sniffAdminImageMime') + '\n' +
    extractFunction(admin, 'adminImageMimeMatches') + '\n' +
    extractFunction(admin, 'adminImageDimensionsFromBytes') + '\n' +
    'async function decodeProductImageForWebp(file) { counters.decodedInput = file; return {width:2,height:2,source:{},close(){}}; }\n' +
    extractFunction(admin, 'convertProductImageToWebp') + '\n' +
    extractFunction(admin, 'prepareProductImageForUpload') +
    '\nreturn { snapshotAdminUploadFile, convertProductImageToWebp, prepareProductImageForUpload }; })()',
  {
    ArrayBuffer, DataView, Date, Error, File: TestFile, FileReader: TestFileReader,
    Number, String, Uint8Array, WeakMap, TextEncoder, counters,
    document: {
      createElement(name) {
        assert.equal(name, 'canvas');
        return {
          width: 0,
          height: 0,
          getContext(kind) {
            assert.equal(kind, '2d');
            return { clearRect() {}, drawImage() {} };
          },
          toBlob(callback, type) {
            counters.canvasCalls += 1;
            callback(new TestBlob(webpBytes, type));
          }
        };
      }
    }
  }
);

function makeOriginalFile({ hasArrayBuffer = true, bytes = new Uint8Array([10, 20, 30, 40]), type = 'image/jpeg', name = 'foto-android.jpg' } = {}) {
  const file = {
    name,
    type,
    lastModified: 123,
    size: bytes.byteLength,
    _bytes: bytes
  };
  if (hasArrayBuffer) {
    file.arrayBuffer = () => Promise.reject(new Error('temporary URI expired'));
  }
  return file;
}

/* Blob.slice is sufficient even when the provider has no arrayBuffer and FileReader is unavailable. */
const sliceOnlyApi = vm.runInNewContext(
  '(() => { const adminUploadFileSnapshots = new WeakMap(); ' +
    extractFunction(admin, 'readAdminUploadFileBytes') + '\n' +
    extractFunction(admin, 'snapshotAdminUploadFile') +
    '\nreturn { snapshotAdminUploadFile }; })()',
  {
    ArrayBuffer, Date, Error, File: TestFile, FileReader: undefined,
    Number, String, Uint8Array, WeakMap
  }
);
const sliceOnlyFile = makeOriginalFile({ hasArrayBuffer: false, name: 'proveedor-slice-only.jpg' });
sliceOnlyFile.slice = () => new TestBlob(sliceOnlyFile._bytes, 'image/jpeg');
const sliceOnlySnapshot = await sliceOnlyApi.snapshotAdminUploadFile(sliceOnlyFile);
assert.equal(sliceOnlySnapshot.size, 4,
  'Blob.slice must be accepted when the Android provider exposes neither File.arrayBuffer nor FileReader');
assert.deepEqual(
  [...new Uint8Array(await sliceOnlySnapshot.arrayBuffer())],
  [10, 20, 30, 40],
  'the slice-only provider must preserve every source byte'
);

/* File.arrayBuffer rejection must fall back to FileReader and cache one stable copy. */
const arrayBufferBlocked = makeOriginalFile();
const [firstSnapshot, concurrentSnapshot] = await Promise.all([
  api.snapshotAdminUploadFile(arrayBufferBlocked),
  api.snapshotAdminUploadFile(arrayBufferBlocked)
]);
assert.equal(firstSnapshot, concurrentSnapshot, 'concurrent reads must reuse the same snapshot');
assert.equal(counters.readerCalls, 1, 'the original mobile file must be read only once');
assert.equal(firstSnapshot.name, 'foto-android.jpg');
assert.equal(firstSnapshot.type, 'image/jpeg');
assert.deepEqual(
  [...new Uint8Array(await firstSnapshot.arrayBuffer())],
  [10, 20, 30, 40],
  'the snapshot must preserve the original bytes'
);

/* FileReader must also work when the provider File object has no arrayBuffer method. */
const readerOnlyFile = makeOriginalFile({ hasArrayBuffer: false });
const readerOnlySnapshot = await api.snapshotAdminUploadFile(readerOnlyFile);
assert.equal(readerOnlySnapshot.size, 4);
assert.equal(counters.readerCalls, 2);

/* Some Android providers reject File.arrayBuffer() but still expose a readable Blob slice. */
const sliceFallbackFile = makeOriginalFile();
sliceFallbackFile.slice = () => new TestBlob(sliceFallbackFile._bytes, 'image/jpeg');
const sliceFallbackSnapshot = await api.snapshotAdminUploadFile(sliceFallbackFile);
assert.equal(sliceFallbackSnapshot.size, 4);
assert.equal(counters.readerCalls, 2, 'Blob.slice fallback should avoid another FileReader read');

/* A truncated direct read must not be accepted when a full Blob slice is available. */
const truncatedDirectFile = makeOriginalFile();
truncatedDirectFile.arrayBuffer = () => Promise.resolve(new Uint8Array([10, 20]).buffer);
truncatedDirectFile.slice = () => new TestBlob(truncatedDirectFile._bytes, 'image/jpeg');
const completeSliceSnapshot = await api.snapshotAdminUploadFile(truncatedDirectFile);
assert.equal(completeSliceSnapshot.size, 4, 'a complete slice must recover a truncated direct read');
assert.deepEqual([...new Uint8Array(await completeSliceSnapshot.arrayBuffer())], [10, 20, 30, 40]);

/* A failed first read must clear its rejected cache so the same selection can retry. */
const retryableFile = makeOriginalFile();
counters.failReader = true;
await assert.rejects(
  api.snapshotAdminUploadFile(retryableFile),
  /Android o el navegador perdió el acceso temporal/
);
counters.failReader = false;
const retrySnapshot = await api.snapshotAdminUploadFile(retryableFile);
assert.equal(retrySnapshot.size, 4);
assert.equal(counters.readerCalls, 4, 'failed reads must not poison the file snapshot cache');

/* Incomplete byte reads and user-cancelled FileReader operations remain retryable. */
const incompleteFile = makeOriginalFile();
incompleteFile.size = 5;
await assert.rejects(
  api.snapshotAdminUploadFile(incompleteFile),
  /lectura de la imagen quedó incompleta/,
  'the snapshot must reject a byte count smaller than the original file size'
);
const abortedFile = makeOriginalFile();
counters.abortReader = true;
await assert.rejects(
  api.snapshotAdminUploadFile(abortedFile),
  /lectura de la imagen fue cancelada/,
  'a cancelled FileReader operation must surface a retryable error'
);
counters.abortReader = false;
const afterAbortRetry = await api.snapshotAdminUploadFile(abortedFile);
assert.equal(afterAbortRetry.size, 4, 'the same original file can be retried after abort');
assert.equal(counters.readerCalls, 7, 'incomplete and aborted reads must not poison the snapshot cache');

/* Full simulated Android path: temporary original -> FileReader snapshot -> validated WebP. */
const androidPng = makeOriginalFile({
  bytes: pngBytes,
  type: 'image/png',
  name: 'foto-seleccionada.png'
});
const webp = await api.convertProductImageToWebp(androidPng);
assert.equal(counters.decodedInput?.name, 'foto-seleccionada.png', 'conversion must decode the stable snapshot');
assert.notEqual(counters.decodedInput, androidPng, 'conversion must not reuse the expired original handle');
assert.equal(webp.name, 'foto-seleccionada.webp');
assert.equal(webp.type, 'image/webp');
assert.equal(counters.canvasCalls, 1, 'the conversion must pass through the WebP canvas encoder');
assert.deepEqual(
  [...new Uint8Array(await webp.arrayBuffer())].slice(0, 12),
  [...webpBytes],
  'the final file must contain a WebP signature'
);

/* Concurrent save attempts for the same original selection share one WebP conversion. */
const concurrentOriginal = makeOriginalFile({
  bytes: pngBytes,
  type: 'image/png',
  name: 'misma-seleccion.png'
});
const canvasCallsBeforeConcurrent = counters.canvasCalls;
const [concurrentWebpA, concurrentWebpB] = await Promise.all([
  api.prepareProductImageForUpload(concurrentOriginal),
  api.prepareProductImageForUpload(concurrentOriginal)
]);
assert.equal(concurrentWebpA, concurrentWebpB,
  'concurrent product saves must reuse one conversion result');
assert.equal(counters.canvasCalls, canvasCallsBeforeConcurrent + 1,
  'a selected image must be converted only once when saves overlap');


/* Unsafe inputs must be rejected before any upload can consume them. */
const readerCallsBeforeSizeCheck = counters.readerCalls;
const oversized = makeOriginalFile();
oversized.size = 15 * 1024 * 1024 + 1;
await assert.rejects(
  api.convertProductImageToWebp(oversized),
  /supera 15 MB/,
  'the 15 MB source limit must be enforced before reading the file'
);
assert.equal(counters.readerCalls, readerCallsBeforeSizeCheck,
  'oversized source must be rejected before allocating a snapshot');

const mismatchedMime = makeOriginalFile({ bytes: pngBytes, type: 'image/jpeg' });
await assert.rejects(
  api.convertProductImageToWebp(mismatchedMime),
  /no coincide con el contenido real/,
  'a declared MIME type must not disguise PNG bytes as JPEG'
);

const gifBytes = new TextEncoder().encode('GIF89a' + 'x'.repeat(16));
const animatedGif = makeOriginalFile({ bytes: gifBytes, type: 'image/gif', name: 'animacion.gif' });
await assert.rejects(
  api.convertProductImageToWebp(animatedGif),
  /GIF animados no se convierten/,
  'animated GIF must be rejected rather than silently flattening animation'
);

const corruptBytes = new TextEncoder().encode('not-an-image-file');
const corruptImage = makeOriginalFile({ bytes: corruptBytes, type: 'image/png', name: 'corrupta.png' });
await assert.rejects(
  api.convertProductImageToWebp(corruptImage),
  /no parece una imagen/,
  'a fake extension and MIME type must not bypass byte sniffing'
);

const oversizedDimensions = pngBytes.slice();
new DataView(oversizedDimensions.buffer).setUint32(16, 5000, false);
new DataView(oversizedDimensions.buffer).setUint32(20, 5000, false);
const hugeImage = makeOriginalFile({ bytes: oversizedDimensions, type: 'image/png', name: 'resolucion-alta.png' });
await assert.rejects(
  api.convertProductImageToWebp(hugeImage),
  /supera 24 megapíxeles/,
  'a small compressed file with excessive pixel dimensions must be rejected'
);


console.log('PASS: Android upload snapshot, FileReader fallback/retry, and validated WebP conversion.');
