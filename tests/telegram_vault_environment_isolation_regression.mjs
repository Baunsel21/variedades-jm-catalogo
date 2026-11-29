import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(new URL('../supabase/migrations/20261109055000_telegram_notification_outbox.sql', import.meta.url), 'utf8');
const scheduler = readFileSync(new URL('../supabase/migrations/20261109055100_telegram_notification_scheduler.sql', import.meta.url), 'utf8');
const dispatcher = readFileSync(new URL('../supabase/functions/telegram-dispatch/core.mjs', import.meta.url), 'utf8');

assert.doesNotMatch(migration, /hnlbbtnfmbnbkcgegufa\.supabase\.co/i, 'La migración compartida no debe fijar la URL de Producción.');
assert.doesNotMatch(migration, /create_secret\([\s\S]{0,250}sirevya_telegram_project_url/i, 'La migración compartida no debe sembrar una URL de proyecto.');
assert.match(migration, /sirevya_telegram_dispatch_secret/, 'Se conserva la generación del secreto aleatorio de despacho.');
assert.match(migration, /to_regclass\('public\.inventory_movements'\)[\s\S]*?sirevya_telegram_inventory_movement_event/, 'La migración debe tolerar que inventory_movements no exista en un entorno.');
assert.match(scheduler, /sirevya_telegram_project_url/, 'El scheduler exige la URL propia del entorno.');
assert.match(dispatcher, /get_sirevya_telegram_project_url/, 'El worker verifica la URL esperada en Vault.');
assert.match(dispatcher, /validSupabaseBase\(expectedProjectUrl\) !== baseUrl/, 'El worker bloquea el despacho si Vault y SUPABASE_URL no coinciden.');

console.log('telegram_vault_environment_isolation_regression: PASS');
