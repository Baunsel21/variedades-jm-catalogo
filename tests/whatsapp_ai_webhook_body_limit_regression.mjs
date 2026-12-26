import assert from 'node:assert/strict';
import { readWhatsAppRequestBodyLimited, WHATSAPP_WEBHOOK_MAX_BYTES } from '../supabase/functions/whatsapp-ai/webhook-core.mjs';

function streamingRequest(chunks, headers = {}) {
  let index = 0;
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) {
      if (index < chunks.length) controller.enqueue(chunks[index++]);
      else controller.close();
    },
    cancel() { cancelled = true; },
  });
  return { request: { headers: new Headers(headers), body }, wasCancelled: () => cancelled };
}

assert.equal(WHATSAPP_WEBHOOK_MAX_BYTES, 1_000_000, 'el contrato fija explícitamente el máximo en 1 MB decimal');

const exact = streamingRequest([new Uint8Array(WHATSAPP_WEBHOOK_MAX_BYTES).fill(0x61)]);
const exactResult = await readWhatsAppRequestBodyLimited(exact.request);
assert.equal(exactResult.ok, true, 'se acepta un body que ocupa exactamente el límite');
assert.equal(exactResult.byteLength, WHATSAPP_WEBHOOK_MAX_BYTES);
assert.equal(exactResult.text.length, WHATSAPP_WEBHOOK_MAX_BYTES);

const oversized = streamingRequest([
  new Uint8Array(WHATSAPP_WEBHOOK_MAX_BYTES).fill(0x61),
  new Uint8Array([0x62]),
]);
const oversizedResult = await readWhatsAppRequestBodyLimited(oversized.request);
assert.deepEqual(oversizedResult, { ok: false, code: 'too_large', byteLength: WHATSAPP_WEBHOOK_MAX_BYTES },
  'rechaza al detectar el byte excedente y conserva el acumulado en el límite exacto');
assert.equal(oversized.wasCancelled(), true, 'el lector cancela el stream tan pronto detecta el exceso');

let readerRequested = false;
let bodyCancelled = false;
const headerOnlyOversize = {
  headers: new Headers({ 'content-length': String(WHATSAPP_WEBHOOK_MAX_BYTES + 1) }),
  body: {
    getReader() { readerRequested = true; throw new Error('no debe abrirse el stream'); },
    async cancel() { bodyCancelled = true; },
  },
};
const headerResult = await readWhatsAppRequestBodyLimited(headerOnlyOversize);
assert.equal(headerResult.code, 'too_large');
assert.equal(readerRequested, false, 'content-length excedido se rechaza antes de iniciar la lectura');
assert.equal(bodyCancelled, true);

console.log('PASS whatsapp_ai_webhook_body_limit_regression: límite exacto, byte excedente y rechazo temprano por Content-Length.');
