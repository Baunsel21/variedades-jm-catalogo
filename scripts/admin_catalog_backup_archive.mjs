const ARCHIVE_FORMAT = 'sirevya-catalog-backup';
const ARCHIVE_VERSION = 1;
export const CATALOG_ARCHIVE_LIMITS = Object.freeze({
  maxArchiveBytes: 512 * 1024 * 1024,
  maxEntries: 2_500,
  maxManifestBytes: 12 * 1024 * 1024,
  maxJsonBytes: 8 * 1024 * 1024,
  maxImageBytes: 25 * 1024 * 1024,
  maxTotalImageBytes: 480 * 1024 * 1024,
});

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

function asBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new TypeError('CATALOG_ARCHIVE_BYTES_REQUIRED');
}

function safeArchivePath(value) {
  const path = String(value || '').replace(/\\/g, '/');
  if (!path || path.startsWith('/') || path.includes('\0') || path.length > 500) return '';
  const parts = path.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || /[\u0000-\u001f\u007f]/.test(part))) return '';
  return parts.join('/');
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function put16(view, offset, value) { view.setUint16(offset, value & 0xffff, true); }
function put32(view, offset, value) { view.setUint32(offset, value >>> 0, true); }
function get16(view, offset) { return view.getUint16(offset, true); }
function get32(view, offset) { return view.getUint32(offset, true); }

function concatBytes(parts) {
  const length = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) { output.set(part, offset); offset += part.byteLength; }
  return output;
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

