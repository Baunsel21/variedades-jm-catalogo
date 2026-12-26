export const WHATSAPP_WEBHOOK_MAX_BYTES = 1_000_000;
export const WHATSAPP_STATUS_RECEIPTS_PER_RPC = 200;

export async function readWhatsAppRequestBodyLimited(request, maxBytes = WHATSAPP_WEBHOOK_MAX_BYTES) {
  const limit = Number.isSafeInteger(maxBytes) && maxBytes >= 0 ? maxBytes : WHATSAPP_WEBHOOK_MAX_BYTES;
  const lengthHeader = request?.headers?.get?.('content-length');
  if (typeof lengthHeader === 'string' && /^\d+$/.test(lengthHeader) && Number(lengthHeader) > limit) {
    try { await request.body?.cancel?.(); } catch (_) { /* best-effort stream cancellation */ }
    return { ok: false, code: 'too_large', byteLength: 0 };
  }

  const reader = request?.body?.getReader?.();
  if (!reader) return { ok: true, code: 'ok', text: '', byteLength: 0 };

  const decoder = new TextDecoder();
  let byteLength = 0;
  let text = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value || []);
      if (byteLength + chunk.byteLength > limit) {
        try { await reader.cancel(); } catch (_) { /* best-effort stream cancellation */ }
        return { ok: false, code: 'too_large', byteLength };
      }
      byteLength += chunk.byteLength;
      text += decoder.decode(chunk, { stream: true });
    }
    text += decoder.decode();
    return { ok: true, code: 'ok', text, byteLength };
  } catch (_) {
    try { await reader.cancel(); } catch (_) { /* best-effort stream cancellation */ }
    return { ok: false, code: 'read_error', byteLength };
  } finally {
    try { reader.releaseLock(); } catch (_) { /* reader may already be released */ }
  }
}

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
  return results;
}

export function isWhatsAppSenderValid(sender) {
  return typeof sender === 'string' && /^\d{7,20}$/.test(sender);
}

export function extractWhatsAppStatuses(payload) {
  const results = [];
  const seen = new Set();
  for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const value = change?.value;
      for (const status of Array.isArray(value?.statuses) ? value.statuses : []) {
        const providerMessageId = String(status?.id || '').trim();
        const recipient = String(status?.recipient_id || '').trim();
        const providerStatus = String(status?.status || '').trim().toLowerCase();
        const timestamp = String(status?.timestamp || '').trim();
        const seconds = Number(timestamp);
        const statusAtMs = seconds * 1000;
        if (!/^wamid[.\w:-]{1,250}$/.test(providerMessageId)
            || !/^\d{7,20}$/.test(recipient)
            || !['sent','delivered','read','failed'].includes(providerStatus)
            || !/^\d{1,12}$/.test(timestamp)
            || !Number.isSafeInteger(seconds) || seconds <= 0
            || !Number.isSafeInteger(statusAtMs) || statusAtMs > Date.now() + 10 * 60_000) continue;
        const key = `${providerMessageId}|${recipient}|${providerStatus}|${timestamp}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const rawErrorCode = status?.errors?.find(error => Number.isSafeInteger(Number(error?.code)))?.code;
        const errorCode = providerStatus === 'failed' && rawErrorCode != null && /^\d{1,10}$/.test(String(rawErrorCode))
          ? `meta_${String(rawErrorCode)}`
          : null;
        results.push({
          providerMessageId: providerMessageId.slice(0,256),
          recipient,
          providerStatus,
          timestamp,
          errorCode,
        });
      }
    }
  }
  return results;
}

export function chunkWhatsAppStatuses(statuses, batchSize = WHATSAPP_STATUS_RECEIPTS_PER_RPC) {
  if (!Array.isArray(statuses)) return [];
  const size = Number.isSafeInteger(batchSize) && batchSize > 0 && batchSize <= WHATSAPP_STATUS_RECEIPTS_PER_RPC
    ? batchSize
    : WHATSAPP_STATUS_RECEIPTS_PER_RPC;
  const batches = [];
  for (let offset = 0; offset < statuses.length; offset += size) {
    batches.push(statuses.slice(offset, offset + size));
  }
  return batches;
}

export function parseMetaSignature(header) {
  if (typeof header !== 'string' || !/^sha256=[a-f0-9]{64}$/i.test(header)) return null;
  const value = header.slice(7);
  return Uint8Array.from(value.match(/.{2}/g), part => Number.parseInt(part,16));
}

export function chunkWhatsAppInboxRecords(records, batchSize = 100) {
  const size = Number.isSafeInteger(batchSize) && batchSize > 0 ? batchSize : 100;
  if (!Array.isArray(records) || records.length === 0) return [];
  const batches = [];
  for (let offset = 0; offset < records.length; offset += size) {
    batches.push(records.slice(offset, offset + size));
  }
  return batches;
}

export async function persistWhatsAppInboxBatches(records, upsertBatch, batchSize = 100) {
  if (typeof upsertBatch !== 'function') throw new TypeError('upsertBatch must be a function');
  const batches = chunkWhatsAppInboxRecords(records, batchSize);
  let completedBatches = 0;
  for (const batch of batches) {
    let result;
    try {
      result = await upsertBatch(batch);
    } catch (_) {
      return { ok: false, completedBatches, failedBatchSize: batch.length };
    }
    if (result?.error) return { ok: false, completedBatches, failedBatchSize: batch.length };
    completedBatches += 1;
  }
  return { ok: true, completedBatches, failedBatchSize: 0 };
}

export async function persistWhatsAppWebhookBatches({ records, statuses, upsertInboxBatch, recordStatusBatch, hashRecipient }) {
  if (!Array.isArray(records) || !Array.isArray(statuses)) throw new TypeError('records and statuses must be arrays');
  if (records.length) {
    const persisted = await persistWhatsAppInboxBatches(records, upsertInboxBatch);
    if (!persisted.ok) return { ok: false, stage: 'inbox', persisted };
  }

  let completedStatusBatches = 0;
  for (const statusBatch of chunkWhatsAppStatuses(statuses)) {
    const receipts = [];
    for (const status of statusBatch) {
      receipts.push({
        provider_message_id: status.providerMessageId,
        provider_status: status.providerStatus,
        provider_status_at: new Date(Number(status.timestamp) * 1000).toISOString(),
        recipient_hash: await hashRecipient(status.recipient),
        error_code: status.errorCode,
      });
    }
    const { data, error } = await recordStatusBatch(receipts);
    if (error || data !== true) return { ok: false, stage: 'statuses', completedStatusBatches };
    completedStatusBatches += 1;
  }
  return { ok: true, completedStatusBatches };
}
