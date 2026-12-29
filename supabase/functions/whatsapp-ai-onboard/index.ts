import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { vaultSecretFetcher, resolveMetaSecrets } from "../whatsapp-ai/meta-secrets.mjs";
import {
  onboardPlan,
  pickWabaPhoneNumber,
  redactMetaSecrets,
  summarizePhoneNumber,
  tokenExchangeUrl,
  validateOnboardInput,
  wabaPhoneNumbersUrl,
} from "../whatsapp-ai/onboard-core.mjs";

// Onboarding de WhatsApp Business Coexistence (Embedded Signup
// FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING). Solo administradores (is_store_admin).
// Intercambia el código por un business token, suscribe la app a la Messaging
// account, pide la sincronización de contactos e historial y guarda las
// credenciales en Vault. NUNCA devuelve ni registra tokens y NO activa envíos.
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

function adminClient() {
  const url = Deno.env.get('SUPABASE_URL') || '';
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const anon = Deno.env.get('SUPABASE_ANON_KEY') || '';
  if (!url || !key || !anon) return null;
  return {
    url,
    service: createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }),
    anon,
  };
}

Deno.serve(async request => {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const clients = adminClient();
  if (!clients) return json({ error: 'temporarily_unavailable' }, 503);

  const authHeader = request.headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401);
  const userClient = createClient(clients.url, clients.anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser(authHeader.slice(7));
  if (userError || !userData?.user?.id) return json({ error: 'unauthorized' }, 401);
  const { data: isAdmin, error: adminError } = await userClient.rpc('is_store_admin');
  if (adminError || isAdmin !== true) return json({ error: 'forbidden' }, 403);

  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > 12_000) return json({ error: 'payload_too_large' }, 413);
    body = JSON.parse(raw || '{}');
  } catch { return json({ error: 'invalid_json' }, 400); }
  const validated = validateOnboardInput(body);
  if (!validated.ok) return json({ error: validated.error }, 400);
  const { code, wabaId, appId, configId, graphVersion, event } = validated.value;
  let phoneNumberId: string = validated.value.phoneNumberId;

  const metaSecrets = await resolveMetaSecrets({
    names: ['WHATSAPP_APP_SECRET'],
    getEnv: name => Deno.env.get(name) || '',
    fetchSecret: vaultSecretFetcher(clients.service),
  });
  const appSecret = metaSecrets.WHATSAPP_APP_SECRET || '';
  if (!appSecret) return json({ error: 'app_secret_missing' }, 409);

  const storeSecret = async (name: string, value: string) => {
    const { data, error } = await clients.service.rpc('whatsapp_ai_store_meta_secret', { p_name: name, p_value: value });
    return !error && data === true;
  };

  let accessToken = '';
  try {
    const exchange = await fetch(tokenExchangeUrl(graphVersion), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: appId, client_secret: appSecret, code }),
    });
    const exchangeBody = await exchange.json().catch(() => ({}));
    if (!exchange.ok || typeof exchangeBody?.access_token !== 'string' || !exchangeBody.access_token) {
      return json({ error: 'code_exchange_failed', status: exchange.status,
        detail: redactMetaSecrets(exchangeBody?.error?.message || '') }, 502);
    }
    accessToken = exchangeBody.access_token;
  } catch (_) { return json({ error: 'meta_unreachable' }, 502); }

  const authHeaders = { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' };
  if (!phoneNumberId) {
    try {
      const list = await fetch(wabaPhoneNumbersUrl(graphVersion, wabaId), { headers: authHeaders });
      const resolved = pickWabaPhoneNumber(await list.json().catch(() => ({})));
      if (resolved) phoneNumberId = resolved;
    } catch (_) { /* se informa abajo como phone_number_unresolved */ }
  }
  if (!phoneNumberId) {
    const storedOnlyToken = await storeSecret('WHATSAPP_ACCESS_TOKEN', accessToken);
    accessToken = '';
    return json({ error: 'phone_number_unresolved', subscribed: false, access_token_stored: storedOnlyToken }, 409);
  }
  const result: Record<string, unknown> = { subscribed: false, phone: null, contacts_sync: false, history_sync: false };
  for (const step of onboardPlan({ graphVersion, wabaId, phoneNumberId })) {
    try {
      const response = await fetch(step.url, {
        method: step.method,
        headers: authHeaders,
        body: step.body ? JSON.stringify(step.body) : undefined,
      });
      const payload = await response.json().catch(() => ({}));
      const ok = response.ok && payload?.error == null;
      if (step.id === 'subscribe_app') result.subscribed = ok;
      if (step.id === 'phone_number') result.phone = ok ? summarizePhoneNumber(payload) : null;
      if (step.id === 'sync_contacts') result.contacts_sync = ok;
      if (step.id === 'sync_history') result.history_sync = ok;
      if (!ok && step.id !== 'sync_contacts' && step.id !== 'sync_history') {
        result.failed_step = step.id;
        result.detail = redactMetaSecrets(payload?.error?.message || '');
      }
    } catch (_) {
      result.failed_step = step.id;
      result.detail = 'meta_unreachable';
    }
  }

  const tokenStored = await storeSecret('WHATSAPP_ACCESS_TOKEN', accessToken);
  const phoneStored = await storeSecret('WHATSAPP_PHONE_NUMBER_ID', phoneNumberId);
  const versionStored = await storeSecret('WHATSAPP_GRAPH_API_VERSION', graphVersion);
  accessToken = '';

  const { data: recorded, error: recordError } = await clients.service.rpc('whatsapp_ai_record_meta_connection', {
    p_data: {
      app_id: appId,
      config_id: configId || null,
      waba_id: wabaId,
      phone_number_id: phoneNumberId,
      display_phone_number: (result.phone as any)?.displayPhoneNumber || null,
      verified_name: (result.phone as any)?.verifiedName || null,
      is_on_biz_app: (result.phone as any)?.isOnBizApp ?? null,
      platform_type: (result.phone as any)?.platformType || null,
      graph_api_version: graphVersion,
      onboarding_event: event,
      access_token_stored: tokenStored && phoneStored && versionStored,
      contacts_sync_requested: result.contacts_sync === true,
      history_sync_requested: result.history_sync === true,
      onboarded_by: userData.user.id,
    },
  });

  return json({
    ok: result.subscribed === true && result.phone != null && tokenStored,
    subscribed: result.subscribed,
    phone: result.phone,
    contacts_sync: result.contacts_sync,
    history_sync: result.history_sync,
    failed_step: result.failed_step ?? null,
    detail: result.detail ?? null,
    credentials_stored: { access_token: tokenStored, phone_number_id: phoneStored, graph_api_version: versionStored },
    connection: recordError ? null : recorded,
    sending: 'disabled_until_WHATSAPP_SENDER_ENABLED',
  });
});
