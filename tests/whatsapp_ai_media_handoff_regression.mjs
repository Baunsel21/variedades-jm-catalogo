import assert from 'node:assert/strict';
import fs from 'node:fs';
import { extractWhatsAppMessages } from '../supabase/functions/whatsapp-ai/webhook-core.mjs';
import { buildUnsupportedMediaHandoff } from '../supabase/functions/whatsapp-ai/media-core.mjs';

const mediaPayload = {
  entry: [{ changes: [{ value: { messages: [{
    id: 'wamid.media-event-1',
    from: '573001234567',
    timestamp: '1798221600',
    type: 'image',
    image: {
      id: 'MEDIA-ID-SECRET',
      mime_type: 'image/jpeg',
      sha256: 'PRIVATE-HASH',
      url: 'https://media.example/private?token=PRIVATE-TOKEN',
      caption: 'Mi dirección es Calle Privada 123',
    },
  }] } }] }],
};
const [extracted] = extractWhatsAppMessages(mediaPayload);
assert.equal(extracted.type, 'image');
assert.equal(extracted.text, '', 'no extrae ni almacena el caption de la imagen');
const safeExtractedJson = JSON.stringify(extracted);
for (const privateValue of ['MEDIA-ID-SECRET', 'PRIVATE-HASH', 'media.example', 'PRIVATE-TOKEN', 'Calle Privada']) {
  assert.equal(safeExtractedJson.includes(privateValue), false, `el parser no conserva ${privateValue}`);
}

for (const [type, expectedLabel] of [
  ['image', 'una imagen'],
  ['video', 'un video'],
  ['audio', 'un audio'],
  ['document', 'un documento'],
  ['sticker', 'un sticker'],
  ['location', 'una ubicación'],
  ['contacts', 'un contacto'],
  ['reaction', 'una reacción'],
]) {
  const handoff = buildUnsupportedMediaHandoff(type, 'caption privado que debe omitirse');
  assert.ok(handoff, `${type} genera handoff`);
  assert.equal(handoff.reason, 'unsupported_media');
  assert.match(handoff.queueMessage, new RegExp(expectedLabel));
  assert.match(handoff.reply, /no puedo abrirlo ni analizarlo/);
  assert.match(handoff.reply, /cola de atención humana/);
  assert.doesNotMatch(JSON.stringify(handoff), /caption privado|MEDIA-ID|PRIVATE-TOKEN/);
}

const unknownMedia = buildUnsupportedMediaHandoff('unknown');
assert.equal(unknownMedia.reason, 'unsupported_media');
assert.match(unknownMedia.queueMessage, /contenido que no puedo leer/);
assert.equal(buildUnsupportedMediaHandoff('text', ''), null, 'no cambia el tratamiento normal de texto');
assert.equal(buildUnsupportedMediaHandoff('interactive', 'Talla M'), null, 'no desvía respuestas interactivas con texto legible');
assert.equal(buildUnsupportedMediaHandoff('unknown', '¿Tienen talla M?'), null, 'no desvía texto legible sin tipo reconocido');

const worker = fs.readFileSync(new URL('../supabase/functions/whatsapp-ai-worker/index.ts', import.meta.url), 'utf8');
assert.match(worker, /buildUnsupportedMediaHandoff/);
assert.match(worker, /const mediaHandoff = buildUnsupportedMediaHandoff\(messageType, text\)/);
assert.match(worker, /mediaHandoff \? 'human' : detectBotIntent\(effectiveText\)/);
assert.match(worker, /handoffReason: mediaHandoff\.reason/);
assert.match(worker, /mediaHandoff\?\.queueMessage \|\| effectiveText/);
assert.doesNotMatch(worker, /media\.facebook\.com|graph\.facebook\.com\/[^\s'"`]*media/i,
  'el worker no descarga ni consulta archivos multimedia');

console.log('PASS whatsapp_ai_media_handoff_regression: medios no descargados, datos de medio excluidos y handoff humano cifrado sin alterar texto/interactivo.');
