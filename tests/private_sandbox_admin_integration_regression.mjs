import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = process.cwd();
const output = path.join(root, 'dist', 'private-sandbox-admin');
const expectedRootAdminHash = '620f762bc5c5ae4813cafa7f3d5ad52ed6c867a4567190e44d1b449ad53c081a';
const readRoot = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const readPrivate = relative => fs.readFileSync(path.join(output, relative), 'utf8');
const existsPrivate = relative => fs.existsSync(path.join(output, relative));

const originalAdmin = readRoot('admin.html');
assert.equal(createHash('sha256').update(originalAdmin).digest('hex'), expectedRootAdminHash,
  'the Production/root admin source must remain byte-for-byte unchanged');
assert.equal(fs.existsSync(path.join(root, 'sandbox', 'admin.html')), false,
  'do not create the forbidden sandbox/admin.html recovery route');

execFileSync(process.execPath, ['scripts/build_private_sandbox_admin.mjs'], { cwd: root, stdio: 'pipe' });
const privateAdmin = readPrivate('admin.html');
const privateHashSidecar = readPrivate('PRIVATE-ADMIN.sha256').trim();
const homepageModule = readPrivate('storefront-homepage-admin.js');
const healthAdapter = readPrivate('admin/catalog-health-panel-integration.js');
const privateAdapter = readPrivate('admin/private-sandbox-integration.js');
const recoveryPanel = readPrivate('recovery/admin-wompi-recovery.html');
const referenceCss = readPrivate('admin/catalog-admin-reference.css');
const sandboxStorefront = readRoot('sandbox/index.html');
const publicBuilder = readRoot('scripts/build_sandbox_preview.mjs');
const sandboxKey = sandboxStorefront.match(/const SUPABASE_KEY="(sb_publishable_[^"]+)";/)?.[1];
const workerUrl = sandboxStorefront.match(/const IMAGE_WORKER_URL="(https:\/\/[^\"]+)";/)?.[1];
assert.ok(sandboxKey && workerUrl, 'the public Supabase Sandbox key and Sandbox image worker must exist in the storefront source');

assert.match(privateAdmin, /ADMIN_POS_SALE_PENDING_KEY/,
  'the generated private POS form must persist an idempotency key for uncertain sales');
assert.match(privateAdmin, /p_request_id:requestId/,
  'the generated private POS form must send the saved request key to the secure inventory-sale RPC');
assert.match(privateAdmin, /if\(adminPosSaleSubmitting\)return false/,
  'the generated private POS handler must block a concurrent second submit');
assert.doesNotMatch(originalAdmin, /p_request_id:requestId/,
  'POS idempotency enhancement must remain in the generated private copy, not the tracked root admin');
assert.match(privateAdmin, /name="sirevya-environment" content="sandbox"/);
assert.match(privateAdmin, /name="robots" content="noindex,nofollow"/);
assert.match(privateAdmin, /const SUPABASE_URL="https:\/\/xfrxvpzmderenmudegqt\.supabase\.co"/);
assert.ok(privateAdmin.includes(`const SUPABASE_ANON_KEY="${sandboxKey}";`), 'the private admin must use only the current public Sandbox key');
assert.ok(privateAdmin.includes(`const IMAGE_WORKER_URL="${workerUrl}";`), 'the private copy must upload/display R2 images through the Sandbox worker');
assert.match(privateAdmin, /href="\.\/admin\/catalog-admin-reference\.css"/);
assert.match(privateAdmin, /class="navbtn" data-view="homepage"/,
  'the authenticated existing navigation must retain the homepage entry');
assert.match(privateAdmin, /id="homepage" class="view"[\s\S]*?id="storefrontHomepageAdmin"/,
  'the private homepage view must provide the existing editor module mount');
assert.match(privateAdmin, /src="\.\/storefront-homepage-admin\.js"/);
assert.equal((privateAdmin.match(/<script src="\.\/storefront-homepage-admin\.js"><\/script>/g) || []).length, 1,
  'the private admin must load the real homepage editor exactly once');
assert.doesNotMatch(privateAdmin, /homepage-controls-preview/,
  'the local homepage prototype must not load in the private admin');
assert.match(privateAdmin, /src="\.\/admin\/catalog-health-panel-integration\.js"/);
assert.match(privateAdmin, /src="\.\/admin\/private-sandbox-integration\.js"/);
assert.doesNotMatch(privateAdmin, /catalog-health-admin-integration\.js/,
  'the #173 root-admin integration must not mount a second Sandbox health controller');
