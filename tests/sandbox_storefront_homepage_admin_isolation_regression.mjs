import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const htmlPath = path.join(repoRoot, 'sandbox/_admin.html');
const scriptPath = path.join(repoRoot, 'sandbox/_assets/_storefront-homepage-admin.js');
const cssPath = path.join(repoRoot, 'sandbox/_assets/_storefront-homepage-admin.css');
const editorHtml = await readFile(htmlPath, 'utf8');
const editor = await readFile(scriptPath, 'utf8');
const css = await readFile(cssPath, 'utf8');
const sandboxIndex = await readFile(path.join(repoRoot, 'sandbox/index.html'), 'utf8');

assert.equal(existsSync(path.join(repoRoot, 'sandbox/admin.html')), false,
  'the editor must not be published at sandbox/admin.html');
assert.ok(path.relative(repoRoot, htmlPath).startsWith(`sandbox${path.sep}_`),
  'the entrypoint must remain under an underscore-prefixed preview-only path');
assert.ok(path.relative(repoRoot, scriptPath).includes(`${path.sep}_assets${path.sep}`),
  'the editor script must remain in an underscore-prefixed private directory');
assert.ok(path.relative(repoRoot, cssPath).includes(`${path.sep}_assets${path.sep}`),
  'the editor CSS must remain in an underscore-prefixed private directory');
assert.match(editorHtml, /href="\.\/_assets\/_storefront-homepage-admin\.css(?:\?[^\"]*)?"/);
assert.match(editorHtml, /src="\.\/_assets\/_storefront-homepage-admin\.js(?:\?[^\"]*)?"/);
assert.doesNotMatch(editorHtml, /(?:src|href)="[^"]*\/admin\.html/i,
  'the preview editor must not reuse the Production admin entrypoint');
assert.doesNotMatch(editorHtml, /storefront-homepage-admin\.js"><\/script>/,
  'the Production admin script must not be reused');

// The Production administrator must remain byte-for-byte identical to the checkout baseline.
const trackedProductionAdmin = execFileSync('git', ['show', 'HEAD:admin.html'], { cwd: repoRoot, encoding: null });
const currentProductionAdmin = await readFile(path.join(repoRoot, 'admin.html'));
assert.deepEqual(currentProductionAdmin, trackedProductionAdmin,
  'Production admin.html changed; the Sandbox editor must not modify Production administration');

const sandboxUrl = 'https://xfrxvpzmderenmudegqt.supabase.co';
const htmlUrl = editorHtml.match(/<meta\s+name="sirevya-supabase-url"\s+content="([^"]+)"/i)?.[1];
const htmlAnonKey = editorHtml.match(/<meta\s+name="sirevya-supabase-anon-key"\s+content="([^"]+)"/i)?.[1];
const storefrontAnonKey = sandboxIndex.match(/const\s+SUPABASE_KEY\s*=\s*["']([^"']+)["']/)?.[1];
assert.equal(htmlUrl, sandboxUrl, 'the entrypoint must embed the exact Sandbox URL');
assert.ok(storefrontAnonKey, 'sandbox/index.html must continue to expose its existing public anon key');
assert.equal(htmlAnonKey, storefrontAnonKey,
  'the editor must reuse only the existing public anon key from sandbox/index.html');
assert.match(editorHtml, /<meta\s+name="sirevya-environment"\s+content="sandbox"/i);
assert.match(editorHtml, /<meta\s+name="sirevya-preview-build"\s+content="true"/i);
assert.match(editorHtml, /<meta\s+name="sirevya-build-target"\s+content="preview-local"/i);

const remoteSupabaseHosts = [...`${editorHtml}\n${editor}`.matchAll(/https:\/\/([a-z0-9.-]+\.supabase\.co)/gi)].map(match => match[1]);
assert.deepEqual([...new Set(remoteSupabaseHosts)], ['xfrxvpzmderenmudegqt.supabase.co'],
  'all hard-coded Supabase hosts in the editor must be the authorized Sandbox');
