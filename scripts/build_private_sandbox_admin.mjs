import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { patchPrivateSandboxAdminVariants } from './private_sandbox_admin_variant_patch.mjs';
import { patchPrivateSandboxAdminSaveConfirmation } from './private_sandbox_admin_save_confirmation_patch.mjs';
import { patchPrivateSandboxAdminVariantPhotoVerification } from './private_sandbox_admin_variant_photo_verification_patch.mjs';
import { patchPrivateSandboxAdminInventoryIdempotency } from './private_sandbox_admin_inventory_idempotency_patch.mjs';
import { patchPrivateSandboxAdminGalleryOrder } from './private_sandbox_admin_gallery_order_patch.mjs';
import { patchPrivateSandboxAdminCreateGuard } from './private_sandbox_admin_create_guard_patch.mjs';
import { patchPrivateSandboxAdminWriteConfirmations } from './private_sandbox_admin_write_confirmation_patch.mjs';
import { patchPrivateSandboxProductEditConflictGuard } from './private_sandbox_admin_product_edit_conflict_patch.mjs';
import { patchPrivateSandboxProductCostConfirmation } from './private_sandbox_admin_product_cost_confirmation_patch.mjs';
import { patchPrivateSandboxR2CleanupRetry } from './private_sandbox_admin_r2_cleanup_retry_patch.mjs';
import { patchPrivateSandboxR2DeleteResponseGuard } from './private_sandbox_admin_r2_delete_response_guard_patch.mjs';
import { patchPrivateSandboxHomepageEmptyState } from './private_sandbox_homepage_empty_state_patch.mjs';

const root = process.cwd();
const output = path.join(root, 'dist', 'private-sandbox-admin');
const expectedAdminSha256 = '620f762bc5c5ae4813cafa7f3d5ad52ed6c867a4567190e44d1b449ad53c081a';
const sandboxProjectRef = 'xfrxvpzmderenmudegqt';
const archiveCommit = 'f2049b748566e9f413fef7c190712ada1ae836f6';
const forbiddenOutputPatterns = [
  /hnlbbtnfmbnbkcgegufa/i,
  /(?:https?:\/\/)?(?:www\.)?sirevya\.com\.co/i,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
  /\bsb_secret_[a-z0-9_-]+/i,
  /\bsk_live_[a-z0-9_-]+/i,
  /\bwhsec_[a-z0-9_-]+/i,
  /\bpub_prod_[a-z0-9_-]+/i,
  /\bSUPABASE_SERVICE_ROLE_KEY\b/i,
];
const textExtensions = new Set(['.html', '.js', '.css', '.json', '.mjs', '.txt', '.xml', '.svg', '.md']);

function countOccurrences(source, needle) {
  return source.split(needle).length - 1;
}

function replaceExactly(source, needle, replacement, expectedCount = 1) {
  const count = countOccurrences(source, needle);
  if (count !== expectedCount) {
    throw new Error(`Expected ${expectedCount} occurrence(s) of ${JSON.stringify(needle)}, found ${count}`);
  }
  return source.replaceAll(needle, replacement);
}

function removeElementById(source, id) {
  const opening = new RegExp(`<div\\b[^>]*\\bid=["']${id}["'][^>]*>`, 'i').exec(source);
  if (!opening) throw new Error(`Could not locate removable Production-only recovery block: ${id}`);
  const tokenPattern = /<\/?div\b[^>]*>/gi;
  tokenPattern.lastIndex = opening.index;
  let depth = 0;
  let match;
  while ((match = tokenPattern.exec(source))) {
    if (/^<\//.test(match[0])) depth -= 1;
    else if (!/\/\s*>$/.test(match[0])) depth += 1;
    if (depth === 0) return source.slice(0, opening.index) + source.slice(tokenPattern.lastIndex);
  }
  throw new Error(`Unclosed recovery block: ${id}`);
}

function removeRange(source, startToken, endToken) {
  const start = source.indexOf(startToken);
  const end = source.indexOf(endToken, start + startToken.length);
  if (start < 0 || end < 0) throw new Error(`Could not safely remove output-only range: ${startToken}`);
  return source.slice(0, start) + source.slice(end);
}

function extractSandboxConfig(sandboxHtml) {
  const url = sandboxHtml.match(/const\s+SUPABASE_URL\s*=\s*["'](https:\/\/[^"']+)["']/)?.[1] || '';
  const key = sandboxHtml.match(/const\s+SUPABASE_KEY\s*=\s*["'](sb_publishable_[^"']+)["']/)?.[1] || '';
  const imageWorker = sandboxHtml.match(/const\s+IMAGE_WORKER_URL\s*=\s*["'](https:\/\/[^"']+)["']/)?.[1] || '';
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== `${sandboxProjectRef}.supabase.co`) {
    throw new Error('sandbox/index.html does not identify the expected Sandbox Supabase project');
  }
  if (!key.startsWith('sb_publishable_') || !imageWorker.includes('sirevya-images-sandbox')) {
    throw new Error('The public Sandbox key or Sandbox image worker could not be verified');
  }
  return { url, key, imageWorker };
}

