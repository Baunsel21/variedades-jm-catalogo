import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const start = admin.indexOf('async function uploadProductImages(');
assert.notEqual(start, -1, 'uploadProductImages must exist');
const end = admin.indexOf('\nlet productPreviewObjectUrls=', start);
assert.notEqual(end, -1, 'uploadProductImages must end before its preview state');
const uploadFunction = admin.slice(start, end);
const forcedConversions = uploadFunction.match(/uploadImageToR2\(path,file,isCurrent,\{forceWebp:true,onUploadAttemptKey:trackUploadedKey,onUploadedKey:trackUploadedKey\}\)/g) || [];

assert.equal(
  forcedConversions.length,
  2,
  'Both the legacy single-image fallback and the normal product gallery must force WebP and track their candidate R2 key',
);
assert.doesNotMatch(
  uploadFunction,
  /uploadImageToR2\(path,file,isCurrent\)/,
  'No product gallery upload may bypass the WebP conversion and tracking path',
);
assert.match(uploadFunction, /sb\.from\("product_images"\)\.insert\(toInsert\)\.select\("image_path"\)/,
  'new gallery references must be inserted in one batch statement');
assert.match(uploadFunction, /const confirmed=await sb\.from\("product_images"\)/,
  'the gallery batch must be read back and confirmed before the upload is reported successful');
assert.match(uploadFunction, /const fingerprint=await uploadFileFingerprint\(file\)/,
  'the same selected bytes must map to the same deterministic object key on retry');
assert.match(uploadFunction, /const existingPaths=new Set\(existing\.data\.map\(row=>imageObjectKey\(row\.image_path\)\)\)/,
  'retry must identify a gallery reference already present for the deterministic key');
assert.match(uploadFunction, /const toInsert=added\.filter\(row=>!existingPaths\.has\(row\.image_path\)\)/,
  'retry of an already referenced file must not insert another gallery row');
assert.match(admin, /options\?\.forceWebp\?await prepareProductImageForUpload\(file\)/);
assert.match(admin, /sniffAdminImageMime\(outputBytes\)!=='image\/webp'/);

const uploaderStart = admin.indexOf('async function uploadImageToR2(');
const uploaderEnd = admin.indexOf('\nasync function deleteProductImagesFromR2(', uploaderStart);
assert.ok(uploaderStart >= 0 && uploaderEnd > uploaderStart, 'the R2 uploader declaration must be present');
const r2Uploader = admin.slice(uploaderStart, uploaderEnd);
const candidateKeyAt = r2Uploader.indexOf("options.onUploadAttemptKey(uploadPath)");
const putAt = r2Uploader.indexOf('method:"PUT"');
assert.ok(candidateKeyAt >= 0 && putAt > candidateKeyAt,
  'the deterministic object key must be tracked before PUT so a lost response can still be compensated');
assert.match(r2Uploader, /if\(res\?\.ok&&typeof options\?\.onUploadedKey==='function'\)options\.onUploadedKey\(uploadPath\)/,
  'the successful PUT path must also be recorded before reading the response body');

console.log('admin_product_gallery_webp_regression: PASS (WebP, pre-PUT R2 tracking, atomic gallery batch, and DB confirmation).');
