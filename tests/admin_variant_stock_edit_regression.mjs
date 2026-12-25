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
].join('\n'), context);

const current = [{ color: 'Rojo', size: 'M', stock: 2, image_path: '' }];
const hidden = [{ color: 'Rojo', size: 'Única', stock: 2, image_path: '' }];
const restored = JSON.parse(JSON.stringify(context.restoreProtectedAdminVariants(current, hidden)));
assert.deepEqual(restored, [
  { color: 'Rojo', size: 'M', stock: 2, image_path: '' },
  { color: 'Rojo', size: 'Única', stock: 2, image_path: '' },
], 'Agregar M conserva la variante Única que todavía tiene stock.');
assert.equal(restored.reduce((sum, variant) => sum + variant.stock, 0), 4,
  'La edición no pierde las unidades de la variante que quedó temporalmente oculta.');

const withPhotoAndHex = context.restoreProtectedAdminVariants(current, [
  { color: 'Rojo', size: 'Única', stock: 0, image_path: 'products/synthetic/legacy.webp', color_hex: '#D7263D' },
]);
assert.deepEqual(JSON.parse(JSON.stringify(withPhotoAndHex[1])), {
  color: 'Rojo', size: 'Única', stock: 0, image_path: 'products/synthetic/legacy.webp', color_hex: '#d7263d',
}, 'La preservación también mantiene foto y HEX de la variante protegida.');

assert.match(admin, /restoreProtectedAdminVariants\(variantDraft,hiddenData\)/,
  'El guardado reincorpora variantes protegidas antes de persistir.');
assert.match(admin, /La edición continuará sin perder unidades/,
  'El administrador recibe una explicación cuando se conserva stock oculto.');
assert.doesNotMatch(admin, /No se guardó: la variante \$\{hiddenStock\.color/,
  'La antigua regla que bloqueaba toda edición con stock oculto fue retirada.');

console.log('admin_variant_stock_edit_regression: PASS (agregar talla conserva variantes ocultas con stock, fotos y HEX).');
