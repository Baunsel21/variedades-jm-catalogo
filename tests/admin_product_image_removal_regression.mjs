import assert from 'node:assert/strict';
import fs from 'node:fs';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

function extractFunction(source, name) {
  let start = source.indexOf('async function ' + name + '(');
  if (start < 0) start = source.indexOf('function ' + name + '(');
  assert.notEqual(start, -1, 'missing function ' + name);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.fail('unclosed function ' + name);
}

const saveProduct = extractFunction(admin, 'guardarProducto');
const removeGuidePhoto = extractFunction(admin, 'removeSizeGuidePhoto');
const removeProductPhoto = extractFunction(admin, 'eliminarFotoProducto');
const orphanImageCleanup = extractFunction(admin, 'deleteOrphanedAdminProductImageIfUnreferenced');

assert.match(removeGuidePhoto, /input\.value\s*=\s*['"]['"]/,
  'removing the size-guide photo must clear the file picker without selecting a replacement');
assert.match(removeGuidePhoto, /editingSizeGuideImagePath\s*=\s*['"]['"]/,
  'removing the size-guide photo must clear the old image reference in editor state');
assert.match(removeGuidePhoto, /sizeGuideImageRemoveRequested\s*=\s*true/,
  'the save flow must distinguish explicit removal from an unchanged image');

assert.match(saveProduct, /const files=\[\.\.\.\(\$\('pFoto'\)\.files\|\|\[\]\)\]/,
  'product upload files must come only from the current file picker selection');
assert.match(saveProduct, /const sizeGuideFile=\$\("pGuiaTallasFoto"\)\?\.files\?\.\[0\]\|\|null/,
  'size-guide upload must use only an actually selected file');
assert.match(saveProduct, /const selectedUploadFiles=\[\.\.\.files,sizeGuideFile,\.\.\.Object\.values\(variantFiles\)\]\.filter\(Boolean\)/,
  'absent files from a remove-only edit must never enter the read/convert pipeline');
assert.match(saveProduct, /size_guide_image:sizeGuideImageRemoveRequested\?"":existingGuideImage/,
  'explicit size-guide removal must save an empty reference without requiring a new image');
assert.match(saveProduct, /for\(const file of selectedUploadFiles\)await prepareProductImageForUpload\(file\)/,
  'only selected, truthy replacement files may be snapshotted and converted');

assert.match(removeProductPhoto, /const photo=editingProductImages\[index\]/,
  'gallery removal must operate on the existing selected gallery record, not a new file');
assert.match(removeProductPhoto, /if\(removingPrimary\)[\s\S]*?saveAdminProductCompareAndSwap\(productId,editingProductSnapshot,\{image_url:nextPrimary\},isEditorCurrent\)/,
  'the main product reference must use the loaded snapshot before deleting the old primary image');
assert.match(removeProductPhoto, /saveAdminProductCompareAndSwap\(productId,primarySnapshotAfterChange,\{image_url:oldPrimary\},isEditorCurrent\)/,
  'a failed reference removal may roll back only if the CAS version is still unchanged');
assert.doesNotMatch(removeProductPhoto, /from\(['"]products['"]\)\.update\(\{image_url:/,
  'changing or rolling back the main image must not use an unconditional product update');
assert.match(removeProductPhoto, /if\(photo\.inGallery\)[\s\S]*?sb\.from\('product_images'\)\.delete\(\)/,
  'gallery references must be removed through the authenticated database path');
assert.match(removeProductPhoto, /removed\.data\.length===0/,
  'a zero-row gallery delete must not be treated as successful');
assert.match(removeProductPhoto,
  /if\(!referenceRemovalConfirmed\)throw new Error[\s\S]*?deleteOrphanedAdminProductImageIfUnreferenced\(productId,photo\.path,isEditorCurrent\)/,
  'reference scanning may start only after Supabase confirms the reference change');
assert.match(orphanImageCleanup, /return \{skipped:true,reason:'atomic-delete-unavailable'\}/,
  'the browser-only path retains the R2 object when it cannot atomically coordinate references and deletion');
assert.doesNotMatch(removeProductPhoto, /deleteSingleProductImageFromR2\(/,
  'the editor must not call the legacy physical-delete helper directly');
assert.doesNotMatch(orphanImageCleanup, /\.delete\(|deleteSingleProductImageFromR2\(|uploadImageToR2\(/,
  'the cleanup scan must not issue physical delete or upload operations');
assert.match(removeProductPhoto, /editingProductImages\.splice\(index,1\)/,
  'the visible gallery must update after the confirmed reference change');
assert.doesNotMatch(removeProductPhoto, /snapshotAdminUploadFile|prepareProductImageForUpload|uploadProductImages/,
  'deleting an existing photo must never read, convert or upload a missing replacement file');

console.log('PASS: admin product image removal is separated from upload; remove-only edits skip Android file reads and WebP conversion.');
