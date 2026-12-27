import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const notifications = fs.readFileSync(new URL('../admin-notifications.js', import.meta.url), 'utf8');
const worker = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const pushMigration = fs.readFileSync(new URL('../supabase/migrations/20261227025833_20261225011000_admin_push_subscriptions_encrypted.sql', import.meta.url), 'utf8');

assert.match(html, /<script src="\/admin-notifications\.js\?v=20261225-opt-in"><\/script>/,
  'el controlador se carga en el administrador, no en el storefront');
assert.match(html, /id="adminLocalNotificationToggle"[^>]*onclick="toggleAdminLocalNotifications\(\)"/);
assert.match(html, /id="adminLocalNotificationStatus"[^>]*aria-live="polite"/);

const fetchOrders = html.match(/async fetchRecentOrders\(\)\s*\{([\s\S]*?)\n\s*\},\n\s*onStatus/);
assert.ok(fetchOrders, 'existe un fetcher dedicado para el sondeo de notificaciones');
assert.match(fetchOrders[1], /await assertCurrentAdminAuthorization\(userId,authEpoch\)/,
  'cada sondeo verifica la autorización actual');
assert.match(fetchOrders[1], /admin_list_active_cod_orders',\{p_limit:20,p_offset:0\}/);
assert.match(fetchOrders[1], /admin_list_wompi_orders_with_environment',\{p_limit:20,p_offset:0\}/);
assert.doesNotMatch(fetchOrders[1], /cargarPedidos|fetchAllAdminOrderRows/,
  'el sondeo no usa la carga completa del módulo de pedidos');
assert.match(fetchOrders[1], /\{id:source\+'\:'\+id,source,shortId:id\.slice\(-8\)\}/,
  'solo entrega ID, fuente e identificador corto al controlador');

const startApp = html.match(/async function startApp\(\)\s*\{([\s\S]*?)\n\}\nfunction consumeTelegramWebOrderDeepLink/);
assert.ok(startApp, 'se localiza el ciclo de autenticación principal');
assert.ok(startApp[1].indexOf("sb.rpc('is_store_admin')") < startApp[1].indexOf('adminSessionAuthorized=true'),
  'la autorización se valida antes de habilitar el panel');
assert.ok(startApp[1].indexOf('adminSessionAuthorized=true') < startApp[1].indexOf('resumePriorOptIn()'),
  'un opt-in previo solo se reanuda luego de autenticar al administrador');
assert.doesNotMatch(startApp[1], /enableFromUserGesture|requestPermission/,
  'al iniciar sesión no se solicita permiso automáticamente');

const lock = html.match(/function lockAdminPanel\([\s\S]*?\n\}\nfunction ensureAdminAuthClient/);
assert.ok(lock);
assert.match(lock[0], /adminLocalNotificationController\.stop\(\{keepPreference:true\}\)/,
  'cerrar/bloquear sesión detiene el polling');
assert.doesNotMatch(html, /api\.telegram\.org|sendMessage|TELEGRAM_BOT_TOKEN/i,
  'la integración no hace llamadas a Telegram');

assert.match(worker, /addEventListener\('push'/);
assert.match(worker, /type !== 'sirevya-admin-order'/);
assert.doesNotMatch(worker, /pushManager\.subscribe|Notification\.requestPermission/i,
  'los handlers no crean suscripciones ni piden permisos');
assert.match(pushMigration, /subscription_envelope jsonb NOT NULL[\s\S]*?subscription_envelope \? 'iv'[\s\S]*?subscription_envelope \? 'ciphertext'/);
assert.match(pushMigration, /ENABLE ROW LEVEL SECURITY/);
assert.match(pushMigration, /REVOKE ALL ON TABLE private\.admin_push_subscriptions FROM PUBLIC, anon, authenticated/);
assert.match(pushMigration, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE private\.admin_push_subscriptions TO service_role/);

console.log('PASS admin_local_notifications_integration_regression: botón/admin auth, 20 COD + 20 Wompi, PII minimizada, cierre de sesión y Push solo preparado.');