function encodeStoredZip(entries) {
  if (!Array.isArray(entries) || !entries.length || entries.length > CATALOG_ARCHIVE_LIMITS.maxEntries) {
    throw new Error('CATALOG_ARCHIVE_ENTRY_LIMIT');
  }
  const names = new Set();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const stamp = dosDateTime();

  for (const entry of entries) {
    const name = safeArchivePath(entry?.path);
    if (!name || names.has(name)) throw new Error('CATALOG_ARCHIVE_PATH_INVALID_OR_DUPLICATE');
    names.add(name);
    const nameBytes = encoder.encode(name);
    if (nameBytes.length > 500) throw new Error('CATALOG_ARCHIVE_FILENAME_TOO_LONG');
    const data = asBytes(entry.bytes);
    if (data.byteLength > 0xffffffff) throw new Error('CATALOG_ARCHIVE_ENTRY_TOO_LARGE');
    const checksum = crc32(data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(localHeader.buffer);
    put32(localView, 0, 0x04034b50);
    put16(localView, 4, 20);
    put16(localView, 6, 0x0800); // UTF-8
    put16(localView, 8, 0); // stored, no recompression
    put16(localView, 10, stamp.time);
    put16(localView, 12, stamp.date);
    put32(localView, 14, checksum);
    put32(localView, 18, data.byteLength);
    put32(localView, 22, data.byteLength);
    put16(localView, 26, nameBytes.length);
    put16(localView, 28, 0);
    localHeader.set(nameBytes, 30);
    localParts.push(localHeader, data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(centralHeader.buffer);
    put32(centralView, 0, 0x02014b50);
    put16(centralView, 4, 0x0314); // Unix creator, ZIP 2.0
    put16(centralView, 6, 20);
    put16(centralView, 8, 0x0800);
    put16(centralView, 10, 0);
    put16(centralView, 12, stamp.time);
    put16(centralView, 14, stamp.date);
    put32(centralView, 16, checksum);
    put32(centralView, 20, data.byteLength);
    put32(centralView, 24, data.byteLength);
    put16(centralView, 28, nameBytes.length);
    put16(centralView, 30, 0);
    put16(centralView, 32, 0);
    put16(centralView, 34, 0);
    put16(centralView, 36, 0);
    put32(centralView, 38, 0);
    put32(centralView, 42, offset);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);
    offset += localHeader.byteLength + data.byteLength;
  }

  const centralDirectory = concatBytes(centralParts);
  const localData = concatBytes(localParts);
  if (localData.byteLength + centralDirectory.byteLength + 22 > CATALOG_ARCHIVE_LIMITS.maxArchiveBytes) {
    throw new Error('CATALOG_ARCHIVE_TOTAL_SIZE_LIMIT');
  }

  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  put32(endView, 0, 0x06054b50);
  put16(endView, 4, 0);
  put16(endView, 6, 0);
  put16(endView, 8, entries.length);
  put16(endView, 10, entries.length);
  put32(endView, 12, centralDirectory.byteLength);
  put32(endView, 16, localData.byteLength);
  put16(endView, 20, 0);
  return concatBytes([localData, centralDirectory, end]);
}

export async function sha256Hex(bytes) {
  if (!globalThis.crypto?.subtle?.digest) throw new Error('CATALOG_ARCHIVE_CRYPTO_UNAVAILABLE');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', asBytes(bytes));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function createCatalogBackupZip({ catalog, projectRef, images }) {
  if (!catalog || catalog.format !== ARCHIVE_FORMAT || catalog.version !== ARCHIVE_VERSION ||
      !catalog.owner_id || !catalog.tables || !Array.isArray(images)) {
    throw new Error('CATALOG_ARCHIVE_CATALOG_INVALID');
  }
  if (images.length > CATALOG_ARCHIVE_LIMITS.maxEntries - 1) throw new Error('CATALOG_ARCHIVE_ENTRY_LIMIT');

  const entries = [];
  const imageIndex = [];
  const seenKeys = new Set();
  let totalImageBytes = 0;

  for (const image of images) {
    const key = String(image?.key || '');
    const safeKey = safeArchivePath(key);
    if (!safeKey || safeKey !== key || seenKeys.has(key)) throw new Error('CATALOG_ARCHIVE_IMAGE_KEY_INVALID');
    seenKeys.add(key);
    const bytes = asBytes(image.bytes);
    if (!bytes.byteLength || bytes.byteLength > CATALOG_ARCHIVE_LIMITS.maxImageBytes) {
      throw new Error('CATALOG_ARCHIVE_IMAGE_SIZE_INVALID:' + key);
    }
    totalImageBytes += bytes.byteLength;
    if (totalImageBytes > CATALOG_ARCHIVE_LIMITS.maxTotalImageBytes) throw new Error('CATALOG_ARCHIVE_TOTAL_IMAGE_SIZE_LIMIT');
    const path = 'images/' + key;
    imageIndex.push({
      key,
      path,
      content_type: String(image.contentType || 'application/octet-stream'),
      size: bytes.byteLength,
      sha256: await sha256Hex(bytes),
    });
    entries.push({ path, bytes });
  }

  const manifest = {
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    project_ref: String(projectRef || ''),
    exported_at: String(catalog.exported_at || new Date().toISOString()),
    owner_id: String(catalog.owner_id),
    product_count: Array.isArray(catalog.tables.products) ? catalog.tables.products.length : 0,
    gallery_count: Array.isArray(catalog.tables.product_images) ? catalog.tables.product_images.length : 0,
    image_count: imageIndex.length,
    image_bytes: totalImageBytes,
    images: imageIndex,
    catalog,
  };
  if (!manifest.project_ref) throw new Error('CATALOG_ARCHIVE_PROJECT_REF_REQUIRED');
  const manifestBytes = encoder.encode(JSON.stringify(manifest));
  if (manifestBytes.byteLength > CATALOG_ARCHIVE_LIMITS.maxManifestBytes ||
      encoder.encode(JSON.stringify(catalog)).byteLength > CATALOG_ARCHIVE_LIMITS.maxJsonBytes) {
    throw new Error('CATALOG_ARCHIVE_JSON_LIMIT');
  }
  entries.unshift({ path: 'manifest.json', bytes: manifestBytes });
  const zip = encodeStoredZip(entries);
  return new Blob([zip], { type: 'application/zip' });
}

function findEndRecord(bytes) {
  const min = Math.max(0, bytes.byteLength - 65557);
  for (let offset = bytes.byteLength - 22; offset >= min; offset -= 1) {
    if (get32(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), offset) === 0x06054b50) return offset;
  }
  return -1;
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream !== 'function') throw new Error('CATALOG_ARCHIVE_DEFLATE_UNSUPPORTED');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzipEntries(file) {
  if (!file || typeof file.arrayBuffer !== 'function' ||
      !Number.isSafeInteger(file.size) || file.size < 22 ||
      file.size > CATALOG_ARCHIVE_LIMITS.maxArchiveBytes) throw new Error('CATALOG_ARCHIVE_FILE_SIZE_INVALID');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEndRecord(bytes);
  if (eocd < 0) throw new Error('CATALOG_ARCHIVE_ZIP_INVALID');
  const disk = get16(view, eocd + 4);
  const centralDisk = get16(view, eocd + 6);
  const diskCount = get16(view, eocd + 8);
  const count = get16(view, eocd + 10);
  const centralSize = get32(view, eocd + 12);
  const centralOffset = get32(view, eocd + 16);
  if (disk || centralDisk || diskCount !== count || count < 1 ||
      count > CATALOG_ARCHIVE_LIMITS.maxEntries || centralOffset + centralSize > eocd ||
      count === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw new Error('CATALOG_ARCHIVE_ZIP_LIMIT_OR_MULTIPART');
  }

  const entries = new Map();
  let cursor = centralOffset;
  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > bytes.byteLength || get32(view, cursor) !== 0x02014b50) {
      throw new Error('CATALOG_ARCHIVE_ZIP_CENTRAL_INVALID');
    }
    const flags = get16(view, cursor + 8);
    const method = get16(view, cursor + 10);
    const crc = get32(view, cursor + 16);
    const compressedSize = get32(view, cursor + 20);
    const uncompressedSize = get32(view, cursor + 24);
    const nameLength = get16(view, cursor + 28);
    const extraLength = get16(view, cursor + 30);
    const commentLength = get16(view, cursor + 32);
    const localOffset = get32(view, cursor + 42);
    const nameStart = cursor + 46;
    const next = nameStart + nameLength + extraLength + commentLength;
    if (next > bytes.byteLength || (flags & 0x1) !== 0 || (method !== 0 && method !== 8)) {
      throw new Error('CATALOG_ARCHIVE_ZIP_ENTRY_UNSUPPORTED');
    }
    const name = safeArchivePath(decoder.decode(bytes.slice(nameStart, nameStart + nameLength)));
    if (!name || name.endsWith('/') || entries.has(name)) throw new Error('CATALOG_ARCHIVE_ZIP_PATH_INVALID');
    if (uncompressedSize > CATALOG_ARCHIVE_LIMITS.maxImageBytes &&
        name !== 'manifest.json') throw new Error('CATALOG_ARCHIVE_IMAGE_SIZE_LIMIT');
    entries.set(name, { name, flags, method, crc, compressedSize, uncompressedSize, localOffset });
    cursor = next;
  }
  if (cursor !== centralOffset + centralSize) throw new Error('CATALOG_ARCHIVE_ZIP_DIRECTORY_SIZE_MISMATCH');

  async function extract(entry) {
    const offset = entry.localOffset;
    if (offset + 30 > bytes.byteLength || get32(view, offset) !== 0x04034b50) throw new Error('CATALOG_ARCHIVE_ZIP_LOCAL_INVALID');
    const nameLength = get16(view, offset + 26);
    const extraLength = get16(view, offset + 28);
    const start = offset + 30 + nameLength + extraLength;
    const finish = start + entry.compressedSize;
    if (finish > centralOffset) throw new Error('CATALOG_ARCHIVE_ZIP_ENTRY_BOUNDS');
    const compressed = bytes.slice(start, finish);
    const output = entry.method === 0 ? compressed : await inflateRaw(compressed);
    if (output.byteLength !== entry.uncompressedSize || crc32(output) !== entry.crc) {
      throw new Error('CATALOG_ARCHIVE_ZIP_CHECKSUM_INVALID:' + entry.name);
    }
    return output;
  }
  return { entries, extract };
}

