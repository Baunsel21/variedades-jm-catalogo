const LOCAL_ORIGINS = Object.freeze([
  'http://localhost:4180',
  'http://127.0.0.1:4180'
]);

const PROJECT_REF = 'xfrxvpzmderenmudegqt';

function replaceExactlyOnce(source, pattern, replacement, label) {
  const globalPattern = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
  const matches = [...source.matchAll(globalPattern)];
  if (matches.length !== 1) {
    throw new Error('No se pudo aplicar ' + label + ': se esperaba una coincidencia exacta y se encontraron ' + matches.length + '.');
  }
  return source.replace(pattern, replacement);
}

function replaceLiteralExactlyOnce(source, before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) {
    throw new Error('No se pudo aplicar ' + label + ': se esperaba una coincidencia exacta y se encontraron ' + count + '.');
  }
  return source.replace(before, after);
}

export function validatePrivateSandboxPreviewOrigin(value) {
  const raw = String(value ?? '').trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('SIREVYA_PRIVATE_ADMIN_ORIGIN debe ser el origen HTTPS exacto del preview privado de Manus.');
  }

  const validHost = /^\d+-[a-z0-9-]+\.us5\.manus\.computer$/i.test(url.hostname);
  if (
    url.protocol !== 'https:' ||
    !validHost ||
    url.port ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    url.username ||
    url.password ||
    raw !== url.origin
  ) {
    throw new Error('Origen rechazado: se permite únicamente https://<puerto>-<preview>.us5.manus.computer, sin puerto explícito, ruta, credenciales, query, fragmento ni wildcard.');
  }
  return url.origin;
}

export function patchPrivateSandboxIntegrationForPreview(source, originValue) {
  const origin = validatePrivateSandboxPreviewOrigin(originValue);
  let output = String(source);

  output = replaceExactlyOnce(
    output,
    /^  const ALLOWED_ORIGINS = new Set\(\[\s*'http:\/\/localhost:4180',\s*'http:\/\/127\.0\.0\.1:4180'\s*\]\);$/gm,
    "  const LOCAL_ORIGINS = Object.freeze(['http://localhost:4180', 'http://127.0.0.1:4180']);\n"
      + "  const ALLOWED_ORIGINS = new Set([...LOCAL_ORIGINS, " + JSON.stringify(origin) + "]);",
    'la allowlist exacta del administrador privado'
  );

  output = replaceExactlyOnce(
    output,
    /^  function isPrivateSandboxOrigin\(value = global\.location\?\.origin \|\| ''\) \{$/m,
    "  function isLocalPrivateSandboxOrigin(value = global.location?.origin || '') {\n"
      + "    return LOCAL_ORIGINS.includes(String(value));\n"
      + "  }\n\n"
      + "  function isPrivateSandboxOrigin(value = global.location?.origin || '') {",
    'el guard local exclusivo para Recovery Wompi'
  );

  output = replaceLiteralExactlyOnce(
    output,
    'if (!document || !currentAuthorizedContext()) return removeRecoveryNavigation();',
    'if (!document || !currentAuthorizedContext() || !isLocalPrivateSandboxOrigin()) return removeRecoveryNavigation();',
    'la exclusión de Recovery Wompi en preview web'
  );

  output = replaceLiteralExactlyOnce(
    output,
    'Panel bloqueado: abre únicamente http://localhost:4180 o http://127.0.0.1:4180 con el proyecto Supabase Sandbox autorizado.',
    'Panel bloqueado: abre el origen privado autorizado de Sandbox e inicia sesión con una cuenta administrativa válida.',
    'el mensaje de origen bloqueado'
  );

  if (!output.includes('global.isPrivateSandboxOrigin = isPrivateSandboxOrigin;')) {
    throw new Error('La integración privada no publica el guard de origen que consume el administrador.');
  }
  if (!output.includes("const PROJECT_REF = 'xfrxvpzmderenmudegqt';")) {
    throw new Error('La integración no conserva el identificador exacto del proyecto Sandbox.');
  }
  if (!output.includes('if (!document || !currentAuthorizedContext() || !isLocalPrivateSandboxOrigin())')) {
    throw new Error('Recovery Wompi no quedó limitado a los dos orígenes locales.');
  }
  return output;
}

export function patchPrivateSandboxAdminHtmlForPreview(source, originValue) {
  const origin = validatePrivateSandboxPreviewOrigin(originValue);
  let output = String(source);
  const originalBanner = 'Entorno privado de prueba · Supabase Sandbox · sólo http://localhost:4180 o http://127.0.0.1:4180';
  const updatedBanner = 'Preview privado de Sandbox · origen autorizado: ' + origin + ' · requiere inicio de sesión administrativo.';
  output = replaceLiteralExactlyOnce(output, originalBanner, updatedBanner, 'el aviso visible del entorno privado');

  if (!output.includes('<meta name="sirevya-environment" content="sandbox">')) {
    throw new Error('El HTML no identifica el entorno Sandbox.');
  }
  if (!output.includes('<meta name="robots" content="noindex,nofollow">')) {
    throw new Error('El administrador privado debe conservar noindex,nofollow.');
  }
  if (!output.includes(PROJECT_REF) || /hnlbbtnfmbnbkcgegufa|sirevya\.com\.co|pub_prod_[a-z0-9_-]+|sb_secret_[a-z0-9_-]+|sk_live_[a-z0-9_-]+|whsec_[a-z0-9_-]+/i.test(output)) {
    throw new Error('El HTML no pasó las verificaciones de aislamiento Sandbox.');
  }
  return output;
}

export function privateSandboxLocalOrigins() {
  return [...LOCAL_ORIGINS];
}
