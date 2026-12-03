import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const start = admin.indexOf('async function uploadProductImages(');
assert.notEqual(start, -1, 'uploadProductImages must exist');

const endMarker = '\n return added;\n}';
const end = admin.indexOf(endMarker, start);
assert.notEqual(end, -1, 'uploadProductImages must retain its normal gallery return path');

const uploadFunction = admin.slice(start, end + endMarker.length);
const forcedConversions = uploadFunction.match(/uploadImageToR2\(path,file,isCurrent,\{forceWebp:true\}\)/g) || [];

assert.equal(
  forcedConversions.length,
  2,
  'Both the legacy single-image fallback and the normal product gallery must force WebP conversion',
);
assert.doesNotMatch(
  uploadFunction,
  /uploadImageToR2\(path,file,isCurrent\)/,
  'No product gallery upload may bypass the WebP conversion path',
);
assert.match(admin, /options\?\.forceWebp\?await prepareProductImageForUpload\(file\)/);
assert.match(admin, /sniffAdminImageMime\(outputBytes\)!=='image\/webp'/);

console.log('admin_product_gallery_webp_regression: PASS (all product gallery uploads force validated WebP bytes).');
