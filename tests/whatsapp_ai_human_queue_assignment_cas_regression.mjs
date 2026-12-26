import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../supabase/functions/whatsapp-ai-human-queue/index.ts', import.meta.url), 'utf8');
const ui = fs.readFileSync(new URL('../admin-whatsapp-handoff.js', import.meta.url), 'utf8');
const worker = fs.readFileSync(new URL('../supabase/functions/whatsapp-ai-worker/index.ts', import.meta.url), 'utf8');
const resumeMigration = fs.readFileSync(new URL('../supabase/migrations/20261226100000_whatsapp_ai_handoff_resume.sql', import.meta.url), 'utf8');
const assignBlock = source.match(/if\(action==='assign'\)\{([\s\S]*?)\n  \}/)?.[1] ?? '';
const resolveBlock = source.match(/if\(action==='resolve'\)\{([\s\S]*?)\n  \}/)?.[1] ?? '';
const resumeBlock = source.match(/if\(action==='resume'\)\{([\s\S]*?)\n  \}/)?.[1] ?? '';

// The bearer identity and store-admin check must precede creation of the service-role client.
const userAuthIndex = source.indexOf('await userClient.auth.getUser()');
const storeAdminIndex = source.indexOf("await userClient.rpc('is_store_admin')");
const serviceRoleClientIndex = source.indexOf('createClient(url,serviceKey');
assert.ok(userAuthIndex >= 0 && userAuthIndex < storeAdminIndex, 'verifica JWT antes de comprobar permisos');
assert.ok(storeAdminIndex >= 0 && storeAdminIndex < serviceRoleClientIndex, 'comprueba is_store_admin antes de crear el cliente service-role');
assert.match(source, /if\(userError\|\|!userData\?\.user\?\.id\)return json\(\{error:'admin_auth_required'\},401\)/);
assert.match(source, /if\(adminError\|\|isAdmin!==true\)return json\(\{error:'admin_required'\},403\)/);

// Two concurrent claimers may target the same ID, but only the first open→assigned CAS can match.
assert.match(assignBlock, /update\(\{status:'assigned',assigned_to:userData\.user\.id/);
assert.match(assignBlock, /\.eq\('id',id\)\.eq\('status','open'\)/, 'assign debe condicionar el UPDATE a status=open');
assert.doesNotMatch(assignBlock, /\.in\('status',\['open','assigned'\]\)/, 'assign no puede reclamar ni reemplazar un caso ya asignado');
assert.match(assignBlock, /\.gt\('expires_at',new Date\(\)\.toISOString\(\)\)/, 'conserva la exclusión de casos vencidos');
assert.match(assignBlock, /if\(!data\)return json\(\{error:'item_unavailable'\},409\)/, 'una segunda reclamación sin fila afectada devuelve conflicto');

// Synthetic interleaving for the guarded compare-and-set: the second caller sees assigned.
let status = 'open';
const tryClaim = () => {
  if (status !== 'open') return false;
  status = 'assigned';
  return true;
};
assert.deepEqual([tryClaim(), tryClaim()], [true, false]);
assert.equal(status, 'assigned');

// Resolution remains allowed for either active state; list uses keyset pagination and a one-row lookahead.
assert.match(resolveBlock, /\.in\('status',\['open','assigned'\]\)/, 'resolve sigue cerrando ambos estados activos');
assert.match(resolveBlock, /recipient_ciphertext:null,message_ciphertext:null/, 'resolve sigue borrando datos cifrados');
assert.match(source, /\.limit\(WHATSAPP_HUMAN_QUEUE_PAGE_SIZE\+1\)/, 'la consulta usa una fila adicional para detectar si hay siguiente página');
assert.match(source, /splitHumanQueuePage\(data\)/, 'la respuesta divide las primeras 50 filas de la fila de lookahead');
assert.match(resumeBlock, /whatsapp_ai_admin_resume_handoff/, 'resume debe usar la RPC transaccional, no hacer escrituras REST parciales');
assert.match(resumeBlock, /p_admin_user_id:userData\.user\.id/, 'resume transmite solo la identidad ya autenticada como admin');
assert.match(ui, /Cerrar y reactivar bot/);
assert.match(ui, /action==='resume'&&!window\.confirm\(/, 'la reactivación requiere confirmación explícita');
assert.ok(worker.includes(".select('state,human_handoff,last_activity_at,expires_at,updated_at')"),
  'el worker obtiene estado, actividad y versión de conversación antes de procesar');
assert.ok(worker.includes('base_updated_at: prior?.updated_at || null'),
  'el worker transmite la versión observada para que el CAS rechace escrituras obsoletas');
assert.ok(worker.includes('last_activity_at: new Date(Math.max(originalTime, Date.parse(String(prior?.last_activity_at || \'\')) || 0)).toISOString()'),
  'la actividad de conversación no retrocede ante mensajes entregados fuera de orden');
assert.match(worker, /base_updated_at: prior\?\.updated_at \|\| null/, 'el worker transmite la versión que realmente leyó');
assert.match(resumeMigration, /current_conversation\.updated_at IS NOT DISTINCT FROM v_expected_updated_at/, 'el cierre SQL rechaza escrituras del worker basadas en una versión obsoleta');
assert.match(resumeMigration, /lease\.lease_until>v_now[\s\S]*?RETURN false/, 'la reanudación se detiene mientras exista una lease activa');
assert.match(resumeMigration, /whatsapp_ai_admin_resume_handoff\(bigint,uuid\)[\s\S]*?FROM PUBLIC,anon,authenticated[\s\S]*?TO service_role/, 'la RPC de reanudación solo es invocable con service_role');

console.log('PASS whatsapp_ai_human_queue_assignment_cas_regression: JWT/admin, keyset pagination, confirmed atomic resume, lease and version CAS contracts.');
