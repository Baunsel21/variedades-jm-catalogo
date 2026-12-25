import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const source = fs.readFileSync(new URL('../admin-notifications.js', import.meta.url), 'utf8');
const values = new Map();
const localStorage = {
  getItem(key) { return values.has(key) ? values.get(key) : null; },
  setItem(key, value) { values.set(key, String(value)); },
};
const notices = [];
let permissionRequests = 0;
class FakeNotification {
  static permission = 'default';
  static async requestPermission() { permissionRequests++; FakeNotification.permission = 'granted'; return 'granted'; }
  constructor(title, options) { this.title = title; this.options = options; notices.push(this); }
}
const window = {};
const intervals = [];
const context = vm.createContext({
  window, localStorage, Notification: FakeNotification, crypto: webcrypto,
  TextEncoder, setInterval(fn, ms) { intervals.push({ fn, ms }); return intervals.length; },
  clearInterval() {}, console,
});
vm.runInContext(source, context, { filename: 'admin-notifications.js' });
assert.equal(permissionRequests, 0, 'no se solicita permiso al cargar el módulo');

let authorized = true;
let currentOrders = [{ id: 'cod:baseline-001', source: 'cod', shortId: 'BASE-001' }];
let queryCount = 0;
const statuses = [];
const controller = window.createAdminNotificationController({
  isAuthorized: () => authorized,
  async fetchRecentOrders() { queryCount++; return currentOrders; },
  onStatus(message, kind) { statuses.push({ message, kind }); },
  pollMs: 60_000,
});
assert.equal(controller.resumePriorOptIn(), false, 'no opt-in al abrir el administrador');
assert.equal(permissionRequests, 0);
const enabled = await controller.enableFromUserGesture();
assert.equal(enabled.ok, true);
assert.equal(permissionRequests, 1, 'permiso solicitado tras acción explícita');
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(notices.length, 0, 'el primer sondeo establece línea base sin notificar pedidos anteriores');
assert.equal(queryCount, 1);
for (let attempt = 0; attempt < 20 && !statuses.some(entry => entry.kind === 'ok'); attempt++) {
  await new Promise(resolve => setTimeout(resolve, 0));
}
assert.ok(statuses.some(entry => entry.kind === 'ok'), 'el sondeo inicial termina antes de simular un pedido nuevo');
assert.equal(intervals[0].ms, 60_000);

currentOrders = [
  { id: 'cod:baseline-001', source: 'cod', shortId: 'BASE-001' },
  { id: 'wompi:order-new-42', source: 'wompi', shortId: 'NEW-42' },
];
await controller.poll();
assert.equal(notices.length, 1, 'un pedido nuevo genera exactamente un aviso');
assert.equal(notices[0].title, 'Nuevo pedido · Wompi');
assert.equal(notices[0].options.body, 'Identificador: NEW-42');
assert.doesNotMatch(notices[0].options.body, /phone|tel[eé]fono|direcci[oó]n|correo|@/i);
await controller.poll();
assert.equal(notices.length, 1, 'sondeos sucesivos no repiten el mismo pedido');

const stored = [...values.entries()];
assert.equal(stored.length, 2, 'solo se escriben las dos claves propias de notificaciones');
assert.ok(stored.every(([key]) => key.startsWith('sirevya-admin-notification-')));
assert.doesNotMatch(JSON.stringify(stored), /NEW-42|baseline-001|customer|phone|correo|@/i, 'el almacenamiento guarda hash, no referencias ni PII');
assert.doesNotMatch(source, /api\.telegram\.org|sendMessage|TELEGRAM_BOT_TOKEN/i, 'no llamar ni modificar Telegram');

controller.stop();
assert.equal(controller.isEnabled(), false);
assert.equal(controller.resumePriorOptIn(), false);
authorized = false;
assert.equal(await controller.poll(), false, 'sin sesión autorizada no consulta');
console.log('PASS admin_local_notifications_behavior_regression: permiso opt-in, baseline, polling 60s, dedupe, resumen sin PII, storage mínimo, lifecycle auth y sin Telegram.');
