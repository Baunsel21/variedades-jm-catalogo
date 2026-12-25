'use strict';

/**
 * Sirevya admin-only local notifications.
 * Intentionally not imported by the storefront and not enabled automatically.
 * Call requestAdminNotificationPermission() only from an explicit admin click.
 */
const SIREVYA_ADMIN_NOTIFICATION_DEDUPE = 'sirevya-admin-notification-dedupe-v1';

function readAdminNotificationDedupe() {
  try {
    const raw = localStorage.getItem(SIREVYA_ADMIN_NOTIFICATION_DEDUPE);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter(value => typeof value === 'string') : []);
  } catch (_) {
    return new Set();
  }
}

function writeAdminNotificationDedupe(values) {
  try {
    localStorage.setItem(SIREVYA_ADMIN_NOTIFICATION_DEDUPE, JSON.stringify([...values].slice(-100)));
  } catch (_) {
    // Local notification support is best-effort and must never affect orders.
  }
}

async function requestAdminNotificationPermission() {
  if (typeof Notification === 'undefined') return { ok: false, reason: 'unsupported' };
  if (Notification.permission === 'denied') return { ok: false, reason: 'denied' };
  const permission = Notification.permission === 'default'
    ? await Notification.requestPermission()
    : Notification.permission;
  return permission === 'granted' ? { ok: true } : { ok: false, reason: permission };
}

function showAdminLocalNotification({ id, title = 'Sirevya', body = 'Hay una actualización en el administrador.' } = {}) {
  if (!id || typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  const seen = readAdminNotificationDedupe();
  if (seen.has(id)) return false;
  seen.add(id);
  writeAdminNotificationDedupe(seen);
  try {
    new Notification(title, { body, tag: `sirevya-admin-${id}`, renotify: false });
    return true;
  } catch (_) {
    return false;
  }
}

if (typeof window !== 'undefined') {
  window.requestAdminNotificationPermission = requestAdminNotificationPermission;
  window.showAdminLocalNotification = showAdminLocalNotification;
}
