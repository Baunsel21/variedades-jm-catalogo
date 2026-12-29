import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveMetaSecrets, WHATSAPP_META_SECRET_NAMES, isMetaSecretName } from '../supabase/functions/whatsapp-ai/meta-secrets.mjs';
import {
  EMBEDDED_SIGNUP_FEATURE,
  onboardPlan,
  parseEmbeddedSignupMessage,
  pickWabaPhoneNumber,
  redactMetaSecrets,
  summarizePhoneNumber,
  validateOnboardInput,
} from '../supabase/functions/whatsapp-ai/onboard-core.mjs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const webhook = read('supabase/functions/whatsapp-ai-webhook/index.ts');
const dispatcher = read('supabase/functions/whatsapp-ai-dispatcher/index.ts');
const onboard = read('supabase/functions/whatsapp-ai-onboard/index.ts');
const page = read('admin-whatsapp-conexion.html');
const migration = read('supabase/migrations/20261229080000_whatsapp_ai_meta_coexistence.sql');
const sandboxMigration = read('supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261229070052_sandbox_whatsapp_ai_meta_coexistence_20261229080000.sql');

// 1. Los seis secretos exactos.
assert.deepEqual([...WHATSAPP_META_SECRET_NAMES], [
  'WHATSAPP_VERIFY_TOKEN', 'WHATSAPP_APP_SECRET', 'WHATSAPP_ACCESS_TOKEN',
  'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_GRAPH_API_VERSION', 'WHATSAPP_PSEUDONYM_KEY',
]);
assert.equal(isMetaSecretName('WHATSAPP_SENDER_ENABLED'), false, 'el interruptor de envío nunca sale de Vault');
for (const name of WHATSAPP_META_SECRET_NAMES) assert.match(migration, new RegExp(name));

// 2. Prioridad Edge → Vault y nunca lanza.
{
  const calls = [];
  const out = await resolveMetaSecrets({
    names: ['WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN'],
    getEnv: n => (n === 'WHATSAPP_APP_SECRET' ? 'edge-value' : ''),
    fetchSecret: async n => { calls.push(n); if (n === 'WHATSAPP_VERIFY_TOKEN') return 'vault-value'; throw new Error('boom'); },
  });
  assert.deepEqual(out, { WHATSAPP_APP_SECRET: 'edge-value', WHATSAPP_VERIFY_TOKEN: 'vault-value' });
  assert.deepEqual(calls, ['WHATSAPP_VERIFY_TOKEN'], 'no consulta Vault si Edge ya tiene el valor');
}
{
  const out = await resolveMetaSecrets({ getEnv: () => '', fetchSecret: async () => { throw new Error('vault caído'); } });
  assert.deepEqual(out, {}, 'un fallo de Vault deja vacío sin lanzar');
  const ignored = await resolveMetaSecrets({ names: ['WHATSAPP_SENDER_ENABLED'], getEnv: () => '', fetchSecret: async () => 'true' });
  assert.deepEqual(ignored, {}, 'WHATSAPP_SENDER_ENABLED se ignora en la lista Meta');
}

