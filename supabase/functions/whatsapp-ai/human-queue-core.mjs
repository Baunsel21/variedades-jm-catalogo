export const WHATSAPP_HUMAN_QUEUE_PAGE_SIZE = 50;

const MAX_CURSOR_LENGTH = 512;
const MAX_POSTGRES_BIGINT = 9223372036854775807n;
const TIMESTAMPTZ_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})$/;

function safeId(value) {
  const id = typeof value === 'string'
    ? value
    : Number.isSafeInteger(value) ? String(value) : '';
  if (!/^[1-9]\d{0,18}$/.test(id)) return '';
  try { return BigInt(id) <= MAX_POSTGRES_BIGINT ? id : ''; } catch { return ''; }
}

/** Returns a lossless decimal string suitable for PostgREST bigint filters. */
export function normalizeHumanQueueId(value) {
  return safeId(value) || null;
}

function safeTimestamp(value) {
  if (typeof value !== 'string' || value.length > 48 || !TIMESTAMPTZ_PATTERN.test(value)) return '';
  return Number.isFinite(Date.parse(value)) ? value : '';
}

/** Encodes only the ordered keyset (timestamp and row ID), never customer data. */
export function encodeHumanQueueCursor(row) {
  const createdAt = safeTimestamp(row?.created_at);
  const id = safeId(row?.id);
  if (!createdAt || !id) return null;
  const bytes = new TextEncoder().encode(JSON.stringify({ createdAt, id }));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/** Rejects malformed, oversized, or operator-bearing cursors before PostgREST use. */
export function decodeHumanQueueCursor(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - base64.length % 4) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    const decoded = JSON.parse(new TextDecoder().decode(bytes));
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return null;
    if (Object.keys(decoded).sort().join(',') !== 'createdAt,id') return null;
    const createdAt = safeTimestamp(decoded.createdAt);
    const id = safeId(decoded.id);
    if (!createdAt || !id) return null;
    return Object.freeze({ createdAt, id });
  } catch { return null; }
}

/** PostgREST equivalent of (created_at, id) > (:createdAt, :id). */
export function humanQueueCursorFilter(cursor) {
  const decoded = cursor && typeof cursor === 'object'
    ? decodeHumanQueueCursor(encodeHumanQueueCursor({ created_at: cursor.createdAt, id: cursor.id }))
    : null;
  if (!decoded) return '';
  return `created_at.gt.${decoded.createdAt},and(created_at.eq.${decoded.createdAt},id.gt.${decoded.id})`;
}

/** Caps rows before decryption/rendering; one extra row only detects another page. */
export function splitHumanQueuePage(rows) {
  const candidates = Array.isArray(rows) ? rows : [];
  return {
    rows: candidates.slice(0, WHATSAPP_HUMAN_QUEUE_PAGE_SIZE),
    hasMore: candidates.length > WHATSAPP_HUMAN_QUEUE_PAGE_SIZE,
  };
}
