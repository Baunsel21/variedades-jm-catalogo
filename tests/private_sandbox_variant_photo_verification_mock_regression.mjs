import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import { patchPrivateSandboxAdminVariantPhotoVerification } from '../scripts/private_sandbox_admin_variant_photo_verification_patch.mjs';

const rootAdminPath = new URL('../admin.html', import.meta.url);
const rootAdmin = fs.readFileSync(rootAdminPath, 'utf8');
const rootHash = crypto.createHash('sha256').update(rootAdmin).digest('hex');
const patchedAdmin = patchPrivateSandboxAdminVariantPhotoVerification(rootAdmin);
const builder = fs.readFileSync(new URL('../scripts/build_private_sandbox_admin.mjs', import.meta.url), 'utf8');
assert.match(builder, /patchPrivateSandboxAdminVariantPhotoVerification\(patchPrivateSandboxAdminSaveConfirmation\(preparedAdmin\)\)/,
  'the private builder applies the new photo check after its existing save-confirmation patch');
assert.equal(crypto.createHash('sha256').update(fs.readFileSync(rootAdminPath)).digest('hex'), rootHash,
  'the root admin source is never changed by the in-memory patch test');

function extractFunction(source, name) {
  const start = source.indexOf(`async function ${name}(`);
  assert.notEqual(start, -1, `missing async function ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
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
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.fail(`unclosed function ${name}`);
}

const verifySource = extractFunction(patchedAdmin, 'verifyVariantPhotoReferences');
async function verify(savedPath, expectedPath) {
  let readCount = 0;
  const context = vm.createContext({
    sb: {
      from(table) {
        assert.equal(table, 'products');
        return {
          select(columns) {
            assert.equal(columns, 'variants');
            return this;
          },
          eq(column, productId) {
            assert.equal(column, 'id');
            assert.equal(productId, 'product-1');
            return this;
          },
          async maybeSingle() {
            readCount += 1;
            return { data: { variants: [{ color: 'Rojo', size: 'M', image_path: savedPath }] }, error: null };
          }
        };
      }
    },
    ensureAdminOperationCurrent() {},
    parseVariants(value) { return Array.isArray(value) ? value : []; },
    normalizeVariantText(value) { return String(value ?? '').trim().toLowerCase(); },
    variantKey(color, size) { return `${String(color).toLowerCase()}||${String(size).toLowerCase()}`; },
    imageObjectKey(value) { return String(value ?? '').trim(); }
  });
  const verifyFn = vm.runInContext(`(${verifySource})`, context);
  await verifyFn('product-1', [{ color: 'Rojo', size: 'M', image_path: expectedPath }], { 'rojo||m': {} });
  return readCount;
}

await assert.rejects(
  verify('products/product-1/variants/rojo-m-old.webp', 'products/product-1/variants/rojo-m-new.webp'),
  /Supabase no confirmó las referencias/,
  'a non-empty but stale photo reference must not pass verification'
);
assert.equal(await verify(
  'products/product-1/variants/rojo-m-new.webp',
  'products/product-1/variants/rojo-m-new.webp'
), 1, 'the exact newly uploaded and persisted path is accepted');

console.log('PASS private_sandbox_variant_photo_verification_mock_regression: exact persisted variant-photo path required; stale non-empty path rejected; root admin unchanged; no bundle generated.');
