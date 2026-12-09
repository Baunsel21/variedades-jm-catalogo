import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = process.cwd();
const source = path.join(root, 'sandbox');
const output = path.join(root, 'dist', 'sandbox-preview');
const previewOrigin = 'https://sandbox-preview.sirevya-sandbox-preview.pages.dev';
const blockedName = /(^\.|(^|[-_.])(admin|recovery|debug|secret|credential|private)([-_.]|$)|\.map$|\.sql$|\.env(?:\.|$))/i;
const blockedDirectories = new Set(['functions', 'migrations', 'seeds', 'tests', 'scripts', 'node_modules', '.wrangler']);
const textExtensions = new Set(['.html', '.js', '.css', '.json', '.webmanifest', '.txt', '.xml', '.svg', '.md']);

async function exists(file) {
  try { await fs.access(file); return true; } catch { return false; }
}

async function copySafeTree(from, to, relative = '') {
  const entries = await fs.readdir(from, { withFileTypes: true });
  await fs.mkdir(to, { recursive: true });
  for (const entry of entries) {
    if (blockedName.test(entry.name)) continue;
    if (entry.isDirectory() && blockedDirectories.has(entry.name.toLowerCase())) continue;
    const sourcePath = path.join(from, entry.name);
    const targetPath = path.join(to, entry.name);
    const childRelative = path.join(relative, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error('Sandbox preview packaging does not accept symlinks: ' + childRelative);
    }
    if (entry.isDirectory()) {
      await copySafeTree(sourcePath, targetPath, childRelative);
      continue;
    }
    if (!entry.isFile()) continue;
    const extension = path.extname(entry.name).toLowerCase();
    if (textExtensions.has(extension)) {
      let content = await fs.readFile(sourcePath, 'utf8');
      content = content
        .replaceAll('https://sirevya.com.co/share-sirevya.png', previewOrigin + '/assets/homepage-demo-hero.webp')
        .replaceAll('https://sirevya.com.co/sandbox/', previewOrigin + '/')
        .replaceAll('http://sirevya.com.co/sandbox/', previewOrigin + '/')
        .replaceAll('https://sirevya.com.co', previewOrigin)
        .replaceAll('http://sirevya.com.co', previewOrigin)
        .replaceAll('/sandbox/', '/');
      await fs.writeFile(targetPath, content, 'utf8');
    } else {
      await fs.copyFile(sourcePath, targetPath);
    }
  }
}

if (!(await exists(path.join(source, 'index.html')))) {
  throw new Error('sandbox/index.html is required to build the isolated preview');
}
const demoFixturePath = path.join(root, 'tests', 'fixtures', 'sirevya_preview_demo_catalog.json');
const demoFixture = JSON.parse(await fs.readFile(demoFixturePath, 'utf8'));
const requiredDemoCategories = ['corsets', 'lenceria', 'bodys', 'conjuntos'];
const demoCategoryKeys = new Set((Array.isArray(demoFixture.categories) ? demoFixture.categories : []).map(row => String(row?.key || '')));
if (demoFixture.schema_version !== 1 || demoFixture.label !== 'DEMO' || demoFixture.currency !== 'COP'
    || !Array.isArray(demoFixture.products) || demoFixture.products.length < 4
    || requiredDemoCategories.some(key => !demoCategoryKeys.has(key))) {
  throw new Error('The isolated preview demo fixture must include the approved DEMO schema, COP label, and all four category keys.');
}
const demoProductIds = new Set();
for (const product of demoFixture.products) {
  const id = String(product?.id || '');
  if (!/^DEMO-[A-Z0-9-]+$/.test(id) || demoProductIds.has(id) || product?.is_demo !== true
      || !String(product?.name || '').trim() || !demoCategoryKeys.has(String(product?.category || ''))
      || !Number.isInteger(product?.price_cop) || product.price_cop <= 0
      || product?.image_asset !== '/assets/reference-demo/category-product-atlas.webp'
      || !Number.isInteger(product?.image_slot) || product.image_slot < 0 || product.image_slot > 3) {
    throw new Error('The isolated preview fixture contains a product without explicit DEMO markers or safe local image data.');
  }
  demoProductIds.add(id);
}
const serializedDemoFixture = JSON.stringify(demoFixture).replace(/</g, String.fromCharCode(92) + 'u003c');
await fs.rm(output, { recursive: true, force: true });
await copySafeTree(source, output);

