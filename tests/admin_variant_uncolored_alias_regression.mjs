import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { patchPrivateSandboxAdminVariants } from '../scripts/private_sandbox_admin_variant_patch.mjs';

const sourceAdmin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const rootVariantKey = "function variantKey(color,size){return normalizeVariantText(color)+'||'+normalizeVariantText(size)}";
const privateVariantKey = "function variantKey(color,size){const colorKey=normalizeVariantText(color);return (colorKey==='sin color'?'':colorKey)+'||'+normalizeVariantText(size)}";
assert.ok(sourceAdmin.includes(rootVariantKey), 'admin.html raíz conserva el alias legacy sin modificación');

const privateAdmin = patchPrivateSandboxAdminVariants(sourceAdmin);
assert.ok(privateAdmin.includes(privateVariantKey), 'el build privado canoniza el alias “Sin color”');

function extractFunction(source, name) {
  const marker = `function ${name}(`;
  let start = source.indexOf(marker);
  assert.notEqual(start, -1, `Existe function ${name}.`);
  if (source.slice(start - 6, start) === 'async ') start -= 6;
  const open = source.indexOf('{', start);
  assert.notEqual(open, -1, `La función ${name} tiene cuerpo.`);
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
  assert.fail(`No se pudo cerrar la función ${name}.`);
}

const helpers = ['variantKey', 'normalizeVariantText', 'normalizeAdminColorName']
  .map(name => extractFunction(privateAdmin, name));
const context = vm.createContext({});
vm.runInContext(helpers.join('\n'), context);
assert.equal(context.variantKey('', 'M'), context.variantKey('Sin color', 'M'),
  'el administrador privado usa una sola clave para blanco y el alias legacy');

console.log('PASS admin_variant_uncolored_alias_regression: admin.html raíz intacto; el build privado canoniza “Sin color”.');
