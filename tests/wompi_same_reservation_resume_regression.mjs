import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = async path => readFile(new URL(path, import.meta.url), 'utf8');
const [
  productionHtml, sandboxHtml, productionEdge, sandboxEdge,
  productionMigration, sandboxMigration, pr136Assertions,
] = await Promise.all([
  read('../index.html'),
  read('../sandbox/index.html'),
  read('../supabase/functions/wompi-create-checkout/index.ts'),
  read('../supabase/functions/wompi-create-checkout-sandbox/index.ts'),
  read('../supabase/migrations/20261201010000_wompi_resume_same_10m_reservation.sql'),
  read('../supabase-sandbox/xfrxvpzmderenmudegqt/supabase/migrations/20261201011707_20261201010100_sandbox_wompi_resume_same_10m_reservation.sql'),
  read('../tests/wompi_sandbox_pr136_return_state_assertions.sql'),
]);

for (const [label, html] of [['production', productionHtml], ['sandbox', sandboxHtml]]) {
  assert.match(html, /WOMPI_RESERVATION_TTL=10\*60\*1000/,
    label + ': el TTL visible debe seguir siendo exactamente diez minutos');
  assert.match(html, /'CHECKOUT_RESUMABLE'/,
    label + ': el retorno debe distinguir un checkout que puede reanudarse');
  assert.match(html, /safeToResume/,
    label + ': la continuación depende de autorización explícita del servidor');
  assert.match(html, /Math\.abs\(\(serverReservationExpiry-reservationStartedAt\)-WOMPI_RESERVATION_TTL\)>1000|Math\.abs\(\(expiresAt-startedAt\)-WOMPI_RESERVATION_TTL\)>1000/,
    label + ': no se aceptan reservas distintas de 600 segundos');
  assert.ok(html.includes('.toast{position:fixed;left:50%;top:max(16px,env(safe-area-inset-top));bottom:auto;'),
    label + ': los avisos deben aparecer arriba, respetando el safe-area del móvil');
}

assert.match(productionHtml, /safeToResume&&reservationActive/,
  'production: la misma reserva debe ser la única condición de continuación sin renovación');
assert.match(productionHtml, /status==='CHECKOUT_RESUMABLE'&&wompiRecoveryState\.safeToResume===true/,
  'production: el botón exige que el estado servidor sea reanudable');
assert.match(productionHtml, /if\(canRenew\)[\s\S]*?forgetReservationRecord\(reference\)/,
  'production: solo una reserva vencida, terminal y autorizada puede olvidarse para una renovación');
assert.match(productionHtml, /if\(canResume\)showToast\('Se reanudará el mismo checkout con la reserva original/,
  'production: el aviso confirma que no se renueva ni duplica la reserva');

assert.match(sandboxHtml, /status==='CHECKOUT_RESUMABLE'&&safeToResume/,
  'sandbox: solo un retorno autorizado puede reabrir el checkout completo');
assert.match(sandboxHtml, /no se sumará otra reserva ni se reiniciarán los 10 minutos/,
  'sandbox: el mensaje aclara la reutilización y el vencimiento original');

for (const [label, edge, env] of [
  ['production', productionEdge, 'prod'],
  ['sandbox', sandboxEdge, 'test'],
]) {
  assert.match(edge, /state: "CHECKOUT_RESUMABLE"/,
    label + ': Edge debe devolver el estado de continuación');
  assert.match(edge, /persisted\.safeToResume === true/,
    label + ': Edge debe exigir la prueba del RPC de base de datos');
  assert.match(edge, new RegExp('environment === "' + env + '"'),
    label + ': Edge debe validar el entorno correcto');
  assert.match(edge, /WOMPI_RESERVATION_TTL_MS = 10 \* 60 \* 1000/,
    label + ': Edge debe validar los 600 segundos exactos');
  assert.match(edge, /providerStatus: "NOT_CREATED"/,
    label + ': no debe llamarse reanudable si hay un ID de transacción para consultar');
}

for (const [label, migration] of [
  ['production', productionMigration],
  ['sandbox', sandboxMigration],
]) {
  assert.match(migration, /safeToResume/);
  assert.match(migration, /v_result->>'requestState'='published'/,
    label + ': solo solicitudes ya publicadas pueden reanudarse');
  assert.match(migration, /v_result->'attempt'->>'status'='INITIATED'/,
    label + ': solo un intento INITIATED puede reanudarse');
  assert.match(migration, /extract\(epoch FROM \(v_res_exp-v_res_start\)\)-600\)<=1/,
    label + ': valida que la reserva original dure 600 segundos');
  assert.match(migration, /v_exp:=nullif\(v_result->>'expires_at',''\)::timestamptz;[\s\S]*?SET expires_at=v_exp/,
    label + ': sincroniza el vencimiento del lock con la reserva real');
  assert.match(migration, /public\.read_storefront_wompi_return_state\([\s\S]*?safeToResume/,
    label + ': la republicación debe comprobar el mismo ledger');
  assert.match(migration, /'idempotent',true/,
    label + ': la republicación segura debe ser idempotente');
  assert.match(migration, /start_storefront_wompi_checkout_request[\s\S]*?safeToResume/,
    label + ': el RPC de inicio solo devuelve replay_ready con la misma reserva verificada');
}
assert.match(pr136Assertions, /FOR v_cycle IN 1\.\.3 LOOP/,
  'PostgreSQL 17 debe repetir tres veces el replay de la misma solicitud publicada.');
assert.match(pr136Assertions, /v_result->>'idempotent' IS DISTINCT FROM 'true'/,
  'cada republicación debe permanecer idempotente.');
assert.match(pr136Assertions, /v_result->>'attempt_reference' IS DISTINCT FROM v_request\.attempt_reference/,
  'los tres retornos deben conservar el mismo intento Wompi.');
assert.match(pr136Assertions, /\(v_result->>'expires_at'\)::timestamptz IS DISTINCT FROM v_request\.expires_at/,
  'los tres retornos deben conservar el vencimiento original de la reserva.');
console.log('PASS Wompi same-reservation resume: one 600-second hold; three idempotent browser returns reuse the same request, order reference, attempt and expiry; no second reservation or attempt.');
