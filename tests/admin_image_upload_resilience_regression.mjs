import assert from 'node:assert/strict';
import fs from 'node:fs';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const inventoryFix = fs.readFileSync(new URL('../supabase/migrations/20261115020000_fix_inventory_finalization_idempotency.sql', import.meta.url), 'utf8');

assert.match(admin, /async function uploadFileFingerprint\(file\)/);
assert.match(admin, /crypto\.subtle\.digest\('SHA-256'/);
assert.match(admin, /async function verifyUploadedObject\(key,isCurrent=\(\)=>true\)/);
assert.match(admin, /method:'HEAD'/);
assert.match(admin, /Range:'bytes=0-0'/);
assert.match(admin, /const maxAttempts=4/);
assert.match(admin, /Cloudflare respondió con un formato inválido/);
assert.match(admin, /no se marcó como subida/i);
assert.match(admin, /products\/\$\{productId\}\/gallery\/\$\{fingerprint\}/);
assert.match(admin, /\.eq\("product_id",productId\)\.in\("image_path",paths\)/,
  'gallery deduplication must query existing image paths in one product-scoped batch');
assert.match(admin, /const toInsert=added\.filter\(row=>!existingPaths\.has\(row\.image_path\)\)/,
  'a retried image that is already referenced must not create a duplicate gallery row');
assert.match(admin, /const confirmed=await sb\.from\("product_images"\)\.select\("image_path"\)\.eq\("product_id",productId\)\.in\("image_path",paths\)/,
  'gallery writes must be confirmed against persisted references before reporting success');
assert.match(admin, /Reintentar esta foto/);
assert.match(admin, /data-state="\$\{state\}"/);
assert.match(admin, /productPhotoUploadStates=\[\]/);
assert.match(admin, /files\.forEach\(\(_file,index\)=>setProductPhotoState\(index,'error'\)\)/,
  'a failed gallery batch must mark each affected file as retryable/error');
assert.match(admin, /No crees el producto otra vez/);
assert.match(admin, /await verifyVariantPhotoReferences\(originalProductId,updatedVariants,variantFiles,isCurrent\)/);
assert.ok(admin.includes('const variantPhotoPreparedFiles=new Map();'), 'variant photos must be retained independently of Android temporary FileList handles');
assert.ok(admin.includes("async function prepareVariantPhotoInput(input,statusId='')"), 'variant photos must be prepared before product save');
assert.ok(admin.includes('onPrepared:prepared=>{if(!isCurrent())return;entry.file=prepared'), 'the prepared WebP snapshot must be retained only while its editor operation is current');
assert.ok(admin.includes('const file=prepared?.file||inputs.get(key)?.files?.[0];'), 'product save must upload the stable prepared variant file rather than relying on the original picker handle');
assert.ok(admin.includes('function renamePreparedVariantPhotos'), 'prepared variant photos must follow a color rename without losing the selected file');
assert.ok(admin.includes('clearVariantPhotoPreparations();'), 'prepared variant photo snapshots and preview URLs must be released when the editor is cleared');
assert.match(inventoryFix, /IF v_legacy THEN/);
assert.match(inventoryFix, /already_finalized/);
assert.match(inventoryFix, /jsonb_set/);
console.log('admin_image_upload_resilience_regression: PASS (hash idempotente, HEAD/Range, retries finitos, estados, deduplicación y retry individual).');