const previewHealthAssets = [
  ['admin/catalog-health-panel.js', 'catalog-health-panel.js'],
  ['admin/catalog-health-panel.css', 'catalog-health-panel.css']
];
for (const [from, to] of previewHealthAssets) {
  const sourcePath = path.join(root, from);
  if (!(await exists(sourcePath))) throw new Error('Required read-only catalog panel asset is missing: ' + from);
  await fs.copyFile(sourcePath, path.join(output, to));
}

const previewPwaAssets = [
  ['assets/pwa/icon-192.png', 'assets/pwa/icon-192.png'],
  ['assets/pwa/icon-512.png', 'assets/pwa/icon-512.png']
];
for (const [from, to] of previewPwaAssets) {
  const sourcePath = path.join(root, from);
  if (!(await exists(sourcePath))) throw new Error('Required local PWA icon is missing: ' + from);
  const destination = path.join(output, to);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.copyFile(sourcePath, destination);
}

const approvedHeroPath = path.join(output, 'assets', 'homepage-demo-hero.webp');
const approvedHeroSha256 = '38f0f2177d6fea6ed415fbd258f310215003007c19399de2eb8bbc476b76e1c1';
const approvedHeroHash = createHash('sha256').update(await fs.readFile(approvedHeroPath)).digest('hex');
if (approvedHeroHash !== approvedHeroSha256) {
  throw new Error('Sandbox preview hero does not match the final approved #168 asset');
}