const referenceCssIndex = privateAdmin.indexOf('href="./admin/catalog-admin-reference.css"');
const editorScriptIndex = privateAdmin.indexOf('<script src="./storefront-homepage-admin.js"></script>');
const healthScriptIndex = privateAdmin.indexOf('<script src="./admin/catalog-health-panel-integration.js"></script>');
const privateScriptIndex = privateAdmin.indexOf('<script src="./admin/private-sandbox-integration.js"></script>');
assert.ok(referenceCssIndex >= 0 && referenceCssIndex < editorScriptIndex
  && editorScriptIndex < healthScriptIndex && healthScriptIndex < privateScriptIndex,
  'the private CSS, real editor, health adapter and private integration must load in order');
assert.match(privateAdmin, /data-private-sandbox-environment-banner/);

const rootHomepageModule = readRoot('storefront-homepage-admin.js');
assert.ok(rootHomepageModule.includes("shell.editors.append(settings, banners, categories, sections);"),
  'the tracked homepage editor source must remain unchanged');
assert.ok(homepageModule.includes("La portada aún no está configurada"),
  'only the private generated copy must receive the unconfigured homepage guidance');
assert.notEqual(homepageModule, rootHomepageModule,
  'the private generated copy may include the isolated empty-state enhancement');
assert.equal(createHash('sha256').update(privateAdmin).digest('hex'), privateHashSidecar.split(/\s+/)[0],
  'the generated private HTML SHA-256 sidecar must match the actual output');
