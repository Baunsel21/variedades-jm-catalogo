const MEDIA_LABELS = new Map([
  ['image', 'una imagen'],
  ['video', 'un video'],
  ['audio', 'un audio'],
  ['document', 'un documento'],
  ['sticker', 'un sticker'],
  ['location', 'una ubicación'],
  ['contacts', 'un contacto'],
  ['reaction', 'una reacción'],
]);

const TEXT_TYPES = new Set(['text', 'interactive']);

/**
 * Construye una salida segura para eventos cuyo contenido no puede leer el bot.
 * No conserva ni refleja IDs, URLs, captions, metadatos ni el valor de type.
 */
export function buildUnsupportedMediaHandoff(messageType, readableText = '') {
  const type = String(messageType ?? '').trim().toLowerCase().slice(0, 32);
  const text = String(readableText ?? '').trim();
  if (TEXT_TYPES.has(type)) return null;
  if (type === 'unknown' && text) return null;

  const label = MEDIA_LABELS.get(type) || (!text ? 'un contenido que no puedo leer' : null);
  if (!label) return null;

  return {
    reason: 'unsupported_media',
    safeText: 'contenido no textual pendiente de atención humana',
    queueMessage: `El cliente envió ${label}. No se descargó ni almacenó el archivo, URL ni ID del medio.`,
    reply: `Recibí ${label}, pero no puedo abrirlo ni analizarlo en este momento. Dejé tu consulta en la cola de atención humana. Si quieres, describe el producto por texto. No compartas contraseñas ni datos financieros sensibles.`,
  };
}
