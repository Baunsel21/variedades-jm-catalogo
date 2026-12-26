import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../supabase/functions/whatsapp-ai-human-queue/index.ts', import.meta.url), 'utf8');
const assignBlock = source.match(/if\(action==='assign'\)\{([\s\S]*?)\n  \}/)?.[1] ?? '';
const resolveBlock = source.match(/if\(action==='resolve'\)\{([\s\S]*?)\n  \}/)?.[1] ?? '';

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

// Resolution remains allowed for either active state, and list retains the current UI cap.
assert.match(resolveBlock, /\.in\('status',\['open','assigned'\]\)/, 'resolve sigue cerrando ambos estados activos');
assert.match(resolveBlock, /recipient_ciphertext:null,message_ciphertext:null/, 'resolve sigue borrando datos cifrados');
assert.match(source, /UI actual no pagina[\s\S]*?\.limit\(50\)/, 'documenta y conserva el límite vigente de 50 filas sin paginación');

console.log('PASS whatsapp_ai_human_queue_assignment_cas_regression: only open cases can be claimed; JWT/admin gate precedes service role; resolve and 50-row list contract remain intact.');