// 3. Mensajes del Embedded Signup.
assert.equal(parseEmbeddedSignupMessage('no-json'), null);
assert.equal(parseEmbeddedSignupMessage({ type: 'OTRA' }), null);
const finish = parseEmbeddedSignupMessage(JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH', data: { phone_number_id: '106540352242922', waba_id: '102290129340398', business_id: '900000000000001' } }));
assert.deepEqual([finish.event, finish.wabaId, finish.phoneNumberId], ['FINISH', '102290129340398', '106540352242922']);
const coexist = parseEmbeddedSignupMessage({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', data: { waba_id: '102290129340398' } });
assert.equal(coexist.event, 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING');
assert.equal(coexist.phoneNumberId, '');
assert.equal(parseEmbeddedSignupMessage({ type: 'WA_EMBEDDED_SIGNUP', event: 'ERROR', data: { error_message: 'x', error_reason: 4208001 } }).errorCode, 4208001);
assert.equal(parseEmbeddedSignupMessage({ type: 'WA_EMBEDDED_SIGNUP', event: 'HACK', data: {} }), null);

// 4. Validación de la petición de onboarding.
const good = { code: 'AQBhlXsctMxJ-Ybw', waba_id: '102290129340398', phone_number_id: '106540352242922', app_id: '236484624622562', config_id: '111222333444555', graph_api_version: 'v27.0', event: 'FINISH' };
assert.equal(validateOnboardInput(good).ok, true);
assert.equal(validateOnboardInput({ ...good, phone_number_id: '' }).ok, true, 'coexistencia puede resolver el número en el servidor');
assert.equal(validateOnboardInput({ ...good, graph_api_version: '27' }).error, 'invalid_graph_api_version');
assert.equal(validateOnboardInput({ ...good, app_id: "1' or 1=1" }).error, 'invalid_app_id');
assert.equal(validateOnboardInput({ ...good, event: 'ERROR' }).ok, false);
assert.equal(validateOnboardInput({ ...good, code: '' }).ok, false);
assert.equal(validateOnboardInput(null).ok, false);

// 5. Redacción de tokens en mensajes de error.
const leaked = 'Error validating access token EAAAN6tcBzAUBOwtDtTfmZCJ9n3FHpSDcDTH86ekf89XnnM client_secret=abc123';
const redacted = redactMetaSecrets(leaked);
assert.doesNotMatch(redacted, /EAAAN6/);
assert.doesNotMatch(redacted, /abc123/);

// 6. Plan de onboarding: sin registro del número (coexistencia ya registrada).
const plan = onboardPlan({ graphVersion: 'v27.0', wabaId: '102290129340398', phoneNumberId: '106540352242922' });
assert.deepEqual(plan.map(s => s.id), ['subscribe_app', 'phone_number', 'sync_contacts', 'sync_history']);
assert.ok(plan.every(s => !/\/register/.test(s.url)), 'nunca registra el número de coexistencia');
assert.equal(plan[0].url, 'https://graph.facebook.com/v27.0/102290129340398/subscribed_apps');
assert.equal(plan[2].body.sync_type, 'smb_app_state_sync');
assert.equal(plan[3].body.sync_type, 'history');
assert.equal(pickWabaPhoneNumber({ data: [{ id: '106540352242922' }] }), '106540352242922');
assert.equal(pickWabaPhoneNumber({ data: [{ id: '106540352242922' }, { id: '106540352242999' }] }), null);
assert.deepEqual(summarizePhoneNumber({ display_phone_number: '+57 324 368 3383', verified_name: 'Sirevya', is_on_biz_app: true, platform_type: 'CLOUD_API' }),
  { displayPhoneNumber: '+57 324 368 3383', verifiedName: 'Sirevya', isOnBizApp: true, platformType: 'CLOUD_API' });

// 7. Contratos de código.
assert.match(webhook, /resolveMetaSecrets\(/, 'webhook lee credenciales Meta con fallback a Vault');
assert.match(webhook, /metaSecrets\.WHATSAPP_VERIFY_TOKEN/, 'verificación GET usa el verify token resuelto');
assert.match(webhook, /metaSecrets\.WHATSAPP_APP_SECRET/, 'firma POST usa el app secret resuelto');
assert.match(dispatcher, /WHATSAPP_SENDER_ENABLED: Deno\.env\.get\('WHATSAPP_SENDER_ENABLED'\) \|\| ''/,
  'el interruptor de envío solo se lee de Edge');
assert.doesNotMatch(dispatcher, /resolveMetaSecrets\(\{[^}]*names: \[[^\]]*WHATSAPP_SENDER_ENABLED/, 'Vault no puede activar envíos');
assert.doesNotMatch(read('supabase/functions/whatsapp-ai/meta-secrets.mjs'), /WHATSAPP_SENDER_ENABLED',/,
  'la lista Meta no incluye el interruptor de envío');
assert.match(onboard, /userClient\.rpc\('is_store_admin'\)/, 'onboarding exige administrador');
assert.match(onboard, /whatsapp_ai_store_meta_secret/, 'onboarding guarda credenciales en Vault');
assert.match(onboard, /sending: 'disabled_until_WHATSAPP_SENDER_ENABLED'/, 'onboarding no activa envíos');
assert.doesNotMatch(onboard, /register/, 'no registra el número');
for (const source of [onboard, page]) assert.doesNotMatch(source, /console\.log\(/, 'no registra datos');
assert.match(page, new RegExp(`FEATURE_TYPE = '${EMBEDDED_SIGNUP_FEATURE}'`), 'featureType whatsapp_business_app_onboarding');
assert.match(page, /extras: \{ setup: \{\}, featureType: FEATURE_TYPE, sessionInfoVersion: '3' \}/);
assert.match(page, /response_type: 'code'/);
assert.match(page, /override_default_response_type: true/);
assert.match(page, /sessionInfoVersion: '3'/);
assert.match(page, /FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING/);
assert.match(page, /functions\/v1\/whatsapp-ai-onboard/);
assert.match(page, /rel="noindex"|content="noindex,nofollow,noarchive"/);
assert.doesNotMatch(page, /EAA[A-Za-z0-9]{20,}/, 'la página no contiene tokens');
assert.match(read('admin.html'), /href="\/admin-whatsapp-conexion\.html"/, 'enlace desde el panel admin');
assert.match(read('scripts/generate_product_seo.mjs'), /'admin-whatsapp-conexion\.html'/, 'página publicada en Pages');

// 8. Migración y Sandbox.
for (const sql of [migration, sandboxMigration]) {
  assert.match(sql, /CREATE TABLE IF NOT EXISTS private\.whatsapp_ai_meta_connection/);
  assert.match(sql, /REVOKE ALL ON private\.whatsapp_ai_meta_connection FROM PUBLIC, anon, authenticated, service_role/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.whatsapp_ai_meta_secret\(p_name text\)/);
  assert.match(sql, /whatsapp_ai_meta_secret\(text\)[\s\S]*TO service_role/);
  assert.match(sql, /whatsapp_ai_store_meta_secret\(text, text\)[\s\S]*TO service_role/);
  assert.match(sql, /admin_get_whatsapp_meta_status\(\)[\s\S]*TO authenticated/);
  assert.match(sql, /admin_save_whatsapp_meta_app\(text, text\)[\s\S]*TO authenticated/);
  assert.match(sql, /is_store_admin\(\), false\) IS NOT TRUE/);
  assert.match(sql, /WHATSAPP_PSEUDONYM_KEY'\)/);
}
assert.match(sandboxMigration, /^-- Sandbox \(xfrxvpzmderenmudegqt\)/);
assert.equal(sandboxMigration.split('\n').slice(1).join('\n'), migration, 'Sandbox = Producción byte a byte');

console.log('whatsapp_ai_meta_integration_regression: PASS (6 secretos, fallback Vault, Embedded Signup Coexistence, onboarding sin registro, sin tokens, migración Sandbox idéntica)');
