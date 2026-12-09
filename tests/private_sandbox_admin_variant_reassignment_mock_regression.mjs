import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { patchPrivateSandboxAdminVariants } from '../scripts/private_sandbox_admin_variant_patch.mjs';

const rootAdmin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const privateAdmin = patchPrivateSandboxAdminVariants(rootAdmin);

function extractFunction(source, name) {
  const marker = `function ${name}(`;
  let start = source.indexOf(marker);
  assert.notEqual(start, -1, `missing ${name}`);
  if (source.slice(start - 6, start) === 'async ') start -= 6;
  const open = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (lineComment) {
      if (char === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') { blockComment = false; index += 1; }
      continue;
    }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = '';
      continue;
    }
    if (char === '/' && next === '/') { lineComment = true; index += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; index += 1; continue; }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  assert.fail(`unclosed function ${name}`);
}

const functions = [
  'normalizeAdminColorName',
  'variantKey',
  'normalizeVariantText',
  'normalizeVariantHex',
  'adminVariantHasProtectedData',
  'parseVariants',
  'adminVariantKeyCollisions',
  'adminVariantCollisionMessage',
  'collectVariantDraft',
  'reassignHiddenAdminVariants',
].map(name => extractFunction(privateAdmin, name));

function makeContext({ variants, rows, promptAnswer = '1' }) {
  let editorRows = rows.map(row => ({
    dataset: { varColor: row.color, varSize: row.size },
    value: String(row.stock),
  }));
  const prompts = [];
  const confirms = [];
  const alerts = [];
  const toasts = [];
  const context = vm.createContext({
    document: {
      querySelectorAll(selector) {
        return selector === '#variantEditorRows .variantAdminStock' ? editorRows : [];
      },
    },
    variantDraft: [],
    variantMemory: structuredClone(variants),
    variantEditorCollisionError: '',
    prompt(message, initialValue) { prompts.push({ message, initialValue }); return promptAnswer; },
    confirm(message) { confirms.push(message); return true; },
    alert(message) { alerts.push(String(message)); },
    toast(message) { toasts.push(String(message)); },
    renderVariantEditor(list) {
      editorRows = list.map(item => ({
        dataset: { varColor: item.color || '', varSize: item.size || '' },
        value: String(item.stock),
      }));
    },
    updateAdminVariantTotal() {},
  });
  vm.runInContext(functions.join('\n'), context);
  return { context, prompts, confirms, alerts, toasts, getRows: () => editorRows };
}

const legacyPhoto = 'products/synthetic/legacy-no-color-m.jpg';
assert.equal(
  vm.runInNewContext(functions.slice(0, 3).join('\n') + "\nvariantKey('Sin color','M')===variantKey('','M')"),
  true,
  'the legacy label and the blank color must resolve to the same canonical variant key'
);

const visibleAlias = makeContext({
  variants: [{ color: 'Sin color', size: 'M', stock: 4, image_path: legacyPhoto }],
  rows: [{ color: '', size: 'M', stock: 4 }],
});
assert.equal(visibleAlias.context.reassignHiddenAdminVariants(), false,
  'a legacy alias already visible as an uncolored row must not be transferred a second time');
assert.deepEqual(JSON.parse(JSON.stringify(visibleAlias.context.variantDraft)), [
  { color: '', size: 'M', stock: 4, image_path: legacyPhoto },
], 'collectVariantDraft must canonicalize the alias while preserving its exact stock and photo');
assert.deepEqual(JSON.parse(JSON.stringify(visibleAlias.context.variantMemory)), [
  { color: '', size: 'M', stock: 4, image_path: legacyPhoto },
], 'normalizing the active alias must leave one memory entry, not duplicate stock or photo');
assert.equal(visibleAlias.prompts.length, 0, 'an already visible alias must not prompt for another target');
assert.equal(visibleAlias.confirms.length, 0, 'an already visible alias must not trigger a transfer confirmation');

const reassigned = makeContext({
  variants: [
    { color: 'Sin color', size: 'M', stock: 4, image_path: legacyPhoto },
    { color: 'Rojo', size: 'M', stock: 2, image_path: '' },
  ],
  rows: [{ color: 'Rojo', size: 'M', stock: 2 }],
});
assert.equal(reassigned.context.reassignHiddenAdminVariants(), true,
  'a hidden legacy no-color variant can be explicitly reassigned to the active target');
assert.deepEqual(JSON.parse(JSON.stringify(reassigned.context.variantDraft)), [
  { color: 'Rojo', size: 'M', stock: 6, image_path: legacyPhoto },
], 'the explicit reassignment must add stock once and carry the compatible photo');
assert.deepEqual(JSON.parse(JSON.stringify(reassigned.context.variantMemory)), [
  { color: 'Rojo', size: 'M', stock: 6, image_path: legacyPhoto },
], 'the final memory must contain only the target variant with no duplicate source record');
assert.equal(reassigned.getRows().length, 1, 'the rendered editor must contain one target row');
assert.equal(reassigned.getRows()[0].value, '6', 'the rendered editor must show the transferred stock');
assert.equal(reassigned.prompts.length, 1, 'the hidden legacy variant must receive one explicit target prompt');
assert.equal(reassigned.confirms.length, 1, 'the stock/photo transfer must require one confirmation');
assert.equal(reassigned.alerts.length, 0, 'both valid alias flows must finish without safety alerts');

console.log('PASS private_sandbox_admin_variant_reassignment_mock_regression: “Sin color” maps to color vacío; stock y foto se conservan sin duplicación en la fila activa o al reasignar explícitamente.');