function preparePrivateAdmin(source, { url, key, imageWorker }) {
  let html = source;
  html = replaceExactly(html, 'const SUPABASE_URL="https://hnlbbtnfmbnbkcgegufa.supabase.co";', `const SUPABASE_URL="${url}";`);
  html = replaceExactly(html, 'const SUPABASE_ANON_KEY="sb_publishable_p2XJjsFd4Hp7LZ1IgfyVAg_hpXnFSSc";', `const SUPABASE_ANON_KEY="${key}";`);
  html = replaceExactly(html, 'const IMAGE_WORKER_URL="https://sirevya-images.variedadesjm99.workers.dev";', `const IMAGE_WORKER_URL="${imageWorker}";`);

  // Remove Production-specific recovery controls and embedded target identifiers from this copy.
  html = removeElementById(html, 'wompiApprovedRecoveryBox');
  html = removeElementById(html, 'wompiManualRecoveryBox');
  html = removeRange(html, 'let wompiManualAttestationBusy=false;', 'function setWompiApprovedRecoveryStatus(message,type=\'\'){');
  html = removeRange(html, 'function setWompiApprovedRecoveryStatus(message,type=\'\'){', 'const dashboardWompiReviewStateBySession=new Map();');
  html = html.replace(/\s*let wompiApprovedRecoveryBusy=false;\s*/g, '\n');
  html = html.replace(/\s*const WOMPI_APPROVED_RECOVERY_TARGET=Object\.freeze\(\{[^;]*\}\);\s*/g, '\n');
  html = html.replace(/\s*updateWompiApprovedRecoveryControl\(\);\s*/g, '\n');

  html = html.replaceAll("location.origin==='https://sirevya.com.co'", 'isPrivateSandboxOrigin()');
  html = html.replaceAll("location.origin!=='https://sirevya.com.co'", '!isPrivateSandboxOrigin()');
  html = html.replaceAll("url.origin!=='https://sirevya.com.co'", '!isPrivateSandboxOrigin(url.origin)');
  html = html.replaceAll("new URL(origin).origin!=='https://sirevya.com.co'", '!isPrivateSandboxOrigin(new URL(origin).origin)');
  html = html.replaceAll("return 'https://sirevya.com.co/admin.html'", "return new URL(origin).origin+'/admin.html'");
  html = html.replaceAll('https://sirevya.com.co', 'http://localhost:4180');
  html = html.replaceAll('http://sirevya.com.co', 'http://localhost:4180');
  html = html.replaceAll('sirevya.com.co', 'localhost:4180');

  if (!html.includes('<meta name="sirevya-environment" content="sandbox">')) {
    html = html.replace('</head>', '  <meta name="sirevya-environment" content="sandbox">\n  <meta name="referrer" content="no-referrer">\n  <link rel="stylesheet" href="./admin/catalog-admin-reference.css" data-private-sandbox-admin-reference>\n</head>');
  }
  if (!html.includes('id="homepage"')) {
    const mount = `      <section id="homepage" class="view">\n        <div class="rowBetween"><div><h2 style="margin:0">Página de inicio · Sandbox</h2><p class="muted">Banners, imágenes, mosaicos de categorías, secciones del catálogo y video. La carga y el guardado requieren la autorización administrativa de Sandbox.</p></div></div>\n        <div id="storefrontHomepageAdmin" class="box" style="margin-top:15px"></div>\n      </section>\n\n`;
    const inventory = html.indexOf('<section id="inventario"');
    if (inventory < 0) throw new Error('The protected root admin has no inventory view anchor for the private homepage mount');
    html = html.slice(0, inventory) + mount + html.slice(inventory);
  }
  if (!html.includes('data-private-sandbox-environment-banner')) {
    html = html.replace('<main class="content">', '<main class="content">\n      <p class="box" data-private-sandbox-environment-banner style="margin:0 0 12px;border-left:4px solid #7b1730">Entorno privado de prueba · Supabase Sandbox · sólo http://localhost:4180 o http://127.0.0.1:4180</p>');
  }
  if (!html.includes('<script src="./admin/catalog-health-panel-integration.js"></script>')) {
    const bodyClose = html.lastIndexOf('</body>');
    if (bodyClose < 0) throw new Error('The root admin HTML has no closing body tag for private-only adapters');
    html = html.slice(0, bodyClose)
      + '  <script src="./admin/catalog-health-panel-integration.js"></script>\n  <script src="./admin/private-sandbox-integration.js"></script>\n'
      + html.slice(bodyClose);
  }
  return html;
}

