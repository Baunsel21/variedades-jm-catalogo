// Lógica pura del Embedded Signup de WhatsApp Business Coexistence.
// Sin red, sin Deno y sin secretos: se prueba con node tests.
export const EMBEDDED_SIGNUP_FEATURE = 'whatsapp_business_app_onboarding';
export const EMBEDDED_SIGNUP_EVENTS = Object.freeze({
  FINISH: 'FINISH',
  FINISH_ONLY_WABA: 'FINISH_ONLY_WABA',
  FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
  ERROR: 'ERROR',
  CANCEL: 'CANCEL',
});
const DIGITS = /^\d{6,25}$/;
const VERSION = /^v\d{1,2}\.\d{1,2}$/;
const CODE = /^[A-Za-z0-9_-]{8,2048}$/;

export function isValidGraphVersion(value) {
  return typeof value === 'string' && VERSION.test(value);
}
export function isValidMetaId(value) {
  return typeof value === 'string' && DIGITS.test(value);
}

/**
 * Lee el mensaje postMessage `WA_EMBEDDED_SIGNUP` que envía el popup de Meta.
 * Devuelve null si el mensaje no es del Embedded Signup.
 */
export function parseEmbeddedSignupMessage(raw) {
  let parsed = raw;
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw); } catch { return null; }
  }
  if (!parsed || typeof parsed !== 'object' || parsed.type !== 'WA_EMBEDDED_SIGNUP') return null;
  const event = String(parsed.event || '').slice(0, 64);
  const data = parsed.data && typeof parsed.data === 'object' ? parsed.data : {};
  const pick = key => (typeof data[key] === 'string' && isValidMetaId(data[key].slice(0, 25)) ? data[key].slice(0, 25) : '');
  const result = {
    event,
    wabaId: pick('waba_id'),
    phoneNumberId: pick('phone_number_id'),
    businessId: pick('business_id'),
    errorMessage: typeof data.error_message === 'string' ? data.error_message.slice(0, 300) : '',
    errorCode: Number.isSafeInteger(Number(data.error_reason)) ? Number(data.error_reason) : null,
  };
  return Object.values(EMBEDDED_SIGNUP_EVENTS).includes(event) ? result : null;
}

/** Cuerpo aceptado por `whatsapp-ai-onboard`. */
export function validateOnboardInput(body) {
  const value = body && typeof body === 'object' ? body : {};
  const code = typeof value.code === 'string' ? value.code.trim() : '';
  const wabaId = String(value.waba_id || '').trim();
  const phoneNumberId = String(value.phone_number_id || '').trim();
  const appId = String(value.app_id || '').trim();
  const configId = String(value.config_id || '').trim();
  const graphVersion = String(value.graph_api_version || '').trim();
  const event = String(value.event || '').trim();
  if (!isValidMetaId(appId)) return { ok: false, error: 'invalid_app_id' };
  if (configId && !isValidMetaId(configId)) return { ok: false, error: 'invalid_config_id' };
  if (!isValidGraphVersion(graphVersion)) return { ok: false, error: 'invalid_graph_api_version' };
  if (!Object.values(EMBEDDED_SIGNUP_EVENTS).includes(event) || event === 'ERROR' || event === 'CANCEL') return { ok: false, error: 'invalid_event' };
  if (!isValidMetaId(wabaId)) return { ok: false, error: 'invalid_waba_id' };
  // Coexistence devuelve el número ya registrado. Si el evento solo trae la
  // WABA (FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING), el servidor lo resuelve.
  if (phoneNumberId && !isValidMetaId(phoneNumberId)) return { ok: false, error: 'invalid_phone_number_id' };
  if (!CODE.test(code)) return { ok: false, error: 'invalid_code' };
  return { ok: true, value: { code, wabaId, phoneNumberId, appId, configId, graphVersion, event } };
}

export function tokenExchangeUrl(graphVersion) {
  return `https://graph.facebook.com/${graphVersion}/oauth/access_token`;
}
export function subscribedAppsUrl(graphVersion, wabaId) {
  return `https://graph.facebook.com/${graphVersion}/${wabaId}/subscribed_apps`;
}
export function phoneNumberUrl(graphVersion, phoneNumberId) {
  return `https://graph.facebook.com/${graphVersion}/${phoneNumberId}?fields=display_phone_number,verified_name,is_on_biz_app,platform_type,quality_rating`;
}
export function wabaPhoneNumbersUrl(graphVersion, wabaId) {
  return `https://graph.facebook.com/${graphVersion}/${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name,is_on_biz_app,platform_type`;
}
/** Elige el número de la WABA (existe uno solo para Sirevya). */
export function pickWabaPhoneNumber(json) {
  const list = Array.isArray(json?.data) ? json.data : [];
  const valid = list.filter(item => isValidMetaId(String(item?.id || '')));
  if (valid.length !== 1) return null;
  return String(valid[0].id);
}
export function smbAppDataUrl(graphVersion, phoneNumberId) {
  return `https://graph.facebook.com/${graphVersion}/${phoneNumberId}/smb_app_data`;
}

/**
 * Quita de cualquier texto que vaya a registrarse o devolverse tokens de Meta
 * (EAA...) u otros pares clave=valor sensibles.
 */
export function redactMetaSecrets(text) {
  return String(text || '')
    .replace(/\bEAA[A-Za-z0-9_-]{20,}\b/g, 'EAA***')
    .replace(/\b(client_secret|access_token|code|appsecret_proof|secret)=[^&\s"']+/gi, '$1=***')
    .slice(0, 400);
}

/**
 * Resultado normalizado del onboarding con el número de coexistencia.
 * `registered` no se ejecuta: el número ya está registrado en WhatsApp Business app.
 */
export function summarizePhoneNumber(json) {
  const data = json && typeof json === 'object' ? json : {};
  return {
    displayPhoneNumber: typeof data.display_phone_number === 'string' ? data.display_phone_number.slice(0, 40) : '',
    verifiedName: typeof data.verified_name === 'string' ? data.verified_name.slice(0, 120) : '',
    isOnBizApp: data.is_on_biz_app === true,
    platformType: typeof data.platform_type === 'string' ? data.platform_type.slice(0, 32) : '',
  };
}

/** Pasos HTTP del onboarding, en orden; `whatsapp-ai-onboard` los ejecuta. */
export function onboardPlan({ graphVersion, wabaId, phoneNumberId, syncContacts = true, syncHistory = true }) {
  const steps = [
    { id: 'subscribe_app', method: 'POST', url: subscribedAppsUrl(graphVersion, wabaId), body: null },
    { id: 'phone_number', method: 'GET', url: phoneNumberUrl(graphVersion, phoneNumberId), body: null },
  ];
  if (syncContacts) steps.push({ id: 'sync_contacts', method: 'POST', url: smbAppDataUrl(graphVersion, phoneNumberId), body: { messaging_product: 'whatsapp', sync_type: 'smb_app_state_sync' } });
  if (syncHistory) steps.push({ id: 'sync_history', method: 'POST', url: smbAppDataUrl(graphVersion, phoneNumberId), body: { messaging_product: 'whatsapp', sync_type: 'history' } });
  return steps;
}
