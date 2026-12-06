import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

function extractFunction(source, name) {
  const marker = 'async function ' + name + '(';
  const start = source.indexOf(marker);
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

const readBytesSource = extractFunction(admin, 'readAdminUploadFileBytes');
const snapshotSource = extractFunction(admin, 'snapshotAdminUploadFile');
const counters = { readerCalls: 0, failReader: false };

class TestFile {
  constructor(parts, name, options = {}) {
    const chunks = parts.map(part => {
      if (part instanceof ArrayBuffer) return new Uint8Array(part);
      if (ArrayBuffer.isView(part)) return new Uint8Array(part.buffer, part.byteOffset, part.byteLength);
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
    this.result = file._bytes.slice().buffer;
    this.onload?.();
  }
}

const api = vm.runInNewContext(
  '(() => { const adminUploadFileSnapshots = new WeakMap(); ' +
    readBytesSource + '\n' + snapshotSource +
    '\nreturn { snapshotAdminUploadFile }; })()',
  { ArrayBuffer, Date, Error, File: TestFile, FileReader: TestFileReader, Number, String, WeakMap }
);

function makeOriginalFile({ hasArrayBuffer = true } = {}) {
  const file = {
    name: 'foto-android.jpg',
    type: 'image/jpeg',
    lastModified: 123,
    size: 4,
    _bytes: new Uint8Array([10, 20, 30, 40])
  };
  if (hasArrayBuffer) {
    file.arrayBuffer = () => Promise.reject(new Error('temporary URI expired'));
  }
  return file;
}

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

console.log('PASS: Android upload snapshot survives arrayBuffer failure, FileReader-only providers, concurrent access, and retry.');
