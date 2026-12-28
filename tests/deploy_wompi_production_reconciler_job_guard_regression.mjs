import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/deploy-wompi-production-reconciler.yml', import.meta.url), 'utf8');
const source = readFileSync(new URL('../supabase/functions/wompi-production-reconciler/index.ts', import.meta.url), 'utf8');

const triggers = workflow.slice(0, workflow.indexOf('\npermissions:'));
assert.match(triggers, /workflow_dispatch:/, 'El despliegue solo debe poder iniciarse manualmente.');
assert.doesNotMatch(triggers, /^\s*(push|pull_request|schedule):/m,
  'No se permiten disparadores automáticos de despliegue.');

const deployAt = workflow.indexOf('  deploy:');
assert.ok(deployAt >= 0, 'Debe existir el job de despliegue.');
const job = workflow.slice(deployAt);
const guard = job.indexOf("if: github.ref == 'refs/heads/main' && inputs.confirm_production == 'yes'");
const runsOn = job.indexOf('runs-on:');
const environment = job.indexOf('environment:');
const secret = job.indexOf('secrets.SUPABASE_ACCESS_TOKEN');
assert.ok(guard >= 0 && guard < runsOn && guard < environment && guard < secret,
  'La doble confirmación y rama main deben evaluarse antes de crear runner, asignar Environment o materializar el token.');

assert.match(workflow, /confirm_production:[\s\S]*?required: true[\s\S]*?type: choice[\s\S]*?default: ['"]no['"][\s\S]*?options:[\s\S]*?- ['"]no['"][\s\S]*?- ['"]yes['"]/,
  'La confirmación debe ser obligatoria, con default no y elección explícita yes.');
assert.match(job, /test "\$GITHUB_REF" = "refs\/heads\/main"/,
  'Se conserva el guard de shell como segunda defensa.');
assert.match(job, /test "\$CONFIRM_PRODUCTION" = "yes"/,
  'El paso de preflight debe comprobar la confirmación seleccionada.');
assert.match(job, /SUPABASE_PROJECT_REF: hnlbbtnfmbnbkcgegufa/,
  'El proyecto objetivo debe estar fijado al Supabase Production conocido.');
assert.match(job, /sirevya-supabase-production/,
  'El job debe usar el Environment protegido de Producción.');
assert.match(job, /supabase\/functions\/wompi-production-reconciler/);
assert.match(job, /test "\$files" = "index\.ts"/,
  'El bundle permitido contiene solo index.ts; no despliega módulos auxiliares inesperados.');
assert.match(job, /functions deploy "\$slug" --project-ref "\$SUPABASE_PROJECT_REF" --no-verify-jwt --use-api --yes/,
  'El deploy usa el slug y el modo JWT requeridos por el cron server-to-server.');
assert.equal((job.match(/supabase functions deploy/g) || []).length, 1,
  'El job no puede desplegar otra Edge Function.');
assert.match(job, /functions download "\$slug"/,
  'El workflow debe descargar el bundle remoto después del deploy.');
assert.match(job, /cmp --silent[\s\S]*?supabase\/functions\/wompi-production-reconciler\/index\.ts[\s\S]*?functions\/wompi-production-reconciler\/index\.ts/,
  'El bundle remoto descargado debe compararse byte por byte con el commit seleccionado.');
assert.doesNotMatch(job, /supabase db push|supabase secrets set|supabase secrets unset|wompi-create-checkout/,
  'El workflow no debe modificar migraciones, secretos ni checkout; la mención del webhook es solo un preflight de contrato.');

assert.match(source, /WOMPI_INBOX_STATE_UPDATE_FAILED/,
  'El main source debe incluir el guard de persistencia de estado.');
assert.match(source, /functions\/v1\/wompi-webhook/,
  'El reconciliador debe delegar las mutaciones al webhook protegido.');
assert.match(source, /environment: "prod"/,
  'El worker debe identificar el entorno Production.');
assert.doesNotMatch(source, /sandbox\.wompi\.co|WOMPI_PRIVATE_KEY_TEST|environment: "test"/,
  'El código desplegable no puede incluir el entorno Sandbox.');

console.log('PASS: Wompi Production reconciler deploy is manual, doubly gated, single-function scoped, and byte-verified.');