assert.match(privateHashSidecar, /^[a-f0-9]{64}\s+admin\.html$/);
assert.match(homepageModule, /EXPECTED_PROJECT_REF = 'xfrxvpzmderenmudegqt'/);
assert.match(homepageModule, /adminSessionAuthorized/);
assert.match(homepageModule, /assertCurrentAdminAuthorization/);
assert.match(homepageModule, /sb\.rpc\('admin_get_homepage_config'\)/);
assert.match(homepageModule, /sb\.rpc\('admin_save_homepage_config'/);
assert.match(homepageModule, /media_type === 'video'/,
  'the copied homepage editor must retain image/video banners, categories, sections and save support');

assert.equal(healthAdapter, readRoot('admin/catalog-health-panel-integration.js'));
assert.match(healthAdapter, /adminSessionAuthorized/);
assert.match(healthAdapter, /typeof productos !== 'undefined' && Array\.isArray\(productos\)/);
assert.match(healthAdapter, /global\.getImageUrl\(text\)/,
  'R2 object keys must be mapped using the existing Sandbox image URL helper');
assert.doesNotMatch(healthAdapter, /\bsb\.(?:from|rpc)\s*\(/,
  'the catalog panel must reuse cached products and must not query Supabase again');
assert.match(privateAdapter, /imageProbeCache/);
assert.match(privateAdapter, /global\.Image/);
assert.match(privateAdapter, /loaded === false/);
assert.match(privateAdapter, /cachedProducts\(\)/);
assert.doesNotMatch(privateAdapter, /\bsb\.(?:from|rpc)\s*\(/,
  'broken-image checks must probe image URLs and never duplicate catalog reads');
assert.match(privateAdapter, /ALLOWED_ORIGINS = new Set\(\[[\s\S]*http:\/\/localhost:4180[\s\S]*http:\/\/127\.0\.0\.1:4180/);
assert.match(privateAdapter, /adminAuthOperationStillCurrent/);
assert.match(privateAdapter, /'sirevya-admin-reference-legacy'/,
  'the reference stylesheet class must be applied only after a current authorized session');
assert.match(privateAdapter, /button\.dataset\.privateSandboxRecovery = 'true'/);
assert.match(privateAdapter, /currentAuthorizedContext\(\)/,
  'the Recovery navigation action must remain gated by a current authenticated admin context');
assert.match(privateAdapter, /recovery\/admin-wompi-recovery\.html/);

assert.match(recoveryPanel, /name="sirevya-environment" content="sandbox"/);
assert.match(recoveryPanel, /PROJECT_ID = 'xfrxvpzmderenmudegqt'/);
assert.ok(recoveryPanel.includes(`const PUBLISHABLE_KEY = '${sandboxKey}';`));
assert.match(recoveryPanel, /admin-wompi-transaction-read-sandbox/);
assert.match(recoveryPanel, /admin-wompi-exceptional-recovery-sandbox/);
assert.match(recoveryPanel, /admin-wompi-sandbox-recovery/);
assert.match(recoveryPanel, /allowedPrivateOrigins = new Set\(\['http:\/\/localhost:4180', 'http:\/\/127\.0\.0\.1:4180'\]\)/);
assert.match(recoveryPanel, /is_store_admin|rpc\('is_store_admin'\)/,
  'the archived recovery tool must retain the Sandbox admin verification');
assert.match(recoveryPanel, /SOLO SANDBOX/);
assert.match(referenceCss, /body\.sirevya-admin-reference-legacy/);

for (const [name, text] of [
  ['admin.html', privateAdmin],
  ['homepage module', homepageModule],
  ['recovery panel', recoveryPanel],
  ['private adapter', privateAdapter],
]) {
  assert.doesNotMatch(text, /hnlbbtnfmbnbkcgegufa|sirevya\.com\.co/,
    `${name} must not reference the commercial Production project or domain`);
  assert.doesNotMatch(text, /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bsb_secret_[a-z0-9_-]+|\bsk_live_[a-z0-9_-]+|\bwhsec_[a-z0-9_-]+|\bpub_prod_[a-z0-9_-]+|\bSUPABASE_SERVICE_ROLE_KEY\b/i,
    `${name} must not embed private/Production credentials`);
}
for (const forbidden of [
  'WOMPI_APPROVED_RECOVERY_TARGET',
  '1538717-1794948766-44060',
  'SW-A5AE9363E6F14D4E946F1C4ED0F5A9EA',
  'wompiManualRecoveryBox',
  'wompiApprovedRecoveryBox',
]) assert.equal(privateAdmin.includes(forbidden), false, `Production-specific recovery data/control remains: ${forbidden}`);

assert.equal(existsPrivate('admin/catalog-health-panel.js'), true);
assert.equal(existsPrivate('admin/catalog-health-panel.css'), true);
assert.equal(existsPrivate('admin/catalog-admin-reference.css'), true);
assert.equal(existsPrivate('PRIVATE-ADMIN.sha256'), true);
assert.equal(existsPrivate('homepage-controls-preview.js'), false,
  'the private admin bundle must not contain the local homepage prototype');
assert.equal(existsPrivate('admin/catalog-health-admin-integration.js'), false,
  'the #173 root-admin adapter must remain outside the private Sandbox build');
assert.equal(existsPrivate('scripts/admin_csv_preview.mjs'), true);
assert.equal(existsPrivate('scripts/fase7_csv_preview.mjs'), true);
assert.equal(existsPrivate('scripts/csv_zip_images.mjs'), true);
assert.equal(existsPrivate('robots.txt'), true);
assert.equal(existsPrivate('PRIVATE-ONLY.txt'), true);
assert.equal(existsPrivate('sandbox/admin.html'), false);
assert.equal(publicBuilder.includes('private-sandbox-admin'), false,
  'the public Pages builder must not include or invoke the private admin builder');
assert.doesNotMatch(readRoot('sandbox/index.html'), /admin-wompi-recovery|private-sandbox-admin/,
  'the public storefront must not link to the private admin or recovery route');

const inlineAdmin = privateAdmin.match(/<script>\s*([\s\S]*?)<\/script>/i)?.[1];
const inlineRecovery = recoveryPanel.match(/<script>\s*([\s\S]*?)<\/script>/i)?.[1];
assert.ok(inlineAdmin && inlineRecovery, 'both private HTML documents must contain their expected inline scripts');
new vm.Script(inlineAdmin, { filename: 'private-admin-inline.js' });
new vm.Script(inlineRecovery, { filename: 'private-recovery-inline.js' });
new vm.Script(privateAdapter, { filename: 'private-sandbox-integration.js' });
new vm.Script(healthAdapter, { filename: 'catalog-health-panel-integration.js' });
for (const relative of [
  'storefront-homepage-admin.js', 'admin/catalog-health-panel.js',
  'scripts/admin_csv_preview.mjs', 'scripts/fase7_csv_preview.mjs', 'scripts/csv_zip_images.mjs'
]) execFileSync(process.execPath, ['--check', path.join(output, relative)], { stdio: 'pipe' });

console.log('PASS private_sandbox_admin_integration_regression: exact source hash; private-only build; Sandbox project/key/worker; authenticated homepage; cached catalog health and broken-image probes without duplicate queries; archived authenticated recovery in private navigation; no Production target/domain/credential or public-storefront link.');
