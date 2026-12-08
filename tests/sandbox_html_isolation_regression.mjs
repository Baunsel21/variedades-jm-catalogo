import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../sandbox/index.html', import.meta.url), 'utf8');
const manifest = JSON.parse(fs.readFileSync(new URL('../sandbox/manifest.webmanifest', import.meta.url), 'utf8'));

assert.match(html, /<meta\s+name=["']sirevya-environment["']\s+content=["']sandbox["']/i,
  'Sandbox HTML must retain its explicit environment marker');
assert.match(html, /<meta\s+name=["']robots["']\s+content=["']noindex\s*,\s*nofollow["']/i,
  'Sandbox HTML must remain excluded from search indexing');
assert.ok(html.includes('href="/sandbox/manifest.webmanifest"'),
  'Sandbox HTML must load its own scoped PWA manifest');
assert.equal(manifest.scope, '/sandbox/', 'the PWA scope must not escape the Sandbox route');
assert.equal(manifest.start_url, '/sandbox/', 'the PWA start URL must remain inside Sandbox');

const projectHosts = [...new Set(
  [...html.matchAll(/https:\/\/([a-z0-9-]+)\.supabase\.co/gi)].map(match => match[1].toLowerCase())
)];
assert.deepEqual(projectHosts, ['xfrxvpzmderenmudegqt'],
  'all Supabase endpoints in the public Sandbox HTML must point only to the Sandbox project');

console.log('PASS: Sandbox environment marker, noindex policy, PWA scope and Supabase project isolation.');
