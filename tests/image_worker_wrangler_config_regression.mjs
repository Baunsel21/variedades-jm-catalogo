import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const toml = readFileSync(new URL('../infra/cloudflare/image-worker.wrangler.toml.example', import.meta.url), 'utf8');
const code = readFileSync(new URL('../infra/cloudflare/image-worker.mjs', import.meta.url), 'utf8');

assert.match(toml, /^name = "sirevya-images"$/m);
assert.match(toml, /^main = "image-worker\.mjs"$/m, 'main debe apuntar al archivo del mismo directorio.');
assert.ok(readFileSync(new URL('../infra/cloudflare/image-worker.mjs', import.meta.url)), 'image-worker.mjs debe existir junto al .example.');
assert.match(toml, /^compatibility_date = "\d{4}-\d{2}-\d{2}"$/m);
assert.match(toml, /\[\[r2_buckets\]\][\s\S]*?binding = "IMAGE_BUCKET"[\s\S]*?bucket_name = "REEMPLAZAR_CON_EL_BUCKET_ACTUAL"/,
  'El bucket debe quedar como marcador explícito; el nombre real lo aporta el propietario.');
assert.match(toml, /\[images\][\s\S]*?binding = "IMAGES"/);
for (const binding of ['IMAGE_BUCKET', 'IMAGES']) {
  assert.ok(code.includes(`env.${binding}`), `El código debe usar el binding ${binding}.`);
}
assert.match(code, /export default /, 'El worker debe exportar un handler por defecto.');
assert.ok(!/bucket_name = "(?!REEMPLAZAR_CON_EL_BUCKET_ACTUAL)/.test(toml), 'No se permite inventar un nombre de bucket.');
assert.match(toml, /nombre EXACTO; wrangler 4 ignora en silencio --config/, 'Debe documentarse el requisito del nombre wrangler.toml.');

console.log('PASS image_worker_wrangler_config_regression');
