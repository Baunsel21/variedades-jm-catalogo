import assert from 'node:assert/strict';
import fs from 'node:fs';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const adapter = fs.readFileSync(new URL('../admin/catalog-health-admin-integration.js', import.meta.url), 'utf8');
const moduleSource = fs.readFileSync(new URL('../admin/catalog-health-panel.js', import.meta.url), 'utf8');
const healthCss = fs.readFileSync(new URL('../admin/catalog-health-panel.css', import.meta.url), 'utf8');
const referenceCss = fs.readFileSync(new URL('../admin/catalog-admin-reference.css', import.meta.url), 'utf8');

assert.match(admin, /href=["']\.\/admin\/catalog-admin-reference\.css["']/);
assert.match(admin, /href=["']\.\/admin\/catalog-health-panel\.css["']/);
assert.match(admin, /<body>\s*<div id="loginScreen"/,
  'the visual theme class must not be present before authentication');
assert.ok(admin.includes('id="sirevyaCatalogHealthDisclosure"'));
assert.ok(admin.includes('id="sirevyaCatalogHealthMount"'));
assert.ok(admin.indexOf('id="sirevyaCatalogHealthMount"') < admin.indexOf('id="inventoryCards"'),
  'catalog health belongs in the existing inventory view, before the existing product list');
assert.ok(admin.includes('<script src="./admin/catalog-health-panel.js"></script>'));
assert.ok(admin.includes('<script src="./admin/catalog-health-admin-integration.js"></script>'));
assert.match(admin, /<title id="docTitle">Sirevya • Panel administrativo<\/title>/);
assert.match(admin, /<h2>Sirevya<\/h2>/);
assert.doesNotMatch(admin, /Variedades JM|Sistema de gestión|Gestión del negocio/,
  'the administrative identity must use the same Sirevya brand as the storefront');
assert.match(admin, /\.brand small[^\n]*Panel administrativo|forEach\(x=>x\.textContent="Panel administrativo"\)/,
  'dynamic brand application must keep the shared Sirevya admin descriptor');
assert.ok(!admin.includes('./admin/catalog-health-panel-integration.js'),
  'the separate Sandbox-only adapter must not be loaded into the authenticated root admin');

const authorizedAt = admin.indexOf("adminSessionAuthorized=true;adminSessionUserId=user.id;");
const activateAt = admin.indexOf("document.body.classList.add('sirevya-admin-reference-legacy');", authorizedAt);
assert.ok(authorizedAt >= 0 && activateAt > authorizedAt,
  'the reference skin is activated only after the existing admin role/session check');
const lockAt = admin.indexOf("adminSessionAuthorized=false;adminSessionUserId='';adminPasswordRecoveryMode=false;");
const removeAt = admin.indexOf("document.body.classList.remove('sirevya-admin-reference-legacy');", lockAt);
assert.ok(lockAt >= 0 && removeAt > lockAt,
  'the reference skin is removed when the existing admin session is locked');

for (const contract of [
  'SirevyaCatalogHealth',
  'api.mount',
  'panel.refresh',
  "wrapAfterRefresh('renderProductos')",
  "wrapAfterRefresh('cargarTodo')",
  'lockAdminPanel',
  'editarProducto(id)',
  'adminSessionAuthorized'
]) assert.ok(adapter.includes(contract), 'missing root admin health integration contract: ' + contract);

assert.doesNotMatch(adapter, /\bfetch\s*\(|\.rpc\s*\(|\.from\s*\(|localStorage|sessionStorage|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM/i,
  'the adapter must reuse the authorized inventory model and must not perform independent backend/storage calls');
assert.doesNotMatch(moduleSource, /\bfetch\s*\(|\.rpc\s*\(|localStorage|sessionStorage|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM/i,
  'the health module must remain read-only');
assert.match(healthCss, /\.sirevya-catalog-health-metrics/);
assert.match(referenceCss, /body\.sirevya-admin-reference-legacy \.sidebar/);
assert.match(referenceCss, /\.sirevya-catalog-health-disclosure/);
assert.match(referenceCss, /#loginScreen \.loginBrand h2/);
assert.match(referenceCss, /@media\s*\(max-width:\s*760px\)/);

console.log('PASS admin_catalog_health_root_admin_regression: authenticated visual skin, read-only health panel, live inventory model, existing editor callback and session cleanup.');