export async function readCatalogBackupZip(file, expectedProjectRef) {
  const zip = await unzipEntries(file);
  const manifestEntry = zip.entries.get('manifest.json');
  if (!manifestEntry || manifestEntry.uncompressedSize > CATALOG_ARCHIVE_LIMITS.maxManifestBytes) {
    throw new Error('CATALOG_ARCHIVE_MANIFEST_MISSING_OR_TOO_LARGE');
  }
  let manifest;
  try { manifest = JSON.parse(decoder.decode(await zip.extract(manifestEntry))); }
  catch (error) { throw new Error('CATALOG_ARCHIVE_MANIFEST_INVALID:' + (error?.message || 'JSON')); }
  if (manifest?.format !== ARCHIVE_FORMAT || manifest?.version !== ARCHIVE_VERSION ||
      manifest?.project_ref !== String(expectedProjectRef || '') ||
      manifest?.catalog?.format !== ARCHIVE_FORMAT || manifest?.catalog?.version !== ARCHIVE_VERSION ||
      manifest?.owner_id !== manifest?.catalog?.owner_id ||
      !Array.isArray(manifest.images) ||
      !manifest.catalog.tables || !Array.isArray(manifest.catalog.tables.products)) {
    throw new Error('CATALOG_ARCHIVE_PROJECT_OR_FORMAT_MISMATCH');
  }
  if (manifest.images.length > CATALOG_ARCHIVE_LIMITS.maxEntries - 1 ||
      manifest.images.length !== manifest.image_count ||
      manifest.catalog.tables.products.length !== manifest.product_count) {
    throw new Error('CATALOG_ARCHIVE_MANIFEST_COUNTS_INVALID');
  }

  const images = [];
  let totalBytes = 0;
  const usedPaths = new Set();
  for (const item of manifest.images) {
    const key = String(item?.key || '');
    const path = safeArchivePath(item?.path);
    if (!key || !path || path !== 'images/' + key || usedPaths.has(path)) {
      throw new Error('CATALOG_ARCHIVE_IMAGE_INDEX_INVALID');
    }
    usedPaths.add(path);
    const entry = zip.entries.get(path);
    if (!entry || entry.uncompressedSize !== Number(item.size) || entry.uncompressedSize > CATALOG_ARCHIVE_LIMITS.maxImageBytes) {
      throw new Error('CATALOG_ARCHIVE_IMAGE_MISSING_OR_SIZE_MISMATCH:' + key);
    }
    const bytes = await zip.extract(entry);
    if (await sha256Hex(bytes) !== String(item.sha256 || '')) {
      throw new Error('CATALOG_ARCHIVE_IMAGE_HASH_MISMATCH:' + key);
    }
    totalBytes += bytes.byteLength;
    if (totalBytes > CATALOG_ARCHIVE_LIMITS.maxTotalImageBytes) throw new Error('CATALOG_ARCHIVE_TOTAL_IMAGE_SIZE_LIMIT');
    images.push({
      key,
      bytes,
      contentType: String(item.content_type || 'application/octet-stream'),
    });
  }
  if (zip.entries.size !== images.length + 1) throw new Error('CATALOG_ARCHIVE_UNEXPECTED_FILES');
  const catalogJsonBytes = encoder.encode(JSON.stringify(manifest.catalog)).byteLength;
  if (catalogJsonBytes > CATALOG_ARCHIVE_LIMITS.maxJsonBytes ||
      manifest.catalog.owner_id !== manifest.owner_id) throw new Error('CATALOG_ARCHIVE_CATALOG_INVALID');
  return { manifest, catalog: manifest.catalog, images };
}
