import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const oneLineFunction = name => {
  const line = admin.split('\n').find(value => value.startsWith('function ' + name + '('));
  assert.ok(line, 'missing admin helper: ' + name);
  return line;
};
const blockFunction = (name, nextName) => {
  const start = admin.indexOf('function ' + name + '(');
  assert.ok(start >= 0, 'missing admin helper: ' + name);
  const end = admin.indexOf('function ' + nextName + '(', start);
  assert.ok(end > start, 'missing boundary after admin helper: ' + name);
  return admin.slice(start, end).trim();
};

const runtime = [
  oneLineFunction('normalizeAdminColorName'),
  oneLineFunction('variantKey'),
  oneLineFunction('normalizeVariantText'),
  oneLineFunction('normalizeVariantHex'),
  oneLineFunction('validAdminProductColorName'),
  oneLineFunction('adminVariantHasProtectedData'),
  oneLineFunction('adminVariantKeyCollisions'),
  blockFunction('parseVariants', 'availableQuantity'),
  blockFunction('resolveAdminVariantColors', 'repairAdminVariantConflicts'),
].join('\n\n');

const context = {};

vm.runInNewContext(runtime, context, { timeout: 1000 });
const resolve = (rows, colors, chooser) => context.resolveAdminVariantColors(rows, colors, chooser);

const legacyRows = [
  { color: '', size: 'S', stock: 2, image_path: 'products/corset-negro-s.webp', color_hex: '#000000' },
  { color: 'Sin color', size: 'S', stock: 3, image_path: 'products/corset-blanco-s.webp', color_hex: '#FFFFFF' },
  { color: '', size: 'M', stock: 5, image_path: 'products/corset-m.webp', color_hex: '#AA2233' },
  { color: 'Negro', size: 'L', stock: 4, image_path: 'products/corset-negro-l.webp', color_hex: '#101010' },
];
const original = JSON.parse(JSON.stringify(legacyRows));
const assignedColors = [];
const resolved = resolve(legacyRows, ['Negro', 'Blanco'], ({ variant, row, options }) => {
  const chosen = row === 3 ? 'Blanco' : options[0];
  assignedColors.push({ row, size: variant.size, chosen, options });
  return chosen;
});
assert.equal(resolved.ok, true, 'legacy colorless variants can be explicitly assigned');
assert.equal(context.adminVariantKeyCollisions(resolved.variants).length, 0);
assert.deepEqual(Array.from(resolved.variants, row => row.color), ['Negro', 'Blanco', 'Blanco', 'Negro']);
assert.deepEqual(Array.from(resolved.variants, row => row.stock), [2, 3, 5, 4],
  'the resolver preserves every row stock quantity without summing duplicate sizes');
assert.deepEqual(Array.from(resolved.variants, row => row.image_path), original.map(row => row.image_path),
  'the resolver keeps each separate variant photo attached to its original row');
assert.deepEqual(Array.from(resolved.variants, row => row.color_hex), ['#000000', '#ffffff', '#aa2233', '#101010'],
  'the resolver keeps every individual HEX value');
assert.equal(legacyRows[0].color, original[0].color,
  'the input inventory remains immutable until the administrator confirms and saves');
assert.equal(resolved.variants[0].color, 'Negro');
assert.equal(resolved.variants[1].color, 'Blanco',
  'the second uncolored row of the same size automatically takes the only remaining non-colliding selected color');
assert.deepEqual(assignedColors.map(row => row.row), [1, 3],
  'the administrator is prompted only where multiple valid color choices remain');

const coloredDuplicateRows = [
  { color: 'Negro', size: 'S', stock: 1, image_path: 'one.webp' },
  { color: 'Negro', size: 'S', stock: 2, image_path: 'two.webp' },
];
const duplicateResolved = resolve(coloredDuplicateRows, ['Negro', 'Blanco']);
assert.equal(duplicateResolved.ok, true, 'an existing normalized duplicate is resolved to a distinct selected color');
assert.deepEqual(Array.from(duplicateResolved.variants, row => row.color), ['Negro', 'Blanco']);
assert.deepEqual(Array.from(duplicateResolved.variants, row => row.stock), [1, 2]);
assert.deepEqual(Array.from(duplicateResolved.variants, row => row.image_path), ['one.webp', 'two.webp']);

const insufficientRows = [
  { color: '', size: 'S', stock: 2, image_path: 's1.webp' },
  { color: '', size: 'S', stock: 3, image_path: 's2.webp' },
  { color: '', size: 'S', stock: 4, image_path: 's3.webp' },
];
const insufficient = resolve(insufficientRows, ['Negro', 'Blanco'], ({ options }) => options[0]);
assert.equal(insufficient.ok, false);
assert.equal(insufficient.reason, 'insufficient-colors');
assert.deepEqual(insufficientRows.map(row => row.stock), [2, 3, 4],
  'not enough distinct colors never causes the source inventory to be merged or changed');

const cancelled = resolve(legacyRows, ['Negro', 'Blanco'], () => null);
assert.equal(cancelled.ok, false);
assert.equal(cancelled.reason, 'cancelled');

const applyStart = admin.indexOf('function applyAdminColorPaletteSelection()');
const applyEnd = admin.indexOf('function updateAdminVariantTotal()', applyStart);
assert.ok(applyStart >= 0 && applyEnd > applyStart, 'the live color palette change handler exists');
const applyHandler = admin.slice(applyStart, applyEnd);
assert.doesNotMatch(applyHandler, /if\(variantEditorCollisionError\)\{alert\(variantEditorCollisionError\);return\}/,
  'a pre-existing duplicate must not disable the color palette that is needed to repair it');
assert.match(applyHandler, /repairAdminVariantConflicts\(selected\)/,
  'the palette passes the newly selected colors into the safe legacy repair flow');
assert.match(admin, /legacyUnassigned=colors\.length>0&&uncoloredAdminVariants\(prior\)\.length>0/,
  'the editor exposes an explicit repair action when colorless variants remain');
assert.match(admin, /adminLegacyVariantAssignmentConfirmed/,
  'the repair flow confirms before relabeling protected variant rows');
assert.match(admin, /Se conservarán exactamente sus unidades, fotos y HEX/,
  'the administrator is told that each variant keeps its stock, photos and HEX');
assert.ok(admin.includes(".join('\\n')"),
  'the legacy assignment prompt renders each color choice on its own readable line.');
assert.ok(admin.includes("'.\\nTalla:"),
  'the legacy assignment prompt separates the row number from its stock/photo/HEX details with real line breaks.');

console.log('admin_variant_legacy_color_resolution_regression: PASS (distinct legacy rows assigned to selected colors; stock, photos and HEX preserved; insufficient colors and cancel fail closed; palette remains usable).');
