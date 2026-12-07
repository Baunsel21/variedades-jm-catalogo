import assert from 'node:assert/strict';
import fs from 'node:fs';

const context = fs.readFileSync('docs/SIREVYA_CONTEXT.md', 'utf8');
const start = fs.readFileSync('docs/SIREVYA_START_HERE.md', 'utf8');
const handoff = fs.readFileSync('docs/SIREVYA_PARALLEL_HANDOFF_20261206.md', 'utf8');

// Cross-chat entry points must stay linked and explicit.
assert.match(start, /SIREVYA_CONTEXT\.md/);
assert.match(start, /SIREVYA_PARALLEL_HANDOFF_20261206\.md/);
assert.match(context, /«Lee el contexto de Sirevya y continúa»/);
assert.match(context, /No pedir al usuario que repita información/);

// Keep the active branch and PR discoverable.
for (const source of [context, start]) {
  assert.match(source, /Baunsel21\/variedades-jm-catalogo/);
  assert.match(source, /assist\/sirevya-homepage-admin-layout-preview-20261206/);
  assert.match(source, /PR #159/);
  assert.match(source, /PR #160/);
}

// Protect the explicit Production, Wompi, inventory, and deployment boundaries.
for (const required of [
  'No modificar ni desplegar Producción',
  'No merge',
  'Wompi',
  'inventario',
  'No borrar imágenes/objetos reales',
  'Manus 2.0'
]) assert.ok(context.includes(required), `Master context must preserve: ${required}`);

for (const required of [
  'Worker Cloudflare R2',
  'Prueba Android física',
  'preview',
  'administrador privado Sandbox',
  'contenido comercial real aprobado'
]) assert.ok(context.includes(required), `Master context must retain open work: ${required}`);

// The handoff must record the latest CI resolution rather than leaving the earlier pending note as final state.
assert.match(handoff, /#47740058462[\s\S]*?SUCCESS/);
assert.match(handoff, /queda supersedida/);
assert.match(context, /#47740058462/);

console.log('PASS sirevya_context_docs_regression: cross-chat entry points, current branch/PR references, safety boundaries, open tasks and CI evidence are present.');
