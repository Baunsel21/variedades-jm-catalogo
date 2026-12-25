export function constantTimeEqual(a, b) {
  const left = a instanceof Uint8Array ? a : new Uint8Array(a || []);
  const right = b instanceof Uint8Array ? b : new Uint8Array(b || []);
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) difference |= left[index] ^ right[index];
  return difference === 0;
}

function textFromMessage(message) {
  const type = String(message?.type || 'unknown').slice(0,32);
  const text = typeof message?.text?.body === 'string' ? message.text.body
    : typeof message?.interactive?.button_reply?.title === 'string' ? message.interactive.button_reply.title
    : typeof message?.interactive?.list_reply?.title === 'string' ? message.interactive.list_reply.title
    : '';
  const buttonId = message?.interactive?.button_reply?.id;
  const listId = message?.interactive?.list_reply?.id;
  const selectedId = typeof buttonId === 'string' ? buttonId : typeof listId === 'string' ? listId : '';
  return { type, text: String(text).slice(0,4000), selectedId: selectedId.slice(0,160) };
}

export function extractWhatsAppMessages(payload) {
  const results = [];
  const seen = new Set();
  for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const value = change?.value;
      for (const message of Array.isArray(value?.messages) ? value.messages : []) {
        const id = String(message?.id || '').trim();
        const sender = String(message?.from || '').trim();
        if (!id || !sender || seen.has(id)) continue;
        seen.add(id);
        results.push({
          providerEventId: id.slice(0,256),
          sender,
          timestamp: String(message?.timestamp || '').slice(0,32),
          ...textFromMessage(message),
        });
      }
    }
  }
  return results.slice(0,100);
}

export function parseMetaSignature(header) {
  if (typeof header !== 'string' || !/^sha256=[a-f0-9]{64}$/i.test(header)) return null;
  const value = header.slice(7);
  return Uint8Array.from(value.match(/.{2}/g), part => Number.parseInt(part,16));
}
