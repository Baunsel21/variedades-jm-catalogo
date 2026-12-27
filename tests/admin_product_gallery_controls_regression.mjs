import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const catalog = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

assert.match(admin, /async function moveExistingProductPhoto\(/, 'El editor debe permitir reordenar fotos guardadas.');
assert.match(admin, /async function setPrimaryProductPhoto\(/, 'El editor debe permitir seleccionar la foto principal.');
assert.ok(admin.includes('onclick="moveExistingProductPhoto(${i},-1)"'), 'El control debe permitir subir una foto.');
assert.ok(admin.includes('onclick="moveExistingProductPhoto(${i},1)"'), 'El control debe permitir bajar una foto.');
assert.ok(admin.includes('onclick="setPrimaryProductPhoto(${i})"'), 'El control debe permitir establecer la foto principal.');
assert.ok(admin.includes("true,row.sort_order));"), 'La galería conserva el orden recibido desde Supabase.');
assert.match(admin, /sortOrder:item\.sortOrder/, 'El editor conserva el orden recibido desde Supabase.');

const uploadStart = admin.indexOf('async function uploadProductImages(');
const uploadEnd = admin.indexOf('let productPreviewObjectUrls=[];', uploadStart);
const uploadFunction = uploadStart >= 0 && uploadEnd > uploadStart ? admin.slice(uploadStart, uploadEnd) : '';
assert.ok(uploadFunction, 'Debe existir la función de subida actual.');
assert.match(uploadFunction, /order\("sort_order",\{ascending:false\}\)\.limit\(1\)\.maybeSingle\(\)/, 'La nueva carga consulta el último orden existente.');
assert.match(uploadFunction, /sort_order:savedSortOrder/, 'Las fotos nuevas se anexan después de las fotos existentes.');
assert.doesNotMatch(uploadFunction, /sort_order:i\}/, 'No se reinicia el orden de la galería con cada carga.');

const primaryFunction = admin.match(/async function setPrimaryProductPhoto\([\s\S]*?\n\}/)?.[0];
assert.ok(primaryFunction, 'Función de cambio de foto principal.');
assert.match(primaryFunction, /saveAdminProductCompareAndSwap\(productId,editingProductSnapshot,\{image_url:photo\.path\},isEditorCurrent\)/,
  'La selección compara el snapshot y no sobrescribe una imagen principal concurrente.');
assert.doesNotMatch(primaryFunction, /from\(['"]products['"]\)\.update\(\{image_url:photo\.path\}\)/,
  'La imagen principal no se guarda con un update ciego por id.');
assert.match(primaryFunction, /from\('product_images'\)\.insert\(/, 'La foto principal anterior se conserva en la galería cuando no tenía fila propia.');
assert.match(primaryFunction, /notifyPublicCatalogChanged\('product-images-changed'/, 'La tienda recibe la actualización después de confirmar el cambio.');

const productImagesFunction = catalog.match(/function productImages\(p\)\{[\s\S]*?\n\}/)?.[0];
assert.ok(productImagesFunction, 'Debe existir el normalizador de galería del catálogo.');
const context = vm.createContext({ publicImage: value => String(value || '') });
vm.runInContext(productImagesFunction, context);
assert.deepEqual(
  Array.from(context.productImages({ image_url: 'primary.webp', image_paths: ['gallery-a.webp', 'gallery-b.webp'] })),
  ['primary.webp', 'gallery-a.webp', 'gallery-b.webp'],
  'La foto principal debe aparecer primero, seguida por la galería.'
);
assert.deepEqual(
  Array.from(context.productImages({ image_url: 'same.webp', image_paths: ['same.webp', 'second.webp'] })),
  ['same.webp', 'second.webp'],
  'La foto principal no debe duplicarse si ya está incluida en image_paths.'
);
assert.deepEqual(
  Array.from(context.productImages({ image_paths: ['first.webp', 'second.webp'] })),
  ['first.webp', 'second.webp'],
  'Los productos antiguos con solo image_paths siguen funcionando.'
);

console.log('PASS: product gallery ordering, primary selection, append order and public primary-image retention.');
