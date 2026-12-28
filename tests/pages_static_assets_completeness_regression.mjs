// Toda hoja, script o imagen local referenciada por las páginas publicadas (portada y
// tienda de pruebas /sandbox/) debe estar en las listas que generate_product_seo.mjs
// copia a GitHub Pages. Sin esto, producción responde 404 para esos recursos.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);
const src = fs.readFileSync('scripts/generate_product_seo.mjs', 'utf8');
function list(name) {
  const i = src.indexOf(`const ${name} = [`);
  assert.ok(i >= 0, `Falta la lista ${name} en generate_product_seo.mjs.`);
  const j = src.indexOf('];', i);
  return new Set([...src.slice(i, j).matchAll(/'([^']+)'/g)].map(m => m[1]));
}
const rootFiles = list('STATIC_FILES');
const sandboxFiles = new Set([...list('SANDBOX_STATIC_FILES')].map(f => `sandbox/${f}`));
const EXT = /\.(js|mjs|css|webp|png|svg|json|ico|jpg|jpeg|woff2?|txt|xml)$/i;

function refsOf(text) {
  const out = new Set();
  for (const m of text.matchAll(/(?:src|href|url\(|from\s+|import\()\s*[="']?\s*["']([^"'\s)]+)/g)) {
    const u = m[1].split('?')[0].split('#')[0];
    if (!u || /^(https?:|data:|mailto:|tel:|\/\/|\/rest|\/rpc|\/auth)/.test(u) || !EXT.test(u)) continue;
    out.add(u);
  }
  return [...out];
}

for (const page of ['index.html', 'sandbox/index.html']) {
  const isSandbox = page.startsWith('sandbox/');
  const queue = refsOf(fs.readFileSync(page, 'utf8'));
  const seen = new Set();
  const missing = [];
  while (queue.length) {
    const r = queue.shift().replace(/^\//, '');
    if (seen.has(r)) continue;
    seen.add(r);
    const file = isSandbox && !r.startsWith('sandbox/') && fs.existsSync(`sandbox/${r}`) ? `sandbox/${r}` : r;
    assert.ok(fs.existsSync(file), `${page} referencia un archivo que no existe en el repositorio: ${file}`);
    if (file.startsWith('assets/')) continue;
    const published = isSandbox ? sandboxFiles.has(file) || rootFiles.has(file) : rootFiles.has(file);
    if (!published) missing.push(file);
    if (/\.(css|m?js)$/.test(file)) queue.push(...refsOf(fs.readFileSync(file, 'utf8')));
  }
  assert.deepEqual(missing, [], `${page}: estos recursos referenciados no se publican en GitHub Pages`);
}
assert.ok(rootFiles.has('sirevya-official-homepage.js'), 'El renderizador editorial de la portada se publica.');
for (const f of ['sandbox/storefront-homepage.css', 'sandbox/storefront-homepage.js', 'sandbox/storefront-experience.css']) {
  assert.ok(sandboxFiles.has(f), `La tienda de pruebas publicada incluye ${f}.`);
}
console.log('PASS pages_static_assets_completeness_regression: GitHub Pages publica todos los recursos locales de index.html y sandbox/index.html.');