function prepareArchivedRecovery(source, { url, key }) {
  let html = source;
  html = html.replace("const PUBLISHABLE_KEY = 'sb_publishable_V3xJh5d7k--OEKorPvcyng_RFDc9k07';", `const PUBLISHABLE_KEY = '${key}';`);
  html = html.replace("const configured = new URL(PROJECT_URL).hostname === PROJECT_ID + '.supabase.co' && PROJECT_ID !== 'hnlbbtnfmbnbkcgegufa';", `const configured = PROJECT_ID === '${sandboxProjectRef}' && new URL(PROJECT_URL).href === '${url}/';`);
  html = html.replace('<meta name="robots" content="noindex,nofollow">', '<meta name="robots" content="noindex,nofollow">\n  <meta name="sirevya-environment" content="sandbox">\n  <meta name="referrer" content="no-referrer">');
  const guardAnchor = "  const status = document.getElementById('status');";
  const originGuard = `${guardAnchor}\n  const allowedPrivateOrigins = new Set(['http://localhost:4180', 'http://127.0.0.1:4180']);\n  if (!allowedPrivateOrigins.has(location.origin)) {\n    status.textContent = 'Bloqueado: esta herramienta sólo funciona en el admin privado local de Sandbox.';\n    document.querySelectorAll('button').forEach(button => { button.disabled = true; });\n    return;\n  }`;
  html = replaceExactly(html, guardAnchor, originGuard);
  // Pin the archived panel's otherwise floating CDN dependency to the same reviewed SDK as admin.html.
  html = html.replace(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2"><\/script>/, '<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0" integrity="sha384-gnyZit14c5lnGcarmA166QQjjJXpucw25ogZXuwH3HxxY904zHkBqmxVpelsPorb" crossorigin="anonymous"></script>');
  return html;
}

async function writeText(relative, value) {
  const target = path.join(output, relative);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, value, 'utf8');
}

async function copyFile(relativeSource, relativeTarget = relativeSource) {
  const from = path.join(root, relativeSource);
  const to = path.join(output, relativeTarget);
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.copyFile(from, to);
}

async function collectFiles(dir, prefix = '') {
  const files = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) files.push(...await collectFiles(path.join(dir, entry.name), relative));
    else if (entry.isFile()) files.push(relative);
  }
  return files;
}

const rootAdminPath = path.join(root, 'admin.html');
const sourceAdmin = await fs.readFile(rootAdminPath, 'utf8');
const sourceAdminHash = createHash('sha256').update(sourceAdmin).digest('hex');
if (sourceAdminHash !== expectedAdminSha256) throw new Error(`Root admin.html hash changed; refusing to build: ${sourceAdminHash}`);
try {
  await fs.access(path.join(root, 'sandbox', 'admin.html'));
  throw new Error('Refusing to build: sandbox/admin.html exists; the private-only route must remain absent.');
} catch (error) {
  if (error?.message?.includes('sandbox/admin.html exists')) throw error;
  if (error?.code !== 'ENOENT') throw error;
}

const sandboxHtml = await fs.readFile(path.join(root, 'sandbox', 'index.html'), 'utf8');
const sandboxConfig = extractSandboxConfig(sandboxHtml);
const recoverySource = execFileSync('git', ['show', `${archiveCommit}:sandbox/admin-wompi-recovery.html`], {
  cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
});
if (!recoverySource.includes("const RECOVERY_FUNCTION = 'admin-wompi-exceptional-recovery-sandbox';")) {
  throw new Error('The pinned archived Wompi Sandbox recovery tool did not match its expected contract');
}

await fs.rm(output, { recursive: true, force: true });
await fs.mkdir(output, { recursive: true });
const preparedAdmin = patchPrivateSandboxAdminVariants(preparePrivateAdmin(sourceAdmin, sandboxConfig));
const saveConfirmedAdmin = patchPrivateSandboxAdminSaveConfirmation(preparedAdmin);
const writeConfirmedAdmin = patchPrivateSandboxAdminWriteConfirmations(saveConfirmedAdmin);
const costConfirmedAdmin = patchPrivateSandboxProductCostConfirmation(writeConfirmedAdmin);
const reentryGuardedAdmin = patchPrivateSandboxAdminCreateGuard(costConfirmedAdmin);
const conflictGuardedAdmin = patchPrivateSandboxProductEditConflictGuard(reentryGuardedAdmin);
const r2ResponseGuardedAdmin = patchPrivateSandboxR2DeleteResponseGuard(conflictGuardedAdmin);
const r2CleanupGuardedAdmin = patchPrivateSandboxR2CleanupRetry(r2ResponseGuardedAdmin);
await writeText('admin.html', patchPrivateSandboxAdminGalleryOrder(patchPrivateSandboxAdminInventoryIdempotency(patchPrivateSandboxAdminVariantPhotoVerification(r2CleanupGuardedAdmin))));
await writeText('recovery/admin-wompi-recovery.html', prepareArchivedRecovery(recoverySource, sandboxConfig));

