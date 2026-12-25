const encoder = new TextEncoder();
const decoder = new TextDecoder();
function toArrayBuffer(value: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy.buffer;
}
function decodeBase64(value: string): Uint8Array {
  const normalized = value.trim().replace(/-/g,'+').replace(/_/g,'/');
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length/4)*4,'='));
  return Uint8Array.from(binary, character=>character.charCodeAt(0));
}
function encodeBase64(value: Uint8Array): string {
  let binary=''; for(const byte of value) binary+=String.fromCharCode(byte); return btoa(binary);
}
async function getKey(base64Key: string): Promise<CryptoKey> {
  const raw=decodeBase64(base64Key);
  if(raw.length!==32)throw new Error('ADMIN_PUSH_DATA_ENCRYPTION_KEY must decode to 32 bytes.');
  return crypto.subtle.importKey('raw',toArrayBuffer(raw),{name:'AES-GCM'},false,['encrypt','decrypt']);
}
export async function encryptAdminPushValue(value: unknown, base64Key: string): Promise<{iv:string;ciphertext:string}> {
  const key=await getKey(base64Key),iv=crypto.getRandomValues(new Uint8Array(12));
  const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,encoder.encode(JSON.stringify(value??null))));
  return {iv:encodeBase64(iv),ciphertext:encodeBase64(ciphertext)};
}
export async function decryptAdminPushValue<T=unknown>(payload:{iv?:string;ciphertext?:string}|null|undefined,base64Key:string):Promise<T>{
  if(!payload?.iv||!payload?.ciphertext)throw new Error('Encrypted Push subscription is missing.');
  const plaintext=await crypto.subtle.decrypt({name:'AES-GCM',iv:toArrayBuffer(decodeBase64(payload.iv))},await getKey(base64Key),toArrayBuffer(decodeBase64(payload.ciphertext)));
  return JSON.parse(decoder.decode(plaintext)) as T;
}
