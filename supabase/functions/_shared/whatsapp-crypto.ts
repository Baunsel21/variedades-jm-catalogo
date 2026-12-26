const encoder = new TextEncoder();
const decoder = new TextDecoder();
function toArrayBuffer(value: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy.buffer;
}

function decodeBase64(value: string): Uint8Array {
  const normalized = value.trim().replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}
function encodeBase64(value: Uint8Array): string {
  let binary = '';
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function hex(value: Uint8Array): string {
  return [...value].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index++) difference |= a[index] ^ b[index];
  return difference === 0;
}
async function getAesKey(base64Key: string): Promise<CryptoKey> {
  const raw = decodeBase64(base64Key);
  if (raw.length !== 32) throw new Error('WHATSAPP_DATA_ENCRYPTION_KEY must decode to 32 bytes.');
  return crypto.subtle.importKey('raw', toArrayBuffer(raw), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
export async function encryptWhatsappValue(value: unknown, base64Key: string): Promise<{ iv: string; ciphertext: string }> {
  const key = await getAesKey(base64Key);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = encoder.encode(JSON.stringify(value ?? null));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext));
  return { iv: encodeBase64(iv), ciphertext: encodeBase64(encrypted) };
}
export async function decryptWhatsappValue<T = unknown>(payload: { iv?: string; ciphertext?: string } | null | undefined, base64Key: string): Promise<T> {
  if (!payload?.iv || !payload?.ciphertext) throw new Error('Encrypted WhatsApp payload is missing.');
  const key = await getAesKey(base64Key);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: toArrayBuffer(decodeBase64(payload.iv)) }, key, toArrayBuffer(decodeBase64(payload.ciphertext)));
  return JSON.parse(decoder.decode(plaintext)) as T;
}
export async function hmacSha256Hex(value: string, base64Key: string): Promise<string> {
  const raw = decodeBase64(base64Key);
  if (raw.length < 32) throw new Error('WHATSAPP_PSEUDONYM_KEY must decode to at least 32 bytes.');
  const key = await crypto.subtle.importKey('raw', toArrayBuffer(raw), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value))));
}
export async function sha256Hex(value: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}
