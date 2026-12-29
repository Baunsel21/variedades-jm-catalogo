import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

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
const replaceFunctionWithGuard = (html, name, message, label) => {
  const start = new RegExp(`async function ${name}\\([^)]*\\)\\s*\\{`, 'g');
  let count = 0;
  const guarded = html.replace(start, (match) => {
    count += 1;
    return `${match}\n if(typeof showToast==="function")showToast(${JSON.stringify(message)});return false;`;
  });
  if (count !== 1) throw new Error(`Expected one ${name} function in ${label}; found ${count}`);
  return guarded;
};
const replaceMeta = (html, name, tag) => {
  const matcher = new RegExp(`<meta\\b(?=[^>]*\\bname=["']${name}["'])[^>]*>`, 'gi');
  return html.replace(matcher, '').replace('</head>', `${tag}</head>`);
};
const setCanonicalToDemo = (html) => {
  const canonical = '<link rel="canonical" href="https://sirevya.com.co/demo/">';
  const matcher = /<link\b(?=[^>]*\brel=["']canonical["'])[^>]*>\s*/gi;
  const count = [...html.matchAll(matcher)].length;
  if (count > 1) throw new Error(`Expected at most one canonical link; found ${count}`);
  return count ? html.replace(matcher, canonical) : html.replace('</head>', `${canonical}</head>`);
};
const injectOnce = (html, needle, insertion, label) => {
  const count = html.split(needle).length - 1;
  if (count !== 1) throw new Error(`Expected one ${label} insertion point; found ${count}`);
  return html.replace(needle, insertion);
};
const replaceLiteralCount = (text, needle, replacement, expected, label) => {
  const count = text.split(needle).length - 1;
  if (count !== expected) throw new Error(`Expected ${expected} ${label} references in synthetic QA; found ${count}`);
  return text.split(needle).join(replacement);
};
const guardCheckout = (html, mode) => {
  for (const name of ['confirmCheckout', 'payWithWompi', 'saveContraEntregaOrder']) {
    const message = mode === 'local'
      ? name === 'payWithWompi' ? 'Vista previa local: no se inicia ningún pago.' : 'Vista previa local: no se crea ningún pedido.'
      : 'Revisión Sandbox: compras y pedidos deshabilitados.';
    html = replaceFunctionWithGuard(html, name, message, mode === 'local' ? 'DEMO' : 'Sandbox');
  }
  return html;
};

const sourceMain = await read('index.html');
const sourceSandbox = await read('sandbox/index.html');
const sandboxHomeCss = await read('sandbox/storefront-homepage.css');
const sandboxExperienceCss = await read('sandbox/storefront-experience.css');
const snapshot = JSON.parse(await read('sandbox/_preview/catalog.json'));
const sourceMainSha = execFileSync('git', ['rev-parse', 'origin/main'], { cwd: root, encoding: 'utf8' }).trim();
if (!/^[a-f0-9]{40}$/i.test(sourceMainSha)) throw new Error('Could not resolve origin/main for build receipt');
if (!Array.isArray(snapshot) || snapshot.length > 100) throw new Error('Invalid local public snapshot');
if (!/sirevya-environment["']\s+content=["']sandbox/.test(sourceSandbox)) throw new Error('Sandbox marker missing');
if (!sourceSandbox.includes('/sandbox/storefront-homepage.css') || !sourceSandbox.includes('/sandbox/storefront-experience.css')) {
  throw new Error('Sandbox-specific storefront styles are not linked');
}
const sandboxUrl = sourceSandbox.match(/const\s+SUPABASE_URL\s*=\s*["']([^"']+)/)?.[1];
const sandboxKey = sourceSandbox.match(/const\s+SUPABASE_KEY\s*=\s*["']([^"']+)/)?.[1];
if (sandboxUrl !== 'https://xfrxvpzmderenmudegqt.supabase.co' || !sandboxKey) throw new Error('Expected Sandbox public client configuration');

// Replace only this dedicated disposable output. Other dist artifacts are preserved.
await fs.rm(output, { recursive: true, force: true });
await fs.mkdir(output, { recursive: true });
const sharedFiles = [
  'storefront-homepage.js', 'storefront-homepage.css',
  'sirevya-official-homepage.js', 'sirevya-official-finish.css',
  'sirevya-catalog-filter.css', 'sirevya-gold-redesign.css',
  'sandbox/storefront-homepage.js', 'sandbox/storefront-homepage.css', 'sandbox/storefront-experience.css',
  'assets/sirevya-home-hero.webp', 'logo-sirevya.webp', 'logo-sirevya-circular.webp',
  'assets/editorial/sirevya-hero-editorial.webp', 'assets/editorial/sirevya-collection-corsets.webp',
  'assets/editorial/sirevya-collection-lingerie.webp', 'assets/editorial/sirevya-collection-bodys.webp',
  'assets/pwa/icon-192.png', 'assets/pwa/icon-512.png',
  'preguntas-frecuentes.html', 'politica-privacidad.html', 'cambios-devoluciones.html',
  'condiciones-compra.html', 'envios-entregas.html', 'informacion-pagos.html', 'cuidado-prendas.html'
];
for (const file of sharedFiles) await copy(file);
// The isolated DEMO intentionally retains the stable #227 route implementation
// from the current main baseline. Production can fix first-paint routing without
// silently changing the independent review/demo route contract.
const demoCategoryRouter = execFileSync('git', ['show', `${sourceMainSha}:sirevya-category-view-router.js`], { cwd: root, encoding: 'utf8' });
await ensure('sirevya-category-view-router.js', demoCategoryRouter);
await copy('sandbox/_preview/catalog.json', 'preview-catalog.json');
await copy('sandbox/_preview/preview-sdk.js', 'preview-sdk.js');
await copy('sandbox/_preview/preview-review.js', 'preview-review.js');
await copy('sandbox/_preview/preview-review.css', 'preview-review.css');
await copy('sandbox/manifest.webmanifest');
for (const file of ['preguntas-frecuentes.html', 'politica-privacidad.html', 'cambios-devoluciones.html']) await copy(file, `sandbox/${file}`);
await copy('sandbox/logo-sirevya-circular.webp');
await copy('sandbox/_admin.html');

// Build the prior main-site shell exclusively as an isolated local DEMO.
let demo = sourceMain
  .replace(/<link\b[^>]*rel=["'](?:preconnect|dns-prefetch|canonical|manifest)["'][^>]*>\s*/gi, '')
  // El <head> precarga el SDK remoto (PR #356/#357): el DEMO no puede conservar esa URL.
  .replace(/<link\b[^>]*rel=["']preload["'][^>]*>(?=\s*)/gi, (tag) => /@supabase\/supabase-js@/.test(tag) ? '' : tag)
  .replace(/<script\b[^>]*type=["']application\/ld\+json["'][\s\S]*?<\/script>/gi, '')
  .replace(/<script\b[^>]*src=["']https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@[^"']+["'][^>]*><\/script>/i, '<script src="/preview-sdk.js"></script>')
  .replace(/const\s+SUPABASE_URL\s*=\s*["'][^"']+["']/, `const SUPABASE_URL=${JSON.stringify(sandboxUrl)}`)
  .replace(/const\s+SUPABASE_KEY\s*=\s*["'][^"']+["']/, `const SUPABASE_KEY=${JSON.stringify(sandboxKey)}`)
  .replace(/const\s+WOMPI_PUBLIC_KEY\s*=\s*["'][^"']+["']/, 'const WOMPI_PUBLIC_KEY="pub_test_preview_disabled"')
  .replaceAll("'sirevya:wompi:production:v2:'", "'sirevya:wompi:preview-local:v1:'")
  .replaceAll("'pub_prod_'", "'disabled_production_'")
  .replace("WOMPI_STORAGE_ENVIRONMENT='production'", "WOMPI_STORAGE_ENVIRONMENT='preview-local'")
  .replace("if ('serviceWorker' in navigator) {", "if (false && 'serviceWorker' in navigator) {");
if (!demo.includes('<script src="/preview-sdk.js"></script>')) throw new Error('DEMO must load only its same-origin static SDK shim');
demo = demo.replace(/<meta\s+property=["']og:url["']\s+content=["'][^"']*["']\s*\/?\s*>/i, '<meta property="og:url" content="https://sirevya.com.co/demo/">');
demo = setCanonicalToDemo(demo);
demo = replaceMeta(demo, 'robots', '<meta name="robots" content="noindex,nofollow">');
demo = demo
  .replace('</head>', '<meta name="sirevya-environment" content="sandbox"><meta name="sirevya-build-target" content="preview-local"><meta name="sirevya-preview-build" content="true"><link rel="stylesheet" href="/preview-review.css"></head>')
  .replace(/<body\\b[^>]*>/i, bodyOpen => `${bodyOpen}<div class="preview-review-note" role="note"><span>DEMO LOCAL · catálogo estático de muestra; no es el Sandbox real. No se crean pedidos ni se realizan pagos.</span><a href="/">Abrir Sandbox real</a><a href="/sandbox/_admin.html?preview=local">Editor · borrador local</a></div>`)
  .replace('</body>', '<script src="/preview-review.js"></script></body>');
if (!demo.includes('DEMO LOCAL · catálogo estático de muestra; no es el Sandbox real')) {
  throw new Error('The isolated DEMO warning must be inserted even when the source body has attributes');
}
// DEMO keeps its own title regardless of the official SEO title wording: replace the
// single <title> element by pattern (fail-closed if zero or several are present).
{
  const titles = demo.match(/<title>[^<]*<\/title>/gi) || [];
  if (titles.length !== 1) throw new Error(`DEMO must contain exactly one <title> element, found ${titles.length}`);
  demo = demo.replace(/<title>[^<]*<\/title>/i, '<title>Sirevya · DEMO local</title>');
  if (!demo.includes('<title>Sirevya · DEMO local</title>')) throw new Error('DEMO title override failed');
}
demo = guardCheckout(demo, 'local');
// Keep the original category-view router from main (#227) active in the DEMO shell.
if (!demo.includes('src="/sirevya-category-view-router.js')) throw new Error('The main #227 category-view router must remain wired in the DEMO');
const renderFilter = 'let arr=productos.filter(p=>{';
if (demo.split(renderFilter).length !== 2) throw new Error('Expected exactly one main catalog renderer');
const mounts = '<section id="storefrontHomepage" class="storefrontHomepage" aria-label="Portada editorial configurable" hidden><section id="homepageBannerRegion" aria-label="Portada destacada" hidden><div id="homepageSlider" class="homepage-slider" tabindex="0" aria-roledescription="carrusel"></div></section><section id="homepageFeaturedCategories" aria-label="Categorías destacadas" hidden><h2 class="homepage-collections-title">Nuestras Colecciones</h2><div id="homepageCategoryTiles"></div></section><div id="homepageEditorialSections" hidden></div></section>';
// Production may already carry the connected editorial homepage. Reuse its
// existing mounts in the isolated DEMO instead of injecting duplicate IDs.
if (demo.includes('id="storefrontHomepage"')) {
  for (const id of ['storefrontHomepage', 'homepageBannerRegion', 'homepageFeaturedCategories', 'homepageCategoryTiles', 'homepageEditorialSections']) {
    if (!demo.includes(`id="${id}"`)) throw new Error(`The existing editorial homepage is missing ${id}`);
  }
} else {
  const showcase = /(<section id="sirevyaCategoryShowcase"[^>]*><\/section>)/;
  if (!showcase.test(demo)) throw new Error('Expected one main category showcase for the local editorial mounts');
  demo = demo.replace(showcase, `$1${mounts}`);
}
demo = demo.replace(renderFilter, `${renderFilter}\n const editorialIds=window.__SIREVYA_HOMEPAGE_PRODUCT_ID_FILTER;\n if(Array.isArray(editorialIds)&&!editorialIds.includes(String(p.id??'')))return false;`);
if (/pub_prod_|hnlbbtnfmbnbkcgegufa\.supabase\.co|https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@/.test(demo)) {
  throw new Error('A Production payment/database target or remote Supabase SDK remains in DEMO');
}
await ensure('demo/index.html', demo);
await ensure('preview-sdk.js', await read('sandbox/_preview/preview-sdk.js'));
await ensure('preview-review.js', await read('sandbox/_preview/preview-review.js'));
await ensure('preview-review.css', await read('sandbox/_preview/preview-review.css'));

// Both public review routes are copies of the real Sandbox storefront with write/payment code guarded.
let connected = sourceSandbox;
connected = connected
  .replace(/<link\b(?=[^>]*\brel=["']canonical["'])[^>]*>\s*/gi, '')
  .replace(/<meta\s+name=["']robots["'][^>]*>/gi, '')
  .replace(/<meta\s+name=["']sirevya-build-target["'][^>]*>/gi, '')
  .replace(/<meta\s+property=["']og:url["']\s+content=["'][^"']*["']\s*\/?\s*>/i, '<meta property="og:url" content="https://sirevya.com.co/demo/">')
  .replace("if ('serviceWorker' in navigator) {", "if (false && 'serviceWorker' in navigator) {");
connected = connected.replace('</head>', '<meta name="robots" content="noindex,nofollow"><meta name="sirevya-build-target" content="review-sandbox-readonly"><link rel="canonical" href="https://sirevya.com.co/demo/"><link rel="stylesheet" href="/preview-review.css"></head>');
connected = connected.replace(/const\s+WOMPI_PUBLIC_KEY\s*=\s*["'][^"']+["']/, 'const WOMPI_PUBLIC_KEY="pub_test_preview_disabled"');
const sandboxSafetyGate = "if(!isWompiSandboxEnvironmentSafe()){\n const blocker=document.createElement('main');";
const readonlySafetyGate = "if(!isWompiSandboxEnvironmentSafe()&&!document.querySelector('meta[name=\"sirevya-build-target\"][content=\"review-sandbox-readonly\"]')){\n const blocker=document.createElement('main');";
if (connected.split(sandboxSafetyGate).length !== 2) throw new Error('Expected exactly one global Sandbox environment blocker');
connected = connected.replace(sandboxSafetyGate, readonlySafetyGate);
connected = injectOnce(connected, '<body>', '<body><div class="preview-review-note" role="note"><span>REVISIÓN · Sandbox real conectado · 2 productos actuales. Contenido en revisión; no se declara una versión terminada.</span><a href="/sandbox/diseno/">Ver diseño completo · muestras aisladas</a><a href="/sandbox/_admin.html">Abrir editor Sandbox</a><a href="/demo/">Ver DEMO local (separada)</a></div>', 'connected review banner');
connected = guardCheckout(connected, 'connected');
connected = injectOnce(connected, '</body>', '<script src="/preview-review.js"></script></body>', 'connected review script');
if (!connected.includes('https://xfrxvpzmderenmudegqt.supabase.co') || connected.includes('/preview-sdk.js')) {
  throw new Error('Connected Sandbox must keep the real Sandbox client and must not use the local SDK shim');
}
await ensure('index.html', '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><meta http-equiv="refresh" content="0;url=/sandbox/diseno/"><link rel="canonical" href="/sandbox/diseno/"><title>Sirevya · Diseño Sandbox</title></head><body><a href="/sandbox/diseno/">Ver diseño completo con muestras aisladas</a><a href="/sandbox/">Abrir la tienda Sandbox conectada</a></body></html>');
await ensure('sandbox/index.html', connected);
await ensure('live/index.html', '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><meta http-equiv="refresh" content="0;url=/sandbox/"><title>Abrir Sandbox</title></head><body><a href="/sandbox/">Abrir la tienda Sandbox</a></body></html>');

// Exercise the actual Sandbox detail/gallery without creating or mutating real inventory.
// This copy alone loads a same-origin fixture; /sandbox/ keeps the real public client above.
let syntheticQa = connected.replace(/<link\b[^>]*rel=["']preload["'][^>]*@supabase\/supabase-js@[^>]*>\s*/gi, '').replace(/<script\b[^>]*src=["']https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@[^"']+["'][^>]*><\/script>/i,
  '<script>window.__SIREVYA_SYNTHETIC_QA=true;</script><script src="/preview-sdk.js"></script>');
if (!syntheticQa.includes('window.__SIREVYA_SYNTHETIC_QA=true;') || /(?:src|href)=["']https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase/.test(syntheticQa)) {
  throw new Error('Synthetic QA must replace the remote SDK exactly once');
}
syntheticQa = syntheticQa
  .replace('REVISIÓN · Sandbox real conectado · 2 productos actuales. Contenido en revisión; no se declara una versión terminada.',
    'PRUEBA SINTÉTICA AISLADA · stock y productos ficticios; fotos de prueba. No es el catálogo real. Pedidos y pagos bloqueados.')
  .replaceAll(sandboxUrl, 'https://synthetic.invalid')
  .replaceAll('xfrxvpzmderenmudegqt', 'synthetic-qa-isolated')
  .replaceAll(sandboxKey, 'synthetic-no-credential')
  .replaceAll("'pub_prod_'", "'disabled_production_'")
  .replace(/const\s+SUPABASE_KEY\s*=\s*["'][^"']+["']/, 'const SUPABASE_KEY="synthetic-no-credential"')
  .replaceAll('src="logo-sirevya', 'src="/logo-sirevya');
for (const [needle, replacement, expected, label] of [
  ["const WOMPI_STORAGE_PREFIX='sirevya:wompi:sandbox:v2:';", "const WOMPI_STORAGE_PREFIX='sirevya:synthetic-qa:v1:wompi:';", 1, 'Sandbox Wompi storage prefix'],
  ["const WOMPI_LEGACY_CHECKOUT_REQUESTS_KEY='jm_wompi_checkout_requests_v1';", "const WOMPI_LEGACY_CHECKOUT_REQUESTS_KEY='sirevya:synthetic-qa:v1:legacy_checkout_requests';", 1, 'legacy Wompi key'],
  ["const COD_ORDER_DRAFT_KEY='jm_cod_order_draft_v1';", "const COD_ORDER_DRAFT_KEY='sirevya:synthetic-qa:v1:cod_order_draft';", 1, 'COD order draft key'],
  ["const SIREVYA_PROMO_SESSION_KEY='sirevya_seasonal_promo_shown_v2';", "const SIREVYA_PROMO_SESSION_KEY='sirevya:synthetic-qa:v1:seasonal_promo_shown';", 1, 'seasonal promotion session key'],
  ["const FLOATING_PROMO_DISMISSAL_KEY='sirevya_floating_promo_dismissed_v1';", "const FLOATING_PROMO_DISMISSAL_KEY='sirevya:synthetic-qa:v1:floating_promo_dismissed';", 1, 'floating promotion dismissal key'],
  ["'sirevya_marketing_session_key'", "'sirevya:synthetic-qa:v1:marketing_session_key'", 2, 'marketing session key']
]) syntheticQa = replaceLiteralCount(syntheticQa, needle, replacement, expected, label);
if (syntheticQa.includes(sandboxUrl) || syntheticQa.includes(sandboxKey) || syntheticQa.includes('xfrxvpzmderenmudegqt')) {
  throw new Error('Synthetic QA must not retain the real Sandbox URL, project ID or key');
}
if (syntheticQa.includes('sirevya:wompi:sandbox:v2:') || syntheticQa.includes('jm_cod_order_draft_v1') ||
    syntheticQa.includes('sirevya_marketing_session_key')) {
  throw new Error('Synthetic QA must not share Sandbox/Production local or session storage keys');
}
await ensure('sandbox/qa/index.html', syntheticQa);
await copy('tests/fixtures/storefront_synthetic_qa_catalog.json', 'sandbox/qa/catalog.json');

// Visual acceptance uses the real Sandbox renderer and an explicitly fictional
// catalog. Never overlay these names/photos/quantities onto the connected route.
const editorialDesign = syntheticQa
  .replace('window.__SIREVYA_SYNTHETIC_QA=true;', 'window.__SIREVYA_SYNTHETIC_QA=true;window.__SIREVYA_EDITORIAL_DESIGN=true;')
  .replace('<title>Sirevya — Tu estilo, nuestra pasión</title>', '<title>Sirevya · Diseño editorial Sandbox</title>')
  .replace('PRUEBA SINTÉTICA AISLADA · stock y productos ficticios; fotos de prueba. No es el catálogo real. Pedidos y pagos bloqueados.',
    'VISTA DE DISEÑO · productos, precios y stock de muestra. No es inventario real. Pedidos y pagos bloqueados.')
  .replace('<a href="/sandbox/diseno/">Ver diseño completo · muestras aisladas</a>', '<a href="/sandbox/">Ver Sandbox real conectado</a>')
  .replaceAll('sirevya:synthetic-qa:v1:', 'sirevya:editorial-design:v1:');
await ensure('sandbox/diseno/index.html', editorialDesign);

// Patch only the built private editor's local-preview iframe; its authenticated mode still targets '/'.
for (const entry of await fs.readdir(path.join(root, 'sandbox/_assets'), { withFileTypes: true })) {
  if (!entry.isFile() || !/^_[a-z0-9-]+\.(?:js|css|json)$/i.test(entry.name)) throw new Error('Unexpected private editor asset');
  await copy(`sandbox/_assets/${entry.name}`);
}
const sourceEditorJs = await read('sandbox/_assets/_storefront-homepage-admin.js');
const localIframeRoutes = (sourceEditorJs.match(/'\/?\?preview=local'/g) || []).length;
if (localIframeRoutes < 1) throw new Error('The private editor local-preview route contract was not found');
const builtEditorJs = sourceEditorJs.replaceAll("'/?preview=local'", "'/demo/?preview=local'");
if (builtEditorJs.includes("'/?preview=local'")) throw new Error('A local editor iframe still targets the connected root');
await ensure('sandbox/_assets/_storefront-homepage-admin.js', builtEditorJs);

await ensure('robots.txt', 'User-agent: *\nDisallow: /\n');
await ensure('manus-routes.json', JSON.stringify({ routes: [
  { path: '/', title: 'Sirevya · Diseño editorial Sandbox' },
  { path: '/sandbox/', title: 'Sirevya · Sandbox real · revisión' },
  { path: '/sandbox/diseno/', title: 'Sirevya · Diseño completo · muestras aisladas' },
  { path: '/demo/', title: 'Sirevya · DEMO local separada' },
  { path: '/sandbox/qa/', title: 'QA · Variantes y galería · datos sintéticos' },
  { path: '/live/', title: 'Abrir Sandbox' },
  { path: '/sandbox/_admin.html', title: 'Editor de portada Sandbox' },
  ...['preguntas-frecuentes', 'politica-privacidad', 'cambios-devoluciones'].map(name => ({ path: `/sandbox/${name}.html`, title: name })),
  { path: '/preguntas-frecuentes.html', title: 'Preguntas frecuentes' },
  { path: '/politica-privacidad.html', title: 'Privacidad' },
  { path: '/cambios-devoluciones.html', title: 'Cambios y devoluciones' },
  { path: '/condiciones-compra.html', title: 'Condiciones de compra' },
  { path: '/envios-entregas.html', title: 'Envíos y entregas' },
  { path: '/informacion-pagos.html', title: 'Información sobre pagos' },
  { path: '/cuidado-prendas.html', title: 'Cuidado de tus prendas' }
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
if (buildFiles.some(file => /^(?:admin\.html|sandbox\/admin\.html|supabase(?:\/|$)|infra(?:\/|$)|\.git(?:\/|$)|\.env(?:\.|$))/.test(file))) {
  throw new Error('Forbidden Production admin/configuration artifact in preview');
}
await ensure('build-receipt.json', JSON.stringify({
  sourceMainSha,
  mainHtmlSha256: createHash('sha256').update(sourceMain).digest('hex'),
  sandboxHtmlSha256: createHash('sha256').update(sourceSandbox).digest('hex'),
  mode: 'connected-sandbox-review-with-local-demo',
  snapshotCount: snapshot.length,
  noProductionWrite: true,
  files: buildFiles.sort()
}, null, 2) + '\n');
console.log(`PASS: / opens isolated design at /sandbox/diseno/; real Sandbox remains at /sandbox/; DEMO at /demo/ (${buildFiles.length} files; ${snapshot.length} local demo products); checkout and writes blocked.`);
