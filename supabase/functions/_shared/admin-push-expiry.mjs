export function normalizeAdminPushExpiration(value, now = Date.now()) {
  if (value === null || value === undefined) return { ok: true, expiresAt: null };
  if (typeof value !== "number" || !Number.isSafeInteger(value) || !Number.isFinite(now) || value <= now) {
    return { ok: false, expiresAt: null };
  }

  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return { ok: false, expiresAt: null };
  return { ok: true, expiresAt: date.toISOString() };
}
