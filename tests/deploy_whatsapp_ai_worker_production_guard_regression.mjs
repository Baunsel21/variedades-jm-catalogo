import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/deploy-whatsapp-ai-worker-production.yml', import.meta.url), 'utf8');
const index = readFileSync(new URL('../supabase/functions/whatsapp-ai-worker/index.ts', import.meta.url), 'utf8');
const core = readFileSync(new URL('../supabase/functions/whatsapp-ai/core.mjs', import.meta.url), 'utf8');

const triggers = workflow.slice(0, workflow.indexOf('\npermissions:'));
assert.match(triggers, /workflow_dispatch:/, 'El despliegue del worker de Producción solo debe poder iniciarse manualmente.');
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
assert.match(job, /FUNCTION_SLUG: whatsapp-ai-worker/);
assert.equal((job.match(/supabase functions deploy/g) || []).length, 1, 'El job no puede desplegar otra Edge Function.');
assert.match(job, /--project-ref "\$SUPABASE_PROJECT_REF"[\s\S]*?--no-verify-jwt[\s\S]*?--use-api[\s\S]*?--yes/);
assert.doesNotMatch(job, /--project-ref (?!")/, 'El project-ref no puede ser un literal distinto de la variable fijada.');

// El guard debe rechazar el formato de la v1 remota (\\n literal) y exigir el arreglo.
assert.ok(workflow.includes("if grep -Fq '\\\\n' \"$target/../whatsapp-ai/core.mjs\"; then"),
  'El workflow debe rechazar el "\\n" literal en core.mjs.');
assert.ok(workflow.includes("grep -Fq 'Productos de referencia: ${links}' \"$target/../whatsapp-ai/core.mjs\""),
  'El workflow debe exigir la línea de combinaciones con salto de línea real.');
assert.ok(workflow.includes("grep -Fq '\\\\n  ${productUrl' \"$remote_index\""),
  'La verificación posterior debe rechazar el "\\n" literal en el bundle desplegado.');
assert.doesNotMatch(job, /cron|vault|secrets update|set secrets/i, 'El despliegue no debe tocar cron, Vault ni secretos.');

// Código fuente de main: sin "\\n" literal y con el arreglo presente.
assert.ok(!core.includes('\\\\n'), 'core.mjs no debe contener "\\n" literal.');
assert.ok(core.includes('Productos de referencia: ${links}'), 'core.mjs debe unir los enlaces con un salto de línea real.');
assert.ok(index.includes('WHATSAPP_WORKER_TOKEN'), 'El worker debe autenticarse con su token interno.');
assert.ok(!/Deno\.env\.get\('WHATSAPP_SENDER_ENABLED'\)\s*\|\|\s*'true'/.test(index),
  'El worker no debe activar el envío por defecto.');

console.log('PASS deploy_whatsapp_ai_worker_production_guard_regression');
