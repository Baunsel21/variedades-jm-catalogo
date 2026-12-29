import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/deploy-telegram-dispatch-production.yml', import.meta.url), 'utf8');
const core = readFileSync(new URL('../supabase/functions/telegram-dispatch/core.mjs', import.meta.url), 'utf8');
const sandboxWorkflow = readFileSync(new URL('../.github/workflows/deploy-telegram-dispatch-sandbox.yml', import.meta.url), 'utf8');

const triggers = workflow.slice(0, workflow.indexOf('\npermissions:'));
assert.match(triggers, /workflow_dispatch:/, 'El despliegue del dispatcher de Producción solo debe poder iniciarse manualmente.');
assert.doesNotMatch(triggers, /^\s*(push|pull_request|schedule):/m, 'No se permiten disparadores automáticos de despliegue.');

const deployAt = workflow.indexOf('  deploy:');
assert.ok(deployAt >= 0, 'Debe existir el job de despliegue.');
const job = workflow.slice(deployAt);
const guard = job.indexOf("if: github.ref == 'refs/heads/main' && inputs.confirm_production == 'yes'");
const runsOn = job.indexOf('runs-on:');
const environment = job.indexOf('environment: sirevya-supabase-production');
const secret = job.indexOf('secrets.SUPABASE_ACCESS_TOKEN');
assert.ok(guard >= 0 && guard < runsOn && guard < environment && guard < secret,
  'La doble confirmación y rama main deben evaluarse antes de crear runner, Environment o materializar el token.');
assert.match(workflow, /confirm_production:[\s\S]*?required: true[\s\S]*?type: choice[\s\S]*?default: ['"]no['"][\s\S]*?options:[\s\S]*- ['"]no['"][\s\S]*- ['"]yes['"]/,
  'La confirmación debe ser obligatoria, con default no y elección explícita yes.');
assert.match(job, /test "\$GITHUB_REF" = "refs\/heads\/main"/);
assert.match(job, /test "\$CONFIRM_PRODUCTION" = "yes"/);
assert.match(job, /SUPABASE_PROJECT_REF: hnlbbtnfmbnbkcgegufa/, 'El objetivo debe estar fijado a Supabase Producción.');
assert.match(job, /FUNCTION_SLUG: telegram-dispatch/);
assert.match(job, /test "\$files" = "\$\(printf '%s\\n' core\.mjs index\.ts \| LC_ALL=C sort\)"/,
  'El bundle permitido es exactamente core.mjs e index.ts.');
assert.equal((job.match(/supabase functions deploy/g) || []).length, 1, 'El job no puede desplegar otra Edge Function.');
assert.match(job, /--project-ref "\$SUPABASE_PROJECT_REF"[\s\S]*?--no-verify-jwt[\s\S]*?--yes/);
assert.match(job, /functions download "\$FUNCTION_SLUG"/, 'Debe descargar el bundle remoto tras el deploy.');
assert.match(job, /for f in index\.ts core\.mjs; do cmp --silent/,
  'El bundle remoto debe compararse byte por byte con el commit seleccionado.');
assert.match(job, /node tests\/telegram_dispatch_worker_regression\.mjs[\s\S]*?node tests\/telegram_dispatch_synthetic_e2e_regression\.mjs[\s\S]*?node tests\/telegram_dispatch_production_contract_regression\.mjs/,
  'Deben ejecutarse las regresiones de privacidad, end-to-end sintética y contrato de Producción antes de desplegar.');
assert.doesNotMatch(job, /supabase db push|supabase secrets (set|unset)|cron\.(unschedule|schedule)|wompi-/,
  'El workflow no toca migraciones, secretos, cron ni otras funciones.');

// El código de main que se desplegaría no puede contener el formato antiguo con PII.
assert.match(core, /safeDeliveryMode\(payload\.delivery_mode\)/, 'Se usa la etiqueta exacta de entrega.');
assert.match(core, /function containsLikelyPii\(/);
assert.doesNotMatch(core, /payload\.(customer_name|customer_phone|delivery_address|city)\b/,
  'El mensaje no debe leer nombre, teléfono, dirección ni ciudad del cliente.');
assert.doesNotMatch(core, /safeWhatsAppUrl|safeTrackingUrl|Contactar cliente|Rastrear envío/,
  'No debe haber botones con el teléfono del cliente ni enlaces externos de rastreo.');
assert.doesNotMatch(core, /sandbox|xfrxvpzmderenmudegqt/i, 'El bundle de Producción no debe referenciar Sandbox.');

// El workflow de Sandbox sigue siendo independiente y no despliega en Producción.
assert.doesNotMatch(sandboxWorkflow, /hnlbbtnfmbnbkcgegufa/, 'El workflow Sandbox no puede nombrar Producción.');

console.log('PASS: Telegram dispatcher Production deploy is manual, doubly gated, privacy-checked, single-function scoped and byte-verified.');
