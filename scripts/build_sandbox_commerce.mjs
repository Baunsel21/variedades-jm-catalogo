import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = process.cwd();
const output = path.join(root, 'dist', 'sandbox-commerce');
const previewOriginText = String(process.env.SIREVYA_COMMERCE_PREVIEW_ORIGIN || '').trim();
const supabaseOrigin = 'https://xfrxvpzmderenmudegqt.supabase.co';
const supabaseRealtimeOrigin = 'wss://xfrxvpzmderenmudegqt.supabase.co';
const imageWorkerOrigin = 'https://sirevya-images-sandbox.variedadesjm99.workers.dev';
const supabaseSdkUrl = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/dist/umd/supabase.min.js';
const supabaseSdkSha384 = 'gnyZit14c5lnGcarmA166QQjjJXpucw25ogZXuwH3HxxY904zHkBqmxVpelsPorb';
const extensionSet = new Set(['.html', '.js', '.css', '.json', '.webmanifest', '.txt', '.xml', '.svg', '.md']);
const sourceFiles = [
  'sandbox/index.html',
  'storefront-commercial-catalog.js',
  'sandbox/storefront-live-catalog-adapter.js',
  'sandbox/storefront-homepage.js',
  'sandbox/storefront-homepage.css',
  'sandbox/storefront-ruby.css',
  'sandbox/storefront-visual-polish.css',
  'sandbox/storefront-commerce-unified.css',
  'sandbox/storefront-unified-experience.css',
  'sandbox/storefront-experience-finish.css',
  'sandbox/storefront-back-to-top.js',
  'sandbox/catalog-price-filter.js',
  'sandbox/catalog-price-filter-integration.js',
  'sandbox/catalog-price-filter.css',
  'sandbox/logo-sirevya-circular.webp',
  'sandbox/preguntas-frecuentes.html',
  'sandbox/politica-privacidad.html',
  'sandbox/cambios-devoluciones.html',
  'sirevya-official-homepage.js',
  'sirevya-official-finish.css',
  'sandbox/manifest.webmanifest',
  'assets/pwa/icon-192.png',
  'assets/pwa/icon-512.png'
];
const legalRoutes = new Set([
  'preguntas-frecuentes.html',
  'politica-privacidad.html',
  'cambios-devoluciones.html'
]);
const allowedArtifacts = new Set([
  'index.html',
  'storefront-commercial-catalog.js',
  'storefront-live-catalog-adapter.js',
  'storefront-homepage.js',
  'storefront-homepage.css',
  'storefront-ruby.css',
  'storefront-visual-polish.css',
  'storefront-commerce-unified.css',
  'storefront-unified-experience.css',
  'storefront-experience-finish.css',
  'storefront-back-to-top.js',
  'catalog-price-filter.js',
  'catalog-price-filter-integration.js',
  'catalog-price-filter.css',
  'logo-sirevya-circular.webp',
  'sirevya-official-homepage.js',
  'sirevya-official-finish.css',
  ...legalRoutes,
  'assets/pwa/icon-192.png',
  'assets/pwa/icon-512.png',
  'vendor/supabase.min.js',
  'manifest.webmanifest',
  'robots.txt',
  '_headers'
]);

function validatePreviewOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Set SIREVYA_COMMERCE_PREVIEW_ORIGIN to the exact HTTPS Sandbox Preview origin.'); }
  if (url.protocol !== 'https:' || !/^\d+-[a-z0-9-]+\.us5\.manus\.computer$/i.test(url.hostname)
      || url.port || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error('Commerce return origin must be an exact temporary https://<port>-<sandbox>.us5.manus.computer origin; Production and wildcard origins are rejected.');
  }
  return url.origin;
}

async function readSource(relative) {
  const filename = path.join(root, relative);
  const stats = await fs.lstat(filename);
  if (!stats.isFile() || stats.isSymbolicLink()) throw new Error('Allowlisted commerce input must be a regular file: ' + relative);
  return filename;
}

async function copyInput(relative) {
  const from = await readSource(relative);
  const basename = path.basename(relative);
  const to = path.join(output, relative.startsWith('assets/') ? relative : basename);
  await fs.mkdir(path.dirname(to), { recursive: true });
  if (extensionSet.has(path.extname(relative).toLowerCase())) {
    let content = await fs.readFile(from, 'utf8');
    content = content
      .replaceAll('https://sirevya.com.co/sandbox/', previewOrigin + '/')
      .replaceAll('http://sirevya.com.co/sandbox/', previewOrigin + '/')
      .replaceAll('https://sirevya.com.co', previewOrigin)
      .replaceAll('http://sirevya.com.co', previewOrigin)
      .replaceAll('/sandbox/', '/');
    await fs.writeFile(to, content, 'utf8');
  } else {
    await fs.copyFile(from, to);
  }
}

