'use strict';

/**
 * Notificaciones locales solo para el panel administrador.
 * El permiso se solicita desde la acción explícita del usuario. No invoca Telegram
 * ni escribe pedidos o información personal al almacenamiento del navegador.
 */
const SIREVYA_ADMIN_NOTIFICATION_DEDUPE = 'sirevya-admin-notification-dedupe-v1';
const SIREVYA_ADMIN_NOTIFICATION_ENABLED = 'sirevya-admin-notification-enabled-v1';
const SIREVYA_ADMIN_NOTIFICATION_POLL_MS = 60_000;

function readAdminNotificationDedupe() {
  try {
    const raw = localStorage.getItem(SIREVYA_ADMIN_NOTIFICATION_DEDUPE);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter(value => typeof value === 'string') : []);
  } catch (_) { return new Set(); }
}
function writeAdminNotificationDedupe(values) {
  try { localStorage.setItem(SIREVYA_ADMIN_NOTIFICATION_DEDUPE, JSON.stringify([...values].slice(-100))); }
  catch (_) { /* Best-effort; notification failure cannot affect orders. */ }
}
function isAdminNotificationEnabled() {
  try { return localStorage.getItem(SIREVYA_ADMIN_NOTIFICATION_ENABLED) === 'true'; }
  catch (_) { return false; }
}
function setAdminNotificationEnabled(enabled) {
  try { localStorage.setItem(SIREVYA_ADMIN_NOTIFICATION_ENABLED, enabled ? 'true' : 'false'); }
  catch (_) { /* settings are optional */ }
}
async function requestAdminNotificationPermission() {
  if (typeof Notification === 'undefined') return { ok: false, reason: 'unsupported' };
  if (Notification.permission === 'denied') return { ok: false, reason: 'denied' };
  const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
  return permission === 'granted' ? { ok: true } : { ok: false, reason: permission };
}
async function notificationDedupeId(id) {
  const bytes = new TextEncoder().encode(String(id));
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('Secure SHA-256 is unavailable');
  const digest = new Uint8Array(await subtle.digest('SHA-256', bytes));
  return [...digest].map(value => value.toString(16).padStart(2, '0')).join('');
}
function safeOrderSummary(order) {
  const source = order?.source === 'wompi' ? 'Wompi' : 'Contraentrega';
  const shortId = String(order?.shortId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(-8) || 'nuevo';
  return { title: `Nuevo pedido · ${source}`, body: `Identificador: ${shortId}` };
}
function showAdminLocalNotification({ id, title = 'Sirevya', body = 'Hay una actualización en el administrador.' } = {}) {
  if (!id || typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  const seen = readAdminNotificationDedupe();
  if (seen.has(id)) return false;
  try {
    new Notification(title, { body, tag: `sirevya-admin-${id}`, renotify: false, icon: '/assets/pwa/icon-192.png' });
    seen.add(id);
    writeAdminNotificationDedupe(seen);
    return true;
  } catch (_) { return false; }
}

function createAdminNotificationController({ isAuthorized, isPushActive = () => false, fetchRecentOrders, onStatus, pollMs = SIREVYA_ADMIN_NOTIFICATION_POLL_MS } = {}) {
  let timer = null;
  let inFlight = false;
  let baselineInitialized = false;
  let stopped = true;
  let lastSeen = readAdminNotificationDedupe();
  const status = (message, kind = '') => { try { onStatus?.(message, kind); } catch (_) {} };
  const authorized = () => { try { return isAuthorized?.() === true; } catch (_) { return false; } };
  function stop({ keepPreference = false } = {}) {
    stopped = true;
    if (timer !== null) clearInterval(timer);
    timer = null;
    baselineInitialized = false;
    if (!keepPreference) setAdminNotificationEnabled(false);
    status('Avisos locales desactivados. No se enviaron mensajes por Telegram.');
  }
  async function poll() {
    if (stopped || inFlight) return false;
    if (!authorized()) { stop({ keepPreference: true }); status('Avisos en pausa: sesión administrativa no autorizada.'); return false; }
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      stop({ keepPreference: true }); status('Avisos no disponibles: Chrome no concedió el permiso.'); return false;
    }
    try {
      // El callback solo debe devolver true tras confirmación backend de estado ready/active.
      if ((await isPushActive?.()) === true) { status('Push backend está activo; el sondeo local de pedidos se pausa para no duplicar avisos.', 'ok'); return true; }
    } catch (_) { /* Sin confirmación backend, se mantiene el sondeo local opt-in. */ }
    inFlight = true;
    try {
      const orders = await fetchRecentOrders?.();
      if (!Array.isArray(orders)) throw new Error('invalid order response');
      const current = new Set();
      for (const order of orders) {
        if (!order || typeof order.id !== 'string' || !order.id || !['cod','wompi'].includes(order.source)) continue;
        const key = await notificationDedupeId(order.id);
        current.add(key);
        if (baselineInitialized && !lastSeen.has(key)) {
          const summary = safeOrderSummary(order);
          showAdminLocalNotification({ id: key, title: summary.title, body: summary.body });
        }
      }
      lastSeen = new Set([...lastSeen, ...current]);
      writeAdminNotificationDedupe(lastSeen);
      baselineInitialized = true;
      status('Avisos activos · pedidos nuevos consultados cada minuto. El resumen no incluye datos del cliente.', 'ok');
      return true;
    } catch (_) {
      status('No se pudieron consultar pedidos para los avisos. No se asumió que hubiera cero pedidos.', 'err');
      return false;
    } finally { inFlight = false; }
  }
  function start() {
    if (stopped === false || !authorized() || typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
    stopped = false;
    baselineInitialized = false;
    void poll();
    timer = setInterval(() => { void poll(); }, Math.max(30_000, Number(pollMs) || SIREVYA_ADMIN_NOTIFICATION_POLL_MS));
    return true;
  }
  async function enableFromUserGesture() {
    if (!authorized()) return { ok: false, reason: 'unauthorized' };
    const permission = await requestAdminNotificationPermission();
    if (!permission.ok) return permission;
    setAdminNotificationEnabled(true);
    start();
    return { ok: true };
  }
  function resumePriorOptIn() {
    if (!authorized() || !isAdminNotificationEnabled() || typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
    return start();
  }
  return { start, stop, poll, enableFromUserGesture, resumePriorOptIn, isEnabled: isAdminNotificationEnabled };
}

if (typeof window !== 'undefined') {
  window.requestAdminNotificationPermission = requestAdminNotificationPermission;
  window.showAdminLocalNotification = showAdminLocalNotification;
  window.createAdminNotificationController = createAdminNotificationController;
  window.isAdminNotificationEnabled = isAdminNotificationEnabled;
}
