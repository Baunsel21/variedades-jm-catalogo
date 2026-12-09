import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { patchPrivateSandboxR2DeleteResponseGuard } from '../scripts/private_sandbox_admin_r2_delete_response_guard_patch.mjs';

const rootAdmin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const privateAdmin = patchPrivateSandboxR2DeleteResponseGuard(rootAdmin);

assert.ok(rootAdmin.includes('try{return JSON.parse(body)}catch{return {ok:true,deleted:0}}'),
  'the protected root admin remains the source and is not rewritten');
assert.ok(privateAdmin.includes("return parseConfirmedAdminR2DeleteResponse(body,'No se pudo confirmar la limpieza de imágenes del producto',true)"),
  'product cleanup requires a validated Worker response and pending list');
assert.ok(privateAdmin.includes("return parseConfirmedAdminR2DeleteResponse(body,'No se pudo confirmar la eliminación de la imagen',false)"),
  'single-image deletion requires a validated Worker response');
assert.doesNotMatch(privateAdmin, /try\{return JSON\.parse\(body\)\}catch\{return \{ok:true,deleted:[01]\}\}/,
  'malformed 2xx responses no longer become synthetic deletion success');

function extractFunction(source, name) {
  const marker = `function ${name}(`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1);
  const open = source.indexOf('{', start);
  let depth = 0, quote = '', escaped = false;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch === '{') depth += 1;
    if (ch === '}') { depth -= 1; if (depth === 0) return source.slice(start, i + 1); }
  }
  assert.fail('unterminated function');
}

const helper = extractFunction(privateAdmin, 'parseConfirmedAdminR2DeleteResponse');
const context = vm.createContext({});
vm.runInContext(helper, context);
const parse = context.parseConfirmedAdminR2DeleteResponse;

const productResult = { ok: true, deleted: 2, preserved: 1, pending: [] };
assert.deepEqual(JSON.parse(JSON.stringify(parse(JSON.stringify(productResult), 'product cleanup', true))), productResult);
const imageResult = { ok: true, deleted: 1, alreadyDeleted: false };
assert.deepEqual(JSON.parse(JSON.stringify(parse(JSON.stringify(imageResult), 'image delete', false))), imageResult);
assert.throws(() => parse('<html>gateway error</html>', 'product cleanup', true), /formato inválido/);
assert.throws(() => parse('', 'product cleanup', true), /formato inválido/);
assert.throws(() => parse(JSON.stringify({ ok: false, deleted: 0, pending: [] }), 'product cleanup', true), /no confirmó/);
assert.throws(() => parse(JSON.stringify({ ok: true, pending: [] }), 'product cleanup', true), /no confirmó/);
assert.throws(() => parse(JSON.stringify({ ok: true, deleted: -1 }), 'image delete', false), /no confirmó/);
assert.throws(() => parse(JSON.stringify({ ok: true, deleted: 0 }), 'product cleanup', true), /no confirmó/);

console.log('PASS admin_r2_delete_response_guard_regression: valid Worker responses accepted; malformed, incomplete, false and negative results fail closed; root admin unchanged.');