function replaceExactlyOnce(text, pattern, replacement, label) {
  const matches = text.match(pattern) || [];
  if (matches.length !== 1) throw new Error(`Expected exactly one ${label}; found ${matches.length}.`);
  return text.replace(pattern, replacement);
}

async function writeSdk() {
  const response = await fetch(supabaseSdkUrl, { redirect: 'error' });
  if (!response.ok) throw new Error('Unable to fetch the pinned Supabase SDK (' + response.status + ').');
  const bytes = Buffer.from(await response.arrayBuffer());
  const sha384 = createHash('sha384').update(bytes).digest('base64');
  if (sha384 !== supabaseSdkSha384) throw new Error('The pinned Supabase SDK did not match the integrity value already approved by sandbox/index.html.');
  const target = path.join(output, 'vendor', 'supabase.min.js');
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, bytes);
}

function buildCsp({ includeFrameAncestors = true } = {}) {
  const directives = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    `connect-src 'self' ${supabaseOrigin} ${supabaseRealtimeOrigin} https://sandbox.wompi.co`,
    `img-src 'self' data: blob: ${imageWorkerOrigin}`,
    `media-src 'self' ${imageWorkerOrigin}`,
    "form-action 'self' https://checkout.wompi.co",
    'frame-src https://checkout.wompi.co https://sandbox.wompi.co',
    "object-src 'none'",
    "base-uri 'self'"
  ];
  if (includeFrameAncestors) directives.push("frame-ancestors 'none'");
  return directives.join('; ');
}

const previewOrigin = validatePreviewOrigin(previewOriginText);
await fs.rm(output, { recursive: true, force: true });
await fs.mkdir(output, { recursive: true });
for (const relative of sourceFiles) await copyInput(relative);
await writeSdk();

const indexPath = path.join(output, 'index.html');
let index = await fs.readFile(indexPath, 'utf8');
index = replaceExactlyOnce(index,
  /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2\.119\.0" integrity="sha384-gnyZit14c5lnGcarmA166QQjjJXpucw25ogZXuwH3HxxY904zHkBqmxVpelsPorb" crossorigin="anonymous"><\/script>/g,
  '<script src="/vendor/supabase.min.js" integrity="sha384-' + supabaseSdkSha384 + '" crossorigin="anonymous"></script>',
  'pinned local Supabase SDK reference');
