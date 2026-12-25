import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
function extractFunction(signature) {
  const start = admin.indexOf(signature);
  assert.notEqual(start, -1, `missing ${signature}`);
  const open = admin.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < admin.length; index += 1) {
    if (admin[index] === '{') depth += 1;
    if (admin[index] === '}') {
      depth -= 1;
      if (depth === 0) return admin.slice(start, index + 1);
    }
  }
  assert.fail(`unclosed ${signature}`);
}

const context = vm.createContext({});
vm.runInContext([
  extractFunction('function normalizeAdminColorName('),
  extractFunction('function variantKey('),
  extractFunction('function normalizeVariantText('),
  extractFunction('function normalizeVariantHex('),
  extractFunction('function adminVariantHasProtectedData('),
  extractFunction('function parseVariants('),
  extractFunction('function restoreProtectedAdminVariants('),
  extractFunction('function reassignLegacyAdminVariants('),
].join('\n'), context);

const current = [{ color: 'Rojo', size: 'M', stock: 2, image_path: '' }];
const hidden = [{ color: 'Rojo', size: 'Única', stock: 2, image_path: '' }];
const reassigned = context.reassignLegacyAdminVariants(current, hidden);
assert.equal(reassigned.remapped.length, 1, 'La variante sin talla se reasigna a M cuando conserva el mismo stock.');
const restored = JSON.parse(JSON.stringify(reassigned.variants));
assert.deepEqual(restored, [
  { color: 'Rojo', size: 'M', stock: 2, image_path: '' },
], 'Los mismos dos artículos pasan de Única a M, sin crear una segunda variante.');
assert.equal(restored.reduce((sum, variant) => sum + variant.stock, 0), 2,
  'La edición conserva exactamente dos unidades totales.');

const withPhotoAndHex = context.reassignLegacyAdminVariants([{ color: 'Rojo', size: 'M', stock: 2, image_path: '' }], [
  { color: 'Rojo', size: 'Única', stock: 2, image_path: 'products/synthetic/legacy.webp', color_hex: '#D7263D' },
]).variants;
assert.deepEqual(JSON.parse(JSON.stringify(withPhotoAndHex[0])), {
  color: 'Rojo', size: 'M', stock: 2, image_path: 'products/synthetic/legacy.webp', color_hex: '#d7263d',
}, 'La preservación también mantiene foto y HEX de la variante protegida.');

assert.match(admin, /reassignLegacyAdminVariants\(variantDraft,hiddenData\)/,
  'El guardado reasigna una variante legacy sin talla a la talla nueva.');
assert.match(admin, /Se reasignó el stock existente/,
  'El administrador recibe una explicación de que se conservaron las mismas unidades.');
assert.match(admin, /restoreProtectedAdminVariants\(variantMemory\.filter/,
  'La memoria del editor elimina la fila legacy solo después de transferir sus datos.');
assert.doesNotMatch(admin, /No se guardó: la variante \$\{hiddenStock\.color/,
  'La antigua regla que bloqueaba toda edición con stock oculto fue retirada.');

console.log('admin_variant_stock_edit_regression: PASS (los mismos artículos pasan de Única a M sin duplicar stock y conservan fotos/HEX).');
