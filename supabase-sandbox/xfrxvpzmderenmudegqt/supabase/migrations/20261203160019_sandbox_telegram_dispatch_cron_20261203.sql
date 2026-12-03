BEGIN;

-- Sandbox-only scheduler setup. The queue remains inert unless the separately
-- verified dispatcher and notification flags are enabled by the owner workflow.
DO $schedule$
DECLARE
  v_job_count integer;
  v_existing_schedule text;
  v_existing_command text;
  v_existing_active boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     OR to_regclass('cron.job') IS NULL THEN
    RAISE EXCEPTION 'pg_cron must be installed before scheduling Telegram notifications';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    RAISE EXCEPTION 'pg_net must be installed before scheduling Telegram notifications';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'sirevya_telegram_dispatch_secret')
     OR NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'sirevya_telegram_project_url') THEN
    RAISE EXCEPTION 'Telegram dispatcher Vault configuration is missing; no cron job was created';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sirevya_telegram_notification_settings WHERE id = 1) THEN
    RAISE EXCEPTION 'Telegram notification settings row is missing; no cron job was created';
  END IF;

  SELECT count(*)::integer,
         min(schedule),
         min(command),
         bool_and(active IS TRUE)
    INTO v_job_count, v_existing_schedule, v_existing_command, v_existing_active
    FROM cron.job
   WHERE jobname = 'sirevya-telegram-dispatch';

  IF v_job_count = 0 THEN
    PERFORM cron.schedule(
      'sirevya-telegram-dispatch',
      '* * * * *',
      'SELECT public.sirevya_telegram_schedule_tick();'
    );
  ELSIF v_job_count <> 1
     OR v_existing_schedule IS DISTINCT FROM '* * * * *'
     OR v_existing_command IS DISTINCT FROM 'SELECT public.sirevya_telegram_schedule_tick();'
     OR v_existing_active IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'An unexpected Telegram cron configuration already exists; refusing to replace it';
  END IF;
END;
$schedule$;

COMMIT;
