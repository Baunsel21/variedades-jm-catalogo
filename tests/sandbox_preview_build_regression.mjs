import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(process.cwd(), 'dist', 'sandbox-preview');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const exists = file => fs.existsSync(path.join(root, file));
const index = read('index.html');
const manifest = JSON.parse(read('manifest.webmanifest'));
const homepageJs = read('storefront-homepage.js');
const homepageCss = read('storefront-homepage.css');
const robots = read('robots.txt');
const headers = read('_headers');

assert.match(index, /name=["']sirevya-environment["'] content=["']sandbox["']/i);
assert.match(index, /name=["']robots["'] content=["']noindex,nofollow["']/i);
assert.match(homepageJs, /visual-demo=1/, 'the visual demo must be opt-in through the URL query parameter');
assert.match(index, /xfrxvpzmderenmudegqt\.supabase\.co/,
  'isolated preview must point to the Sandbox Supabase project');
assert.doesNotMatch(index, /hnlbbtnfmbnbkcgegufa/,
  'Production Supabase project must never be packaged');
assert.doesNotMatch(index, /sirevya\.com\.co/,
  'isolated preview metadata must not canonicalize to the Production storefront');
assert.doesNotMatch(index, /\/sandbox\//,
  'root-deployed preview must not retain stale /sandbox/ paths');
assert.match(index, /storefront-homepage\.js/);
assert.match(index, /storefront-homepage\.css/);
assert.match(homepageJs, /visual-demo=1/);
assert.match(homepageJs, /renderVisualDemoHomepage/);\nassert.match(homepageJs, /hostname === 'sandbox-preview\\.sirevya-sandbox-preview\\.pages\\.dev'/,\n  'the isolated preview origin must open the full visual demo without a query parameter');
assert.doesNotMatch(homepageJs, /hnlbbtnfmbnbkcgegufa/);
assert.doesNotMatch(homepageJs, /\/sandbox\//);
assert.match(homepageCss, /homepage-demo-category-grid/);
assert.match(homepageCss, /sirevya-homepage-demo-mode/);
assert.equal(manifest.id, '/');
assert.equal(manifest.start_url, '/?visual-demo=1');
assert.equal(manifest.scope, '/');
assert.match(robots, /Disallow: \/?/);
assert.match(headers, /X-Robots-Tag: noindex, nofollow, noarchive/);
assert.match(headers, /Cache-Control: no-store/);
assert.ok(exists('assets/homepage-demo-hero.webp'), 'the generated editorial hero must be included');
assert.ok(exists('preguntas-frecuentes.html') || exists('preguntas-frecuentes/index.html'),
  'public help page should remain available in the isolated preview');
assert.ok(!exists('admin.html'), 'private admin HTML must never be packaged');
assert.ok(!exists('admin-wompi-recovery.html'), 'private Wompi recovery panel must never be packaged');
assert.ok(!fs.readdirSync(root, { withFileTypes: true }).some(entry => entry.name.startsWith('.env')),
  'environment files must never be packaged');

console.log('PASS sandbox_preview_build_regression: root-path rewrite, Sandbox-only Supabase, no Production origin, noindex headers, no private admin/recovery/env files, and complete visual assets.');
