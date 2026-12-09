import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = process.cwd();
const output = path.join(root, 'dist', 'configurable-home-preview');
const read = (file) => fs.readFile(path.join(root, file), 'utf8');
const ensure = async (file, value) => {
  const target = path.join(output, file);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, value);
};
const copy = async (source, target = source) => {
  const stat = await fs.lstat(path.join(root, source));
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Unsafe preview input: ${source}`);
  await ensure(target, await fs.readFile(path.join(root, source)));
};

const sourceMain = await read('index.html');
const sourceSandbox = await read('sandbox/index.html');
const snapshot = JSON.parse(await read('sandbox/_preview/catalog.json'));
if (!Array.isArray(snapshot) || snapshot.length > 100) throw new Error('Invalid local public snapshot');
if (!/sirevya-environment["']\s+content=["']sandbox/.test(sourceSandbox)) throw new Error('Sandbox marker missing');
const sandboxUrl = sourceSandbox.match(/const\s+SUPABASE_URL\s*=\s*["']([^"']+)/)?.[1];
const sandboxKey = sourceSandbox.match(/const\s+SUPABASE_(?:ANON_)?KEY\s*=\s*["']([^"']+)/)?.[1];
if (sandboxUrl !== 'https://xfrxvpzmderenmudegqt.supabase.co' || !sandboxKey) throw new Error('Expected Sandbox public client configuration');

// Only this dedicated, disposable output is replaced. Existing dist/ outputs are preserved.
await fs.mkdir(output, { recursive: true });
const files = ['sirevya-official-homepage.js', 'sirevya-official-finish.css', 'sirevya-category-view-router.js',
  'sandbox/storefront-homepage.js', 'sandbox/storefront-homepage.css',
  'assets/sirevya-home-hero.webp', 'logo-sirevya.webp', 'logo-sirevya-circular.webp',
  'assets/pwa/icon-192.png', 'assets/pwa/icon-512.png',
  'preguntas-frecuentes.html', 'politica-privacidad.html', 'cambios-devoluciones.html'];
for (const file of files) await copy(file);
await copy('sandbox/_preview/catalog.json', 'preview-catalog.json');

let html = sourceMain
  .replace(/<link\b[^>]*rel=["'](?:preconnect|dns-prefetch|canonical|manifest)["'][^>]*>\s*/gi, '')
  .replace(/<script\b[^>]*type=["']application\/ld\+json["'][\s\S]*?<\/script>/gi, '')
  .replace(/<script\b[^>]*src=["']https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@[^"']+["'][^>]*><\/script>/, '<script src="/preview-sdk.js"></script>')
  .replace(/const\s+SUPABASE_URL\s*=\s*["'][^"']+["']/, `const SUPABASE_URL=${JSON.stringify(sandboxUrl)}`)
  .replace(/const\s+SUPABASE_KEY\s*=\s*["'][^"']+["']/, `const SUPABASE_KEY=${JSON.stringify(sandboxKey)}`)
  .replace(/const\s+WOMPI_PUBLIC_KEY\s*=\s*["'][^"']+["']/, 'const WOMPI_PUBLIC_KEY="pub_test_preview_disabled"')
  .replaceAll("'sirevya:wompi:production:v2:'", "'sirevya:wompi:preview-local:v1:'")
  .replaceAll("'pub_prod_'", "'disabled_production_'")
  .replaceAll("WOMPI_STORAGE_ENVIRONMENT='production'", "WOMPI_STORAGE_ENVIRONMENT='preview-local'")
  .replace("if ('serviceWorker' in navigator) {", "if (false && 'serviceWorker' in navigator) {");
const marker = '<meta name="robots" content="noindex,nofollow"><meta name="sirevya-environment" content="sandbox"><meta name="sirevya-build-target" content="preview-local">';
const mounts = '<section id="storefrontHomepage" class="storefrontHomepage" aria-label="Portada editorial configurable" hidden><section id="homepageBannerRegion" aria-label="Portada destacada" hidden><div id="homepageSlider" class="homepage-slider" tabindex="0" aria-roledescription="carrusel"></div></section><section id="homepageFeaturedCategories" aria-label="Categorías destacadas" hidden><div id="homepageCategoryTiles"></div></section><div id="homepageEditorialSections" hidden></div></section>';
html = html.replace('</head>', `${marker}<link rel="stylesheet" href="/sandbox/storefront-homepage.css"><link rel="stylesheet" href="/preview-review.css"></head>`);
html = html.replace('<body>', '<body><div class="preview-review-note" role="note"><span>Revisión local · catálogo público de lectura · compras deshabilitadas</span><a href="/sandbox/_admin.html?preview=local">Configurar portada</a><a href="/sandbox/">Sandbox conectado</a></div>');
html = html.replace(/(<section id="sirevyaCategoryShowcase"[^>]*><\/section>)/, `$1${mounts}`);
html = html.replace('</body>', '<script src="/sandbox/storefront-homepage.js"></script><script src="/preview-review.js"></script></body>');
// Port only the compatible editorial bridge into the disposable main visual shell.
// Existing category, availability, variant and search filters remain untouched.
const renderFilter = 'let arr=productos.filter(p=>{';
if (html.split(renderFilter).length !== 2) throw new Error('Expected exactly one main catalog renderer');
html = html.replace(renderFilter, `${renderFilter}\n const editorialIds=window.__SIREVYA_HOMEPAGE_PRODUCT_ID_FILTER;\n if(Array.isArray(editorialIds)&&!editorialIds.includes(String(p.id??'')))return false;`);
html = html.replace(/async function payWithWompi\([^)]*\)\{/, '$&\n if(typeof showToast===\"function\")showToast(\"Vista previa local: no se inicia ningún pago.\");return false;');
html = html.replace(/async function saveContraEntregaOrder\([^)]*\)\{/, '$&\n if(typeof showToast===\"function\")showToast(\"Vista previa local: no se crea ningún pedido.\");return false;');
html = html.replace(/async function confirmOrder\([^)]*\)\{/, '$&\n if(typeof showToast===\"function\")showToast(\"Vista previa local: no se crea ningún pedido.\");return false;');
html = html.replace(/async function confirmCheckout\(\)\{/, '$&\n if(typeof showToast===\"function\")showToast(\"Vista previa local: no se crea ningún pedido.\");return false;');
// The local SDK below has no transport. These build-only early returns are a second guard.
if (/pub_prod_/.test(html)) throw new Error('Production payment key remains in preview');
if (html.includes('hnlbbtnfmbnbkcgegufa.supabase.co')) {
  html = html.replaceAll('hnlbbtnfmbnbkcgegufa.supabase.co', 'xfrxvpzmderenmudegqt.supabase.co');
}
await ensure('index.html', html);
await ensure('preview-sdk.js', await read('sandbox/_preview/preview-sdk.js'));
await ensure('preview-review.js', await read('sandbox/_preview/preview-review.js'));
await ensure('preview-review.css', await read('sandbox/_preview/preview-review.css'));

// The connected storefront is the real Sandbox source, never a Production admin copy.
let live = sourceSandbox.replace('</head>', '<meta name="robots" content="noindex,nofollow"><meta name="sirevya-build-target" content="review-sandbox-readonly"><link rel="stylesheet" href="/preview-review.css"></head>');
live = live.replace("if ('serviceWorker' in navigator) {", "if (false && 'serviceWorker' in navigator) {");
for (const name of ['payWithWompi', 'saveContraEntregaOrder', 'confirmCheckout']) {
  live = live.replace(new RegExp(`async function ${name}\\([^)]*\\)\\{`), '$&\n if(typeof showToast==="function")showToast("Revisión Sandbox: compras y pedidos deshabilitados.");return false;');
}
live = live.replace('</body>', '<script src="/preview-review.js"></script></body>');
await ensure('sandbox/index.html', live);
await ensure('live/index.html', '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><meta http-equiv="refresh" content="0;url=/sandbox/"><title>Sandbox Sirevya</title></head><body><a href="/sandbox/">Abrir la tienda Sandbox</a></body></html>');
await copy('sandbox/manifest.webmanifest');
for (const file of ['preguntas-frecuentes.html', 'politica-privacidad.html', 'cambios-devoluciones.html']) await copy(file, 'sandbox/' + file);
await copy('sandbox/logo-sirevya-circular.webp');
await copy('sandbox/_admin.html');
for (const entry of await fs.readdir(path.join(root, 'sandbox/_assets'), { withFileTypes: true })) {
  if (!entry.isFile() || !/^_[a-z0-9-]+\.(?:js|css|json)$/i.test(entry.name)) throw new Error('Unexpected private editor asset');
  await copy('sandbox/_assets/' + entry.name);
}
await ensure('robots.txt', 'User-agent: *\nDisallow: /\n');
await ensure('manus-routes.json', JSON.stringify({ routes: [
  { path: '/', title: 'Sirevya · Revisión local' },
  { path: '/sandbox/', title: 'Sirevya · Sandbox conectado' },
  { path: '/live/', title: 'Abrir Sandbox' },
  { path: '/sandbox/_admin.html', title: 'Editor de portada Sandbox' },
  ...['preguntas-frecuentes', 'politica-privacidad', 'cambios-devoluciones'].map(name => ({ path: '/sandbox/' + name + '.html', title: name })),
  { path: '/preguntas-frecuentes.html', title: 'Preguntas frecuentes' },
  { path: '/politica-privacidad.html', title: 'Privacidad' },
  { path: '/cambios-devoluciones.html', title: 'Cambios y devoluciones' }
]}, null, 2) + '\n');
const buildFiles = [];
async function collect(dir, prefix = '') {
  for (const item of await fs.readdir(dir, { withFileTypes: true })) {
    const relative = path.posix.join(prefix, item.name);
    if (item.isDirectory()) await collect(path.join(dir, item.name), relative);
    else buildFiles.push(relative);
  }
}
await collect(output);
if (buildFiles.some(file => /^(?:admin\.html|sandbox\/admin\.html|supabase|infra|\.git|\.env)/.test(file))) throw new Error('Forbidden artifact in preview');
await ensure('build-receipt.json', JSON.stringify({ sourceMainSha: 'd53a27a679da1cff0dd041455e01ac954bb878c6',
  mainHtmlSha256: createHash('sha256').update(sourceMain).digest('hex'), mode: 'preview-local', snapshotCount: snapshot.length,
  noProductionWrite: true, files: buildFiles.sort() }, null, 2) + '\n');
console.log(`PASS: configurable-home-preview built (${buildFiles.length} files, ${snapshot.length} public snapshot products), no Production admin or write transport.`);
