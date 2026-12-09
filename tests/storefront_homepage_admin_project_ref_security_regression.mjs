import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const projectRef = 'xfrxvpzmderenmudegqt';
const sandboxUrl = `https://${projectRef}.supabase.co`;
const html = fs.readFileSync('sandbox/_admin.html', 'utf8');
const runtime = fs.readFileSync('sandbox/_assets/_storefront-homepage-admin.js', 'utf8');

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `admin runtime must define ${name}()`);
  const open = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = open; i < source.length; i += 1) {
    const char = source[i];
    const next = source[i + 1];
    if (lineComment) { if (char === '\n') lineComment = false; continue; }
    if (blockComment) { if (char === '*' && next === '/') { blockComment = false; i += 1; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = '';
      continue;
    }
    if (char === '/' && next === '/') { lineComment = true; i += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; i += 1; continue; }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`unclosed function ${name}`);
}

assert.ok(html.includes(`<meta name="sirevya-supabase-url" content="${sandboxUrl}">`), 'admin HTML must pin the exact Sandbox project URL');
assert.match(runtime, new RegExp(`const PROJECT_REF = '${projectRef}'`));
assert.ok(runtime.includes('const EXPECTED_SUPABASE_URL = `https://${PROJECT_REF}.supabase.co`'), 'runtime must derive the exact Sandbox Supabase URL');
assert.match(runtime, /function assertSandboxTarget\(\)/);
assert.match(runtime, /key === 'favorites' \? false : row\.active === true/,
  'the admin payload must keep the legacy favorites row inactive');
assert.match(runtime, /key === 'favorites' \? false : row\.show_view_more === true/,
  'the admin payload must keep the legacy favorites row hidden');
assert.match(runtime, /key === 'favorites' \? 99 : integer\(row\.sort_order/,
  'the legacy favorites row must remain at the hidden terminal sort_order');

const guard = extractFunction(runtime, 'isSandboxTarget');
function accepts(url, { env = 'sandbox', anonKey = 'sb_publishable_test_key' } = {}) {
  return vm.runInNewContext(`(() => {
    const PROJECT_REF = ${JSON.stringify(projectRef)};
    const EXPECTED_SUPABASE_URL = ${JSON.stringify(sandboxUrl)};
    const pageUrl = ${JSON.stringify(url)};
    const publicAnonKey = ${JSON.stringify(anonKey)};
    const meta = name => name === 'sirevya-build-target' ? 'preview-local'
      : name === 'sirevya-preview-build' ? 'true'
      : name === 'sirevya-environment' ? ${JSON.stringify(env)} : '';
    const previewBuildMarked = meta('sirevya-build-target') === 'preview-local'
      && meta('sirevya-preview-build') === 'true'
      && meta('sirevya-environment') === 'sandbox';
    ${guard}
    return isSandboxTarget();
  })()`, { URL });
}

assert.equal(accepts(sandboxUrl), true, 'exact HTTPS Sandbox project URL should be accepted');
for (const hostileOrMisconfiguredUrl of [
  'https://hnlbbtnfmbnbkcgegufa.supabase.co',
  `https://${projectRef}.supabase.co.attacker.example`,
  `https://${projectRef}.evil.example`,
  `http://${projectRef}.supabase.co`,
  `https://${projectRef}.supabase.co:8443`,
  `https://${projectRef}.supabase.co/other-project`,
  `https://${projectRef}.supabase.co/?redirect=elsewhere`,
  `https://user@${projectRef}.supabase.co`
]) {
  assert.equal(accepts(hostileOrMisconfiguredUrl), false, `must reject ${hostileOrMisconfiguredUrl}`);
}
assert.equal(accepts(sandboxUrl, { env: 'production' }), false, 'non-Sandbox page marker must fail closed');
assert.equal(accepts(sandboxUrl, { anonKey: '' }), false, 'missing public key must fail closed');

// The same check must guard each remote boundary, not merely startup configuration.
assert.match(runtime, /assertSandboxTarget\(\);[\s\S]{0,500}\.rpc\('admin_get_homepage_config'\)/,
  'the admin read RPC must be preceded by the exact Sandbox target guard');
assert.match(runtime, /assertSandboxTarget\(\);[\s\S]{0,500}\.rpc\('admin_save_homepage_config'/,
  'the admin write RPC must be preceded by the exact Sandbox target guard');
assert.match(runtime, /assertSandboxTarget\(\);[\s\S]{0,600}storage\.upload\(/,
  'Storage upload must be preceded by the exact Sandbox target guard');

console.log('PASS storefront_homepage_admin_project_ref_security_regression: only the exact Sandbox Supabase URL is accepted; Production/lookalike URLs fail closed before admin RPC or Storage operations.');