assert.doesNotMatch(`${editorHtml}\n${editor}`, /(?:service_role|sb_secret_[a-z0-9_-]+|SUPABASE_SERVICE_ROLE)/i,
  'no private Supabase credential may be introduced');

// RPC-only data access: the only remote RPCs are the two named server-admin functions.
const rpcNames = [...editor.matchAll(/\.rpc\(\s*['"]([^'"]+)['"]/g)].map(match => match[1]).sort();
assert.deepEqual(rpcNames, ['admin_get_homepage_config', 'admin_get_homepage_config', 'admin_save_homepage_config'].sort(),
  'load, save, and post-save verification must use only the two Sandbox homepage RPCs');
assert.doesNotMatch(editor, /\.from\(\s*['"](?:categories|products|product_images|store_settings|orders|profiles)['"]/i,
  'the editor must not query or mutate another table');
assert.match(editor, /admin_get_homepage_config/);
assert.match(editor, /admin_save_homepage_config/);
assert.match(editor, /serverAuthorized/);
assert.match(editor, /is_store_admin|ACL del servidor|autorizó la sesión/,
  'the UI must rely on the server-side authorization enforced by the admin RPC');
assert.match(editor, /state\.client\.rpc\('admin_save_homepage_config',\s*\{\s*p_config:\s*payload\s*\}\)/);
assert.match(editor, /const verified = await state\.client\.rpc\('admin_get_homepage_config'\)/,
  'a successful save must be verified through the authorized read RPC');

const sandboxGuard = editor.slice(editor.indexOf('function isSandboxTarget()'), editor.indexOf('function assertSandboxTarget()'));
assert.match(sandboxGuard, /previewBuildMarked/);
assert.match(sandboxGuard, /pageUrl !== EXPECTED_SUPABASE_URL/);
assert.match(sandboxGuard, /parsed\.hostname === `\$\{PROJECT_REF\}\.supabase\.co`/);
assert.match(editor, /const EXPECTED_SUPABASE_URL = `https:\/\/\$\{PROJECT_REF\}\.supabase\.co`/);
const remoteBoot = editor.slice(editor.indexOf('async function bootRemote()'), editor.indexOf('bindEvents();'));
assert.ok(remoteBoot.indexOf('if (!isSandboxTarget())') < remoteBoot.indexOf('window.supabase.createClient'),
  'the exact Sandbox/build guard must run before a Supabase client is created');
assert.match(remoteBoot, /state\.client\.auth\.getSession\(\)/);

// Local review uses the marked preview build, one shared localStorage key and the root store iframe.
assert.match(editor, /const LOCAL_STORAGE_KEY = 'sirevya-homepage-preview-v1'/);
assert.match(editor, /requestedLocalPreview && previewBuildMarked/);
assert.match(editor, /if \(requestedLocalPreview && !previewBuildMarked\)[\s\S]*?return;/);
assert.match(editor, /__SIREVYA_PREVIEW_DATA_READY/);
assert.match(editor, /__SIREVYA_PREVIEW_PRODUCTS/);
assert.match(editor, /__SIREVYA_PREVIEW_DEFAULT_CONFIG/);
assert.match(editor, /new URL\('\/preview-catalog\.json', window\.location\.href\)/);
assert.match(editor, /snapshotUrl\.origin !== window\.location\.origin/);
assert.match(editor, /previewFrame\.src = '\/\?preview=local'/);
assert.match(editor, /window\.localStorage\.setItem\(LOCAL_STORAGE_KEY, JSON\.stringify\(draft\)\)/);
assert.match(editor, /textContent = state\.localMode \? 'Preview-local · sin sesión'/);
assert.match(editorHtml, /id="local-save-button"[^>]*>Guardar borrador local<\/button>/);
assert.match(editorHtml, /id="save-button"[^>]*>Guardar Sandbox<\/button>/);
const localBoot = editor.slice(editor.indexOf('async function bootLocalPreview()'), editor.indexOf('function clearRemoteState()'));
assert.doesNotMatch(localBoot, /createClient|\.auth\.|\.rpc\(/,
  'local preview must not create a client, authenticate, or execute an RPC');
const localSave = editor.slice(editor.indexOf('function saveLocalDraft()'), editor.indexOf('function confirmDiscard()'));
assert.doesNotMatch(localSave, /\.rpc\(|\.upload\(|createClient/,
  'the local draft button must write only the dedicated localStorage key');
assert.match(editor, /saveButton\.hidden = state\.localMode/);
assert.match(editor, /localSaveButton\.hidden = !state\.localMode/);

// Images become bounded WebP uploads under the user-specific RLS path in the one Sandbox bucket.
assert.match(editor, /const STORAGE_BUCKET = 'sirevya-sandbox-admin'/);
assert.match(editor, /const MAX_WEBP_BYTES = 5 \* 1024 \* 1024/);
assert.match(editor, /contentType:\s*'image\/webp'/);
assert.match(editor, /upsert:\s*false/);
assert.match(editor, /homepage\/\$\{userId\}\/\$\{window\.crypto\.randomUUID\(\)\}\.webp/);
assert.match(editor, /state\.client\.storage\.from\(STORAGE_BUCKET\)/);
const uploadBody = editor.slice(editor.indexOf('async function uploadImage('), editor.indexOf('function moveRow('));
assert.ok(uploadBody.indexOf('assertSandboxTarget();') < uploadBody.indexOf('storage.upload(objectPath, webp'),
  'upload must re-check the exact Sandbox project before Storage insert');
assert.ok(uploadBody.indexOf('if (state.localMode)') < uploadBody.indexOf('storage.upload(objectPath, webp'),
  'local preview must block image uploads');
assert.match(editor, /input\.disabled = state\.localMode/,
  'local preview should disable upload inputs before users attempt a remote operation');
const webpConverter = editor.slice(editor.indexOf('async function makeWebp('), editor.indexOf('async function uploadImage('));
assert.match(webpConverter, /'createImageBitmap' in window/);
assert.match(webpConverter, /signature\.slice\(8, 12\) !== 'WEBP'/);
assert.doesNotMatch(editor, /storage\.(?:remove|list)\s*\(/i,
  'the editor must not gain Storage deletion or enumeration access');

// Banner, category and commercial block editing. The contract-only legacy row is never rendered.
for (const field of ['image_url', 'mobile_image_url', 'title', 'subtitle', 'button_label', 'category_id', 'display_name', 'sort_order', 'active', 'is_featured', 'product_ids', 'product_limit', 'show_view_more', 'layout']) {
  assert.ok(editor.includes(field), `missing homepage editor field ${field}`);
}
for (const key of ['best_sellers', 'promotions', 'special_offers']) assert.ok(editor.includes(`'${key}'`));
assert.match(editor, /key === 'favorites' \? false : row\.active === true/);
assert.match(editor, /VISIBLE_SECTION_KEYS/);
assert.doesNotMatch(`${editorHtml}\n${editor}`, /Favoritos|♥|❤/u,
  'the legacy row must not be surfaced as a personal Favorites feature');
assert.match(editor, /media_type/);
assert.match(editor, /video_url/,
  'the editor must preserve the optional fields accepted by the installed RPC contract');

// Parse both browser assets before any visual run; CSS must include the responsive private editor and iframe.
new vm.Script(editor, { filename: 'sandbox/_assets/_storefront-homepage-admin.js' });
assert.match(css, /#store-preview/);
assert.match(css, /@media\(max-width:720px\)/);
assert.match(css, /\[hidden\]\s*\{\s*display:\s*none/);

console.log('PASS: Production admin byte-preserved; Sandbox-only RPC/Storage guards; private route; isolated preview-local/localStorage iframe; WebP and homepage edit contract.');
console.log('NOTE: this static regression cannot grant or prove server-side admin ACL; the deployed admin RPC and Storage RLS policies remain authoritative.');