index = index.replace(/<link\b[^>]*\brel=["'][^"']*\b(?:preconnect|dns-prefetch)\b[^"']*["'][^>]*>\s*/gi, '');
if (!/<meta\s+name=["']sirevya-environment["']\s+content=["']sandbox["']/i.test(index)) {
  throw new Error('The public commerce entry must retain the explicit Sandbox environment marker.');
}
if (!/<meta\s+name=["']robots["']\s+content=["']noindex,nofollow["']/i.test(index)) {
  throw new Error('The public commerce entry must remain noindex,nofollow.');
}
const previewMeta = `<meta name="sirevya-commerce-preview-origin" content="${previewOrigin}">`;
if (/<meta\s+name=["']sirevya-commerce-preview-origin["']/i.test(index)) {
  index = index.replace(/<meta\s+name=["']sirevya-commerce-preview-origin["'][^>]*>/i, previewMeta);
} else {
  index = index.replace('</head>', '  ' + previewMeta + '\n</head>');
}
const csp = buildCsp();
const metaCsp = buildCsp({ includeFrameAncestors: false });
if (/http-equiv=["']Content-Security-Policy["']/i.test(index)) {
  index = index.replace(/<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>/i, `<meta http-equiv="Content-Security-Policy" content="${metaCsp}">`);
} else {
  index = index.replace('</head>', `  <meta http-equiv="Content-Security-Policy" content="${metaCsp}">\n</head>`);
}
// Strip the embedded physical-ticker diagnostic from the customer-facing bundle.
const tickerStart = index.indexOf('function evaluateTickerPhysicalProbe(input){');
const tickerEndMarker = 'runTickerPhysicalDiagnostic();';
const tickerEnd = tickerStart < 0 ? -1 : index.indexOf(tickerEndMarker, tickerStart);
if (tickerStart < 0 || tickerEnd < 0) throw new Error('Could not isolate the preview-only ticker diagnostic block.');
const tickerEndAfter = tickerEnd + tickerEndMarker.length;
index = index.slice(0, tickerStart) + index.slice(tickerEndAfter);
index = replaceExactlyOnce(index,
  /const NON_COMMERCIAL_CATALOG_PRODUCT_CODES=new Set\(\['SBX-WOMPI-001','SBX-WOMPI-002'\]\);/g,
  'const NON_COMMERCIAL_CATALOG_PRODUCT_CODES=window.SirevyaCommercialCatalog.nonCommercialProductCodes;',
  'shared Sandbox test-SKU exclusion set');
const categorySetPattern = /new Set\(productos\.map\(p=>String\(p\.category\|\|''\)\.trim\(\)\)\.filter\(Boolean\)\)/g;
const categorySetCount = (index.match(categorySetPattern) || []).length;
if (categorySetCount !== 4) throw new Error('Expected four catalog-derived category sets; found ' + categorySetCount + '.');
index = index.replace(categorySetPattern, 'new Set(window.SirevyaCommercialCatalog.categories(productos))');
const promoCategoryPattern = /new Set\(\(Array\.isArray\(productos\)\?productos:\[\]\)\.map\(item=>String\(item\?\.category\|\|''\)\.trim\(\)\)\.filter\(Boolean\)\)/g;
const promoCategoryCount = (index.match(promoCategoryPattern) || []).length;
if (promoCategoryCount !== 2) throw new Error('Expected two catalog-derived promo category sets; found ' + promoCategoryCount + '.');
index = index.replace(promoCategoryPattern, 'new Set(window.SirevyaCommercialCatalog.categories(productos))');
index = replaceExactlyOnce(index,
  /renderCart\(\);\n scheduleWaHelpCollisionCheck\(\);if\(typeof window\.refreshStorefrontHomepage==='function'\)window\.refreshStorefrontHomepage\(\);/g,
  `renderCart();
 const liveHomepageProducts=window.SirevyaCommercialCatalog.products(productos).map(p=>({
  id:String(p.id||''),name:elegantProductTitle(p.name),category:String(p.category||'').trim(),
  price:money(productPublicUnitPrice(p)),image:productImages(p)[0]||''
 })).filter(p=>p.id&&p.name);
 window.__sirevyaHomepageCategoryOrder=[...document.querySelectorAll('#category option')].map(option=>String(option.value||'')).filter(Boolean);
 if(typeof window.renderSirevyaOfficialHomepage==='function')window.renderSirevyaOfficialHomepage(liveHomepageProducts);
 else window.__sirevyaHomepagePendingProducts=liveHomepageProducts;
 scheduleWaHelpCollisionCheck();if(typeof window.refreshStorefrontHomepage==='function')window.refreshStorefrontHomepage();`,
  'live commercial catalog to official homepage integration');
index = replaceExactlyOnce(index,
  /<section id="storefrontHomepage"/g,
  '<section id="sirevyaLiveHomepageHero" hidden aria-label="Portada Sirevya"></section>\n<section id="sirevyaCategoryShowcase" class="sirevya-category-showcase" hidden aria-label="Explora categorías"></section>\n<section id="storefrontHomepage"',
  'official homepage mounting points');
index = replaceExactlyOnce(index,
  /<script src="\/storefront-homepage\.js"><\/script>/g,
  '<script src="/sirevya-official-homepage.js"></script>\n<script src="/storefront-homepage.js"></script>',
  'official homepage runtime reference');
index = replaceExactlyOnce(index,
  /<\/head>/gi,
  '  <link rel="stylesheet" href="/sirevya-official-finish.css">\n  <script src="/storefront-commercial-catalog.js"></script>\n</head>',
  'official homepage stylesheet and commercial catalog helper');
await fs.writeFile(indexPath, index, 'utf8');

const homepagePath = path.join(output, 'storefront-homepage.js');
let homepage = await fs.readFile(homepagePath, 'utf8');
const demoGate = 'const buildTarget = document.querySelector(\'meta[name="sirevya-build-target"]\')?.getAttribute(\'content\');\n    const visualDemoRequested = isSandboxStorefrontPage() && buildTarget === \'preview-offline\';';
const demoGateCount = homepage.split(demoGate).length - 1;
if (demoGateCount !== 2) throw new Error('Expected both compiled offline Preview gates in the homepage runtime; found ' + demoGateCount + '.');
homepage = homepage.replaceAll(demoGate, 'const visualDemoRequested = false;');
const demoRendererStart = homepage.indexOf('  function renderVisualDemoHomepage() {');
const demoRendererEnd = homepage.indexOf('  function renderHomepage() {', demoRendererStart);
if (demoRendererStart < 0 || demoRendererEnd < 0) throw new Error('Could not isolate the disconnected demo homepage renderer.');
homepage = homepage.slice(0, demoRendererStart) + homepage.slice(demoRendererEnd);
await fs.writeFile(homepagePath, homepage, 'utf8');

const manifestPath = path.join(output, 'manifest.webmanifest');
const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
manifest.id = '/';
manifest.start_url = '/';
manifest.scope = '/';
manifest.name = 'Sirevya — Catálogo Sandbox';
manifest.short_name = 'Sirevya';
manifest.theme_color = '#7b1730';
manifest.background_color = '#ffffff';
manifest.icons = manifest.icons.map(icon => ({ ...icon, src: icon.src.replace(/^\/sandbox\//, '/') }));
await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
await fs.writeFile(path.join(output, 'robots.txt'), 'User-agent: *\nDisallow: /\n', 'utf8');
await fs.writeFile(path.join(output, '_headers'), [
  '/*',
  '  X-Robots-Tag: noindex, nofollow, noarchive',
  '  X-Content-Type-Options: nosniff',
  '  Referrer-Policy: strict-origin-when-cross-origin',
  '  Cache-Control: no-store',
  '  Content-Security-Policy: ' + csp,
  ''
].join('\n'), 'utf8');

const emitted = [];
async function collect(directory, prefix = '') {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error('The commercial artifact may not contain symlinks.');
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) await collect(path.join(directory, entry.name), relative);
    else if (entry.isFile()) emitted.push(relative);
    else throw new Error('Unexpected entry in commercial artifact: ' + relative);
  }
}
await collect(output);
for (const relative of emitted) {
  if (!allowedArtifacts.has(relative)) throw new Error('Non-allowlisted file in public commerce artifact: ' + relative);
}
for (const required of allowedArtifacts) {
  if (!emitted.includes(required)) throw new Error('Required public commerce asset missing: ' + required);
}
if (emitted.some(relative => /(^|\/)(admin|recovery|debug|tests?|functions|migrations|secrets?)(\/|$)/i.test(relative))) {
  throw new Error('Admin, recovery, debug, test, function, migration, or secret path found in commercial bundle.');
}
const forbiddenText = /https?:\/\/sirevya\.com\.co|hnlbbtnfmbnbkcgegufa|sb_secret_[a-z0-9_-]+|sk_live_[a-z0-9_-]+|whsec_[a-z0-9_-]+|pub_prod_[a-z0-9_-]+|SUPABASE_SERVICE_ROLE_KEY|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i;
for (const relative of emitted) {
  if (!extensionSet.has(path.extname(relative).toLowerCase())) continue;
  const content = await fs.readFile(path.join(output, relative), 'utf8');
  if (forbiddenText.test(content)) throw new Error('Production origin/project or secret-like value found in artifact: ' + relative);
  if (content.includes('/sandbox/')) throw new Error('Unrewritten /sandbox/ route found in public artifact: ' + relative);
}
if (!index.includes(`name="sirevya-commerce-preview-origin" content="${previewOrigin}"`)) throw new Error('The explicit preview origin gate was not emitted.');
const publicKeyAssignments = index.match(/const SUPABASE_KEY="sb_publishable_[a-z0-9_-]+";/gi) || [];
if (publicKeyAssignments.length !== 1) throw new Error('The commercial page must contain exactly one existing Sandbox publishable key, never a private/Production credential.');
if (index.includes('sirevya.com.co') || index.includes('cdn.jsdelivr.net')) throw new Error('Commerce artifact still references Production or an external SDK CDN.');
console.log('Built isolated live Sirevya Sandbox commerce:', output);
console.log('Preview/return origin:', previewOrigin);
console.log('Files:', emitted.length);
console.log('Supabase SDK: local, pinned 2.119.0, SHA-384 verified');