const indexPath = path.join(output, 'index.html');
let index = await fs.readFile(indexPath, 'utf8');
index = index.replace(/<link\b[^>]*\brel=["'][^"']*\b(?:preconnect|dns-prefetch)\b[^"']*["'][^>]*>\s*/gi, '');
index = index.replace(/<script\b[^>]*\bsrc=["']https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js[^"']*["'][^>]*>\s*<\/script>/gi, '');
const supabaseClientInit = 'const sb=supabase.createClient(SUPABASE_URL,SUPABASE_KEY);';
const offlineSupabaseClient = `const sb=(()=>{
 const result=()=>({data:[],error:null,count:0,status:200,statusText:'OK'});
 const makeQuery=()=>{
  const query={
   then(resolve,reject){return Promise.resolve(result()).then(resolve,reject)},
   single(){return Promise.resolve({data:null,error:null})},
   maybeSingle(){return Promise.resolve({data:null,error:null})}
  };
  return new Proxy(query,{get(target,key,receiver){
   if(key in target||typeof key==='symbol')return Reflect.get(target,key,receiver);
   return ()=>query;
  }});
 };
 const channel=()=>{const value={on(){return value},subscribe(){return value},unsubscribe(){return Promise.resolve({error:null})}};return value};
 return {
  rpc:async()=>({data:null,error:null}),
  from:()=>makeQuery(),
  auth:{getSession:async()=>({data:{session:null},error:null}),getUser:async()=>({data:{user:null},error:null}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},
  channel
 };
})();`;
if (!index.includes(supabaseClientInit)) {
  throw new Error('Could not locate the Supabase client initializer to replace in the isolated preview');
}
index = index.replace(supabaseClientInit, offlineSupabaseClient);
const supabaseKeyAssignments = index.match(/const SUPABASE_KEY="[^"]+";/g) || [];
if (supabaseKeyAssignments.length !== 1) {
  throw new Error('Could not safely redact the embedded Sandbox publishable key');
}
index = index.replace(supabaseKeyAssignments[0], 'const SUPABASE_KEY="preview-disabled";');
if (!/<meta\s+name=["']sirevya-environment["']\s+content=["']sandbox["']/i.test(index)) {
  throw new Error('The isolated preview must retain the explicit Sandbox environment marker');
}
if (!/<meta\s+name=["']robots["']\s+content=["']noindex,nofollow["']/i.test(index)) {
  throw new Error('The isolated preview must remain noindex,nofollow');
}
if (/<meta\s+name=["']sirevya-build-target["']/i.test(index)
    || /<script\b[^>]*id=["']sirevya-preview-demo-catalog["']/i.test(index)) {
  throw new Error('Sandbox source HTML must not contain a prebuilt Preview target or demo fixture.');
}
const previewDemoMarkup = '<meta name="sirevya-build-target" content="preview-offline">\n'
  + '<script type="application/json" id="sirevya-preview-demo-catalog">' + serializedDemoFixture + '</script>';
if (!index.includes('</head>')) throw new Error('Sandbox preview HTML must retain a closing head tag for the isolated fixture.');
index = index.replace('</head>', '  ' + previewDemoMarkup + '\n</head>');
// Keep browser chrome and the PWA manifest aligned with the approved Sirevya ruby identity.
if (!/<meta\s+name=["']theme-color["']\s+content=["']#[0-9a-f]{3,8}["']/i.test(index)) {
  throw new Error('The Sandbox HTML must declare a theme-color meta tag');
}
index = index.replace(/(<meta\s+name=["']theme-color["']\s+content=["'])#[0-9a-f]{3,8}(["'])/i, '$1#7b1730$2');
if (!index.includes('data-sirevya-preview-favicon')) {
  index = index.replace('</head>', '  <link rel="icon" type="image/png" sizes="192x192" href="/assets/pwa/icon-192.png" data-sirevya-preview-favicon>\n</head>');
}
const previewCsp = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'none'; img-src 'self' data: blob:; form-action 'none'; frame-src 'none'; object-src 'none'; base-uri 'self'";
if (!/http-equiv=["']Content-Security-Policy["']/i.test(index)) {
  index = index.replace('</head>', '  <meta http-equiv="Content-Security-Policy" content="' + previewCsp + '">\n</head>');
}
if (!index.includes('catalog-health-preview.html')) {
  const bodyTag = index.match(/<body\b[^>]*>/i);
  if (!bodyTag) throw new Error('Sandbox preview HTML must retain a body element for the isolated panel shortcut');
  index = index.replace(bodyTag[0], bodyTag[0] + '\n  <a class="sirevya-preview-tools-link" href="/catalog-health-preview.html">Panel de salud · datos aislados</a>');
}
if (!index.includes('preview-tools.css')) {
  index = index.replace('</head>', '  <link rel="stylesheet" href="/preview-tools.css" data-sirevya-preview-tools>\n</head>');
}

const referenceCssPath = path.join(output, 'storefront-reference-demo.css');
const referenceJsPath = path.join(output, 'storefront-reference-demo.js');
if (!(await exists(referenceCssPath)) || !(await exists(referenceJsPath))) {
  throw new Error('Sandbox visual reference CSS and JS must both be present in the isolated preview bundle');
}
let referenceRuntime = await fs.readFile(referenceJsPath, 'utf8');
const referenceDemoGate = [
  "    const marker = document.querySelector('meta[name=\"sirevya-environment\"]')?.getAttribute('content');",
  "    const target = document.querySelector('meta[name=\"sirevya-build-target\"]')?.getAttribute('content');",
  "    const robots = document.querySelector('meta[name=\"robots\"]')?.getAttribute('content');",
  "    return marker === 'sandbox' && target === 'preview-offline' && robots === 'noindex,nofollow';"
].join('\n');
if (!referenceRuntime.includes(referenceDemoGate)) {
  throw new Error('The visual-reference runtime must require the compiled offline Preview target, Sandbox marker, and noindex flag.');
}
if (/visual-demo=1|query\.get\(['"]visual-demo['"]\)/.test(referenceRuntime)) {
  throw new Error('The visual-reference runtime must not be activated by a query parameter.');
}
const priceFilterCssPath = path.join(output, 'catalog-price-filter.css');
const priceFilterJsPath = path.join(output, 'catalog-price-filter.js');
const priceFilterIntegrationPath = path.join(output, 'catalog-price-filter-integration.js');
if (!(await exists(priceFilterCssPath)) || !(await exists(priceFilterJsPath)) || !(await exists(priceFilterIntegrationPath))) {
  throw new Error('Sandbox COP price filter module, stylesheet and catalog integration must all be present in the isolated preview bundle');
}
for (const file of ['catalog-health-preview.html', 'catalog-health-preview.js', 'catalog-health-preview.css', 'preview-tools.css', 'catalog-health-panel.js', 'catalog-health-panel.css']) {
  if (!(await exists(path.join(output, file)))) throw new Error('Required isolated catalog health preview file missing: ' + file);
}
if (!index.includes('storefront-reference-demo.css')) {
  index = index.replace('</head>', '  <link rel="stylesheet" href="/storefront-reference-demo.css" data-sirevya-reference-demo>\n</head>');
}
if (!index.includes('catalog-price-filter.css')) {
  index = index.replace('</head>', '  <link rel="stylesheet" href="/catalog-price-filter.css" data-sirevya-cop-price-filter>\n</head>');
}
if (!index.includes('storefront-reference-demo.js')) {
  const bodyClose = index.lastIndexOf('</body>');
  if (bodyClose < 0) throw new Error('Sandbox preview HTML must retain a closing body tag');
  index = index.slice(0, bodyClose)
    + '  <script defer src="/storefront-reference-demo.js" data-sirevya-reference-demo></script>\n'
    + index.slice(bodyClose);
}
if (!index.includes('catalog-price-filter-integration.js')) {
  const bodyClose = index.lastIndexOf('</body>');
  if (bodyClose < 0) throw new Error('Sandbox preview HTML must retain a closing body tag');
  index = index.slice(0, bodyClose)
    + '  <script src="/catalog-price-filter.js" data-sirevya-cop-price-filter></script>\n'
    + '  <script src="/catalog-price-filter-integration.js" data-sirevya-cop-price-filter></script>\n'
    + index.slice(bodyClose);
}
await fs.writeFile(indexPath, index, 'utf8');

if (index.includes('/sandbox/')) {
  throw new Error('Unrewritten /sandbox/ root path remains in the preview HTML');
}

const homepageRuntimePath = path.join(output, 'storefront-homepage.js');
const homepageRuntime = await fs.readFile(homepageRuntimePath, 'utf8');
if (!homepageRuntime.includes("buildTarget === 'preview-offline'") || /visual-demo=1/.test(homepageRuntime)) {
  throw new Error('The homepage visual demo must require the compiled offline Preview target and ignore URL query parameters.');
}

const manifestPath = path.join(output, 'manifest.webmanifest');
if (await exists(manifestPath)) {
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  manifest.id = '/';
  manifest.start_url = '/';
  manifest.scope = '/';
  manifest.theme_color = '#7b1730';
  manifest.name = 'Sirevya — Vista previa Sandbox';
  manifest.short_name = 'Sirevya Demo';
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
}

await fs.writeFile(path.join(output, 'robots.txt'), 'User-agent: *\nDisallow: /\n', 'utf8');
await fs.writeFile(path.join(output, '_headers'), [
  '/*',
  '  X-Robots-Tag: noindex, nofollow, noarchive',
  '  X-Content-Type-Options: nosniff',
  '  Content-Security-Policy: default-src \'self\'; script-src \'self\' \'unsafe-inline\'; style-src \'self\' \'unsafe-inline\'; font-src \'self\' data:; connect-src \'none\'; img-src \'self\' data: blob:; form-action \'none\'; frame-src \'none\'; object-src \'none\'; base-uri \'self\'',
  '  Referrer-Policy: strict-origin-when-cross-origin',
  '  Cache-Control: no-store',
  ''
].join('\n'), 'utf8');

const files = [];
async function collect(dir, prefix = '') {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) await collect(path.join(dir, entry.name), relative);
    else files.push(relative);
  }
}
await collect(output);
const privateCredentialPattern = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bsb_secret_[a-z0-9_-]+|\bsb_publishable_[a-z0-9_-]+|\bsk_live_[a-z0-9_-]+|\bwhsec_[a-z0-9_-]+|\bpub_prod_[a-z0-9_-]+|\bSUPABASE_SERVICE_ROLE_KEY\b/i;
for (const relative of files) {
  if (!textExtensions.has(path.extname(relative).toLowerCase())) continue;
  const content = await fs.readFile(path.join(output, relative), 'utf8');
  if (content.includes('hnlbbtnfmbnbkcgegufa') || content.includes('sirevya.com.co')) {
    throw new Error('Production project/origin reference found in isolated preview file: ' + relative);
  }
  if (privateCredentialPattern.test(content)) {
    throw new Error('Private or production credential pattern found in isolated preview file: ' + relative);
  }
}
const required = ['index.html', 'storefront-homepage.js', 'storefront-homepage.css', 'storefront-ruby.css', 'storefront-visual-polish.css', 'storefront-commerce-unified.css', 'storefront-unified-experience.css', 'storefront-reference-demo.css', 'storefront-reference-demo.js', 'homepage-controls-preview.html', 'homepage-controls-preview.css', 'homepage-controls-preview.js', 'catalog-price-filter.css', 'catalog-price-filter.js', 'catalog-price-filter-integration.js', 'catalog-health-preview.html', 'catalog-health-preview.js', 'catalog-health-preview.css', 'catalog-health-panel.js', 'catalog-health-panel.css', 'preview-tools.css', 'assets/homepage-demo-hero.webp', 'assets/reference-demo/reference-hero-model.webp', 'assets/reference-demo/category-product-atlas.webp', 'assets/pwa/icon-192.png', 'assets/pwa/icon-512.png', 'manifest.webmanifest', 'robots.txt', '_headers'];
for (const file of required) {
  if (!files.includes(file)) throw new Error('Required Sandbox preview file missing: ' + file);
}
console.log('Built isolated Sirevya Sandbox preview:', output);
console.log('Files:', files.length);
console.log('Preview origin:', previewOrigin);
