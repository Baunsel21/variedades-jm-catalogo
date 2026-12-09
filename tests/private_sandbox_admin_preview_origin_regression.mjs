import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  patchPrivateSandboxAdminHtmlForPreview,
  patchPrivateSandboxIntegrationForPreview,
  validatePrivateSandboxPreviewOrigin,
  privateSandboxLocalOrigins
} from '../scripts/private_sandbox_admin_preview_origin.mjs';

const validOrigin = 'https://4180-private-preview.us5.manus.computer';
assert.equal(validatePrivateSandboxPreviewOrigin(validOrigin), validOrigin);
assert.deepEqual(privateSandboxLocalOrigins(), ['http://localhost:4180', 'http://127.0.0.1:4180']);

for (const invalid of [
  'http://4180-private-preview.us5.manus.computer',
  'https://sirevya.com.co',
  'https://private-preview.pages.dev',
  'https://4180-private-preview.us5.manus.computer/admin.html',
  'https://4180-private-preview.us5.manus.computer/?next=/',
  'https://user:pass@4180-private-preview.us5.manus.computer',
  'https://4180-private-preview.us5.manus.computer:443',
  'https://*.us5.manus.computer',
  'https://4180-private-preview.us5.manus.computer#admin',
  'https://4180-private-preview.us5.manus.computer/'
]) {
  assert.throws(() => validatePrivateSandboxPreviewOrigin(invalid), undefined, 'rejects unsafe origin: ' + invalid);
}

const integrationSource = fs.readFileSync(new URL('../admin/private-sandbox-integration.js', import.meta.url), 'utf8');
const patchedIntegration = patchPrivateSandboxIntegrationForPreview(integrationSource, validOrigin);
assert.ok(patchedIntegration.includes('const LOCAL_ORIGINS = Object.freeze([\\'http://localhost:4180\\', \\'http://127.0.0.1:4180\\']);'));
assert.ok(patchedIntegration.includes('const ALLOWED_ORIGINS = new Set([...LOCAL_ORIGINS, ' + JSON.stringify(validOrigin) + ']);'));
assert.ok(patchedIntegration.includes('function isLocalPrivateSandboxOrigin('));
assert.ok(patchedIntegration.includes('!isLocalPrivateSandboxOrigin()'));
assert.ok(patchedIntegration.includes('global.isPrivateSandboxOrigin = isPrivateSandboxOrigin;'));
assert.ok(patchedIntegration.includes("const PROJECT_REF = 'xfrxvpzmderenmudegqt';"));
assert.doesNotMatch(patchedIntegration, /https:\/\/sirevya\.com\.co/);
assert.throws(
  () => patchPrivateSandboxIntegrationForPreview(integrationSource.replace('const ALLOWED_ORIGINS', 'const ALLOWED_ORIGINS\nconst ALLOWED_ORIGINS'), validOrigin),
  /coincidencia exacta/
);

const banner = 'Entorno privado de prueba · Supabase Sandbox · sólo http://localhost:4180 o http://127.0.0.1:4180';
const htmlFixture = [
  '<!doctype html><html><head>',
  '<meta name="sirevya-environment" content="sandbox">',
  '<meta name="robots" content="noindex,nofollow">',
  '</head><body>',
  '<main><p>' + banner + '</p></main>',
  '<script>const SUPABASE_URL="https://xfrxvpzmderenmudegqt.supabase.co";</script>',
  '</body></html>'
].join('\n');
const patchedHtml = patchPrivateSandboxAdminHtmlForPreview(htmlFixture, validOrigin);
assert.ok(patchedHtml.includes(validOrigin));
assert.ok(patchedHtml.includes('<meta name="sirevya-environment" content="sandbox">'));
assert.ok(patchedHtml.includes('<meta name="robots" content="noindex,nofollow">'));
assert.ok(!patchedHtml.includes('localhost:4180 o http://127.0.0.1:4180'));
assert.throws(
  () => patchPrivateSandboxAdminHtmlForPreview(htmlFixture.replace(banner, 'texto modificado'), validOrigin),
  /coincidencia exacta/
);

const buildScript = fs.readFileSync(new URL('../scripts/build_private_sandbox_admin_preview.mjs', import.meta.url), 'utf8');
assert.match(buildScript, /SIREVYA_PRIVATE_ADMIN_ORIGIN/);
assert.match(buildScript, /patchPrivateSandboxIntegrationForPreview/);
assert.match(buildScript, /patchPrivateSandboxAdminHtmlForPreview/);
assert.match(buildScript, /fs\.rm\(path\.join\(output, 'recovery'\)/);
assert.match(buildScript, /No se realizó deploy, publicación ni escritura remota/);

console.log('PASS private_sandbox_admin_preview_origin_regression: one exact HTTPS Manus origin, preserved local origins, Sandbox project pinning, no wildcard, no path/query/credentials, and Wompi recovery excluded from web preview.');
