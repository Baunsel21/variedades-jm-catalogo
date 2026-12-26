import assert from 'node:assert/strict';
import fs from 'node:fs';

const read=path=>fs.readFileSync(new URL(path,import.meta.url),'utf8');
const endpoint=read('../supabase/functions/whatsapp-ai-human-queue/index.ts');
const migration=read('../supabase/migrations/20261226110000_whatsapp_ai_human_manual_reply.sql');
const admin=read('../admin-whatsapp-handoff.js');
const adminHtml=read('../admin.html');
const dispatcher=read('../supabase/functions/whatsapp-ai-dispatcher/index.ts');
const worker=read('../supabase/functions/whatsapp-ai-worker/index.ts');
const migrationDirectory=new URL('../supabase/migrations/',import.meta.url);
const migrationFilename='20261226110000_whatsapp_ai_human_manual_reply.sql';
const migrationVersion=migrationFilename.slice(0,14);
const collidingMigrations=fs.readdirSync(migrationDirectory).filter(name=>name.startsWith(migrationVersion+'_'));
assert.deepEqual(collidingMigrations,[migrationFilename],'la versión temporal de esta migración debe ser única en la carpeta Supabase');

assert.match(endpoint,/decryptWhatsappValue, encryptWhatsappValue/,'el endpoint cifra las respuestas manuales');
assert.match(endpoint,/if\(action==='reply'\)/);
assert.match(endpoint,/message\.length>1000/,'el texto libre queda limitado');
assert.match(endpoint,/String\.fromCharCode\(0\)/,'se eliminan bytes nulos antes de cifrar');
assert.match(endpoint,/auth\.getUser\(\)/);
assert.match(endpoint,/rpc\('is_store_admin'\)/);
assert.match(endpoint,/p_admin_user_id:userData\.user\.id/);
assert.match(endpoint,/rpc\('whatsapp_ai_admin_enqueue_human_reply'/);
assert.match(endpoint,/request_id/,'cada intento reutiliza una clave estable para impedir duplicados');
assert.match(endpoint,/^.*wa-human:/m,'la clave incorpora cola y administrador');
assert.match(endpoint,/p_queue_id:id/,'el bigint del handoff se conserva como cadena sin perder precisión en Number');
assert.doesNotMatch(endpoint,/p_queue_id:Number\(id\)/);
assert.doesNotMatch(endpoint,/graph\.facebook\.com|fetch\([^)]*\/messages/,'la cola humana no llama directamente a Meta');

assert.match(worker,/last_activity_at:\s*new Date\(originalTime\)\.toISOString\(\)/,'la ventana de 24 horas se ancla al timestamp original de Meta, no al retraso de procesamiento');
const migrationDefinitions=migration.match(/CREATE OR REPLACE FUNCTION public\\.whatsapp_ai_admin_enqueue_human_reply\\(/g)||[];
assert.equal(migrationDefinitions.length,1,'la migración define exactamente una RPC, sin bloques duplicados');
assert.equal((migration.match(/\\bCOMMIT;/g)||[]).length,1,'la migración contiene un único COMMIT');
assert.ok(migration.trimEnd().endsWith('COMMIT;'),'no quedan fragmentos SQL después del COMMIT');
assert.match(migration,/p_dedupe_key !~ \\(\s*'\\^wa-human:'/,'la expresión de idempotencia tiene el literal inicial delimitado');
assert.match(migration,/\\[0-9a-f\\]\\{12\\}\\
assert.match(migration,/status='assigned'/);
assert.match(migration,/assigned_to=p_admin_user_id/);
assert.match(migration,/human_handoff=true/);
assert.match(migration,/last_activity_at>clock_timestamp\(\)-interval '24 hours'/);
assert.match(migration,/last_activity_at \+ interval '24 hours'/);
assert.match(migration,/INSERT INTO public\.whatsapp_ai_outbox/);
assert.match(migration,/ON CONFLICT \(dedupe_key\) DO NOTHING/,'un reintento idempotente no inserta otra salida');
assert.match(migration,/v_existing_status IN \('pending','processing','retryable','sent'\)/,'solo una salida ya encolada o aceptada confirma el mismo request_id');
assert.match(migration,/p_dedupe_key !~ \('\^wa-human:'/,'la RPC liga la clave de deduplicación a la solicitud, cola y administrador');
assert.match(migration,/recipient_ciphertext::text/);
assert.match(migration,/p_payload/);
assert.match(migration,/REVOKE ALL ON FUNCTION public\.whatsapp_ai_admin_enqueue_human_reply/);
assert.match(migration,/GRANT EXECUTE ON FUNCTION public\.whatsapp_ai_admin_enqueue_human_reply[\s\S]*TO service_role/);

assert.match(admin,/item\.assigned_to_me===true/,'solo el administrador asignado ve el compositor');
assert.match(admin,/input\.maxLength=1000/);
assert.match(admin,/createWhatsAppReplyRequestId/,'la UI crea un ID seguro por contenido de respuesta');
assert.match(admin,/input\.addEventListener\('input',\(\)=>\{requestId=createWhatsAppReplyRequestId\(\);\}\)/,'editar el contenido cambia la clave idempotente');
assert.match(admin,/input\.disabled=true/,'el texto no cambia durante el intento de encolado');
assert.match(admin,/action:'reply'/);
assert.match(admin,/No se afirma que Meta la haya enviado o entregado/);
assert.match(adminHtml,/admin-whatsapp-handoff\.js\?v=20261226-human-reply/,'el navegador carga el nuevo código del panel');
assert.match(dispatcher,/if\s*\(\s*!dispatcherIsEnabled\(env\)\s*\)/);
assert.ok(dispatcher.indexOf('if (!dispatcherIsEnabled(env))')<dispatcher.indexOf("rpc('whatsapp_ai_claim_outbox_fenced'"),
  'la respuesta queda en outbox si el sender sigue apagado; no se fuerza ningún envío');

console.log('PASS whatsapp_ai_human_manual_reply_regression: admin-only encrypted replies, assigned-owner CAS, 24-hour window, outbox-only enqueue and sender gate preserved.');
\\s*\\)/,'la expresión UUID cierra el ancla y el paréntesis SQL');
assert.match(migration,/status IN \\('pending','processing','sent','retryable','quarantined'\\)/,'los estados reconocidos coinciden con la restricción de la outbox');
assert.doesNotMatch(migration,/^\\)\\s*OR p_payload/m,'no queda el cierre huérfano del archivo anterior');
assert.match(migration,/FOR UPDATE/,'la respuesta manual bloquea la solicitud y conversación');
assert.match(migration,/status='assigned'/);
assert.match(migration,/assigned_to=p_admin_user_id/);
assert.match(migration,/human_handoff=true/);
assert.match(migration,/last_activity_at>clock_timestamp\(\)-interval '24 hours'/);
assert.match(migration,/last_activity_at \+ interval '24 hours'/);
assert.match(migration,/INSERT INTO public\.whatsapp_ai_outbox/);
assert.match(migration,/ON CONFLICT \(dedupe_key\) DO NOTHING/,'un reintento idempotente no inserta otra salida');
assert.match(migration,/v_existing_status IN \('pending','processing','retryable','sent'\)/,'solo una salida ya encolada o aceptada confirma el mismo request_id');
assert.match(migration,/p_dedupe_key !~ \('\^wa-human:'/,'la RPC liga la clave de deduplicación a la solicitud, cola y administrador');
assert.match(migration,/recipient_ciphertext::text/);
assert.match(migration,/p_payload/);
assert.match(migration,/REVOKE ALL ON FUNCTION public\.whatsapp_ai_admin_enqueue_human_reply/);
assert.match(migration,/GRANT EXECUTE ON FUNCTION public\.whatsapp_ai_admin_enqueue_human_reply[\s\S]*TO service_role/);

assert.match(admin,/item\.assigned_to_me===true/,'solo el administrador asignado ve el compositor');
assert.match(admin,/input\.maxLength=1000/);
assert.match(admin,/createWhatsAppReplyRequestId/,'la UI crea un ID seguro por contenido de respuesta');
assert.match(admin,/input\.addEventListener\('input',\(\)=>\{requestId=createWhatsAppReplyRequestId\(\);\}\)/,'editar el contenido cambia la clave idempotente');
assert.match(admin,/input\.disabled=true/,'el texto no cambia durante el intento de encolado');
assert.match(admin,/action:'reply'/);
assert.match(admin,/No se afirma que Meta la haya enviado o entregado/);
assert.match(adminHtml,/admin-whatsapp-handoff\.js\?v=20261226-human-reply/,'el navegador carga el nuevo código del panel');
assert.match(dispatcher,/if\s*\(\s*!dispatcherIsEnabled\(env\)\s*\)/);
assert.ok(dispatcher.indexOf('if (!dispatcherIsEnabled(env))')<dispatcher.indexOf("rpc('whatsapp_ai_claim_outbox_fenced'"),
  'la respuesta queda en outbox si el sender sigue apagado; no se fuerza ningún envío');

console.log('PASS whatsapp_ai_human_manual_reply_regression: admin-only encrypted replies, assigned-owner CAS, 24-hour window, outbox-only enqueue and sender gate preserved.');