for (const asset of [
  'admin/catalog-admin-reference.css',
  'admin/catalog-health-panel-integration.js',
  'admin/catalog-health-panel.js',
  'admin/catalog-health-panel.css',
  'scripts/admin_csv_preview.mjs',
  'scripts/fase7_csv_preview.mjs',
  'scripts/csv_zip_images.mjs',
]) await copyFile(asset);
const homepageAdminSource = await fs.readFile(path.join(root, 'storefront-homepage-admin.js'), 'utf8');
await writeText('storefront-homepage-admin.js', patchPrivateSandboxHomepageEmptyState(homepageAdminSource));
await copyFile('admin/private-sandbox-integration.js');

await writeText('robots.txt', 'User-agent: *\nDisallow: /\n');
await writeText('PRIVATE-ONLY.txt', 'Private local Sandbox admin bundle. Never publish, deploy, commit as a public Pages artifact, or copy under sandbox/. Serve only at http://localhost:4180 or http://127.0.0.1:4180.\n');

const builtAdmin = await fs.readFile(path.join(output, 'admin.html'));
const builtAdminSha256 = createHash('sha256').update(builtAdmin).digest('hex');
await writeText('PRIVATE-ADMIN.sha256', `${builtAdminSha256}  admin.html\n`);
const files = await collectFiles(output);
for (const relative of files) {
  if (!textExtensions.has(path.extname(relative).toLowerCase())) continue;
  const content = await fs.readFile(path.join(output, relative), 'utf8');
  for (const pattern of forbiddenOutputPatterns) {
    if (pattern.test(content)) throw new Error(`Forbidden Production/private credential reference in ${relative}: ${pattern}`);
  }
}

const builtRecovery = await fs.readFile(path.join(output, 'recovery/admin-wompi-recovery.html'), 'utf8');
for (const [label, condition] of [
  ['Sandbox environment marker', builtAdmin.includes('<meta name="sirevya-environment" content="sandbox">')],
  ['Sandbox project reference', builtAdmin.includes(sandboxProjectRef)],
  ['private homepage mount', builtAdmin.includes('id="storefrontHomepageAdmin"')],
  ['private unconfigured homepage guidance', (await fs.readFile(path.join(output, 'storefront-homepage-admin.js'), 'utf8')).includes('La portada aún no está configurada')],
  ['private product-save reentry guard', builtAdmin.includes('privateSandboxProductSaveInFlight')],
  ['private client/supplier/expense write confirmations', builtAdmin.includes('Supabase no confirmó que el cliente se guardara')],
  ['private stale product edit guard', builtAdmin.includes('assertAdminProductEditSnapshotUnchanged')],
  ['private R2 cleanup retry queue', builtAdmin.includes('SIREVYA_PENDING_R2_PRODUCT_CLEANUP_KEY')],
  ['strict Worker delete response validation', builtAdmin.includes('parseConfirmedAdminR2DeleteResponse')],
  ['private product cost response validation', builtAdmin.includes('adminCostProfileResponseMatches')],
  ['catalog-health integration', builtAdmin.includes('./admin/catalog-health-panel-integration.js')],
  ['private runtime integration', builtAdmin.includes('./admin/private-sandbox-integration.js')],
  ['no public sandbox admin route', !(await fs.access(path.join(root, 'sandbox', 'admin.html')).then(() => true).catch(() => false))],
  ['recovery tool copied into private output', builtRecovery.includes('admin-wompi-exceptional-recovery-sandbox')],
  ['recovery project fixed to Sandbox', builtRecovery.includes(`PROJECT_URL = '${sandboxConfig.url}'`)],
]) if (!condition) throw new Error(`Private admin build contract failed: ${label}`);

console.log('Built private Sandbox admin copy:', output);
console.log('Root admin.html source SHA-256 preserved:', sourceAdminHash);
console.log('Private generated admin.html SHA-256:', builtAdminSha256);
console.log('Sandbox project ref:', sandboxProjectRef);
console.log('Pinned archived recovery commit:', archiveCommit);
console.log('Files:', files.length);
console.log('Private origin guard: http://localhost:4180, http://127.0.0.1:4180');
