import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/deploy-wompi-webhook-production.yml', import.meta.url), 'utf8');
const deployAt = workflow.indexOf('  deploy:');
assert.ok(deployAt >= 0, 'Debe existir el job de despliegue de Production.');
const job = workflow.slice(deployAt);
const guard = job.indexOf("if: github.ref == 'refs/heads/main'");
const runsOn = job.indexOf('runs-on:');
const environment = job.indexOf('environment:');
const secret = job.indexOf('secrets.SUPABASE_ACCESS_TOKEN');
assert.ok(guard >= 0 && guard < runsOn && guard < environment && guard < secret,
  'La restricción main debe evaluarse a nivel de job antes de crear el runner, asignar el Environment o materializar el secreto Production.');
assert.match(job, /test "\$GITHUB_REF" = "refs\/heads\/main"/,
  'Se conserva el guard de shell como segunda defensa dentro del job.');
assert.match(job, /SUPABASE_PROJECT_REF: hnlbbtnfmbnbkcgegufa/);
assert.match(job, /functions deploy "\$slug" --project-ref "\$SUPABASE_PROJECT_REF"/,
  'El job sigue limitado a la función objetivo y al proyecto Production conocido.');

console.log('PASS: webhook Production solo puede iniciar en main y conserva el guard de shell y el scope fijo.');
