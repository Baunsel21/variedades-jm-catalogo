// Secretos de integración con Meta que leen las Edge Functions de WhatsApp.
// El valor de Edge (Deno.env) siempre tiene prioridad; si falta, se consulta
// Supabase Vault mediante la RPC `whatsapp_ai_meta_secret` (solo service_role).
// WHATSAPP_SENDER_ENABLED NO forma parte de esta lista: el interruptor de envío
// solo se lee de Edge y nunca desde Vault.
export const WHATSAPP_META_SECRET_NAMES = Object.freeze([
  'WHATSAPP_VERIFY_TOKEN',
  'WHATSAPP_APP_SECRET',
  'WHATSAPP_ACCESS_TOKEN',
  'WHATSAPP_PHONE_NUMBER_ID',
  'WHATSAPP_GRAPH_API_VERSION',
  'WHATSAPP_PSEUDONYM_KEY',
]);

export function isMetaSecretName(name) {
  return WHATSAPP_META_SECRET_NAMES.includes(String(name || ''));
}

/**
 * Devuelve { ...nombres: valor }. Nunca lanza: un fallo de Vault deja el
 * secreto vacío y el llamador decide (403/401/503/dispatcher deshabilitado).
 */
export async function resolveMetaSecrets({ names = WHATSAPP_META_SECRET_NAMES, getEnv, fetchSecret } = {}) {
  const resolved = {};
  const missing = [];
  for (const name of names) {
    if (!isMetaSecretName(name)) continue;
    const value = typeof getEnv === 'function' ? String(getEnv(name) || '') : '';
    if (value) resolved[name] = value;
    else missing.push(name);
  }
  if (missing.length && typeof fetchSecret === 'function') {
    for (const name of missing) {
      try {
        const value = await fetchSecret(name);
        if (typeof value === 'string' && value) resolved[name] = value;
      } catch (_) { /* secreto ausente o Vault no disponible */ }
    }
  }
  return resolved;
}

// Cliente ligero de la RPC de Vault para las Edge Functions.
export function vaultSecretFetcher(supabase) {
  return async name => {
    if (!supabase || !isMetaSecretName(name)) return '';
    const { data, error } = await supabase.rpc('whatsapp_ai_meta_secret', { p_name: name });
    if (error || typeof data !== 'string') return '';
    return data;
  };
}
