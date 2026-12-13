import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../supabase/migrations/20261213170000_telegram_dispatch_lock_quarantine.sql", import.meta.url), "utf8");
const core = readFileSync(new URL("../supabase/functions/telegram-dispatch/core.mjs", import.meta.url), "utf8");

assert.match(migration, /status IN \('pending','processing','sent','dead','uncertain'\)/);
assert.match(migration, /'reservation_unlinked','delivery_uncertain'/, "Production's existing reservation_unlinked dead-letter code must remain valid.");
assert.match(migration, /CREATE OR REPLACE FUNCTION public\.quarantine_sirevya_telegram_notification\(\s*p_id uuid,\s*p_claim_token uuid,\s*p_message_id text DEFAULT NULL/s);
assert.match(migration, /SET status = 'uncertain'[\s\S]*last_error_code = 'delivery_uncertain'/);
assert.match(migration, /DROP FUNCTION IF EXISTS public\.claim_sirevya_telegram_notifications\(integer, integer\)/);
assert.match(migration, /CREATE OR REPLACE FUNCTION public\.claim_sirevya_telegram_notifications\(\s*p_limit integer,\s*p_lease_seconds integer,\s*p_dispatch_lock_token uuid/s);
assert.match(migration, /settings\.dispatch_lock_token = p_dispatch_lock_token[\s\S]*settings\.dispatch_lock_until > clock_timestamp\(\)/);
assert.match(migration, /stranded\.lease_until <= now\(\)/);
assert.match(migration, /uncertain_count/);
assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.claim_sirevya_telegram_notifications\(integer,integer,uuid\) TO service_role/);
assert.match(core, /p_dispatch_lock_token: lockToken/);
assert.match(core, /quarantine_sirevya_telegram_notification/);
assert.match(core, /counts\.uncertain/);
assert.match(core, /buildTelegramReplyMarkup\(row, envValue\(env, "SIREVYA_ADMIN_URL"\)\)/);
assert.doesNotMatch(migration, /ALTER TABLE public\.orders|DELETE FROM public\.sirevya_telegram_outbox|TRUNCATE/i);
console.log("PASS Production Telegram quarantine contract: lock token required, ambiguous deliveries quarantined, historical error code preserved.");
