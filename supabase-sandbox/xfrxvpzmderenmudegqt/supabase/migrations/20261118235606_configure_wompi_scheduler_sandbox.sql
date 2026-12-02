CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE OR REPLACE FUNCTION public.verify_wompi_scheduler_secret(p_secret text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'vault', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_expected text;
BEGIN
  IF p_secret IS NULL OR length(p_secret) < 32 THEN
    RETURN false;
  END IF;
  SELECT ds.decrypted_secret INTO v_expected
    FROM vault.decrypted_secrets ds
   WHERE ds.name='wompi_scheduler_secret_sandbox'
   LIMIT 1;
  IF v_expected IS NULL THEN
    RETURN false;
  END IF;
  RETURN encode(extensions.digest(p_secret,'sha256'),'hex') = encode(extensions.digest(v_expected,'sha256'),'hex');
END;
$function$;

REVOKE ALL ON FUNCTION public.verify_wompi_scheduler_secret(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_wompi_scheduler_secret(text) TO service_role;

DO $vault$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name='wompi_scheduler_secret_sandbox') THEN
    PERFORM vault.create_secret(encode(gen_random_bytes(32),'hex'),'wompi_scheduler_secret_sandbox','Dedicated scheduler secret for Sandbox Wompi expiry reconciler');
  END IF;
END
$vault$;

DO $cron$
DECLARE v_job record;
BEGIN
  IF to_regnamespace('cron') IS NULL OR to_regnamespace('net') IS NULL THEN
    RAISE EXCEPTION 'CRON_OR_NET_SCHEMA_UNAVAILABLE';
  END IF;
  FOR v_job IN SELECT jobid FROM cron.job WHERE jobname='wompi-expiry-reconciler-sandbox' LOOP
    PERFORM cron.unschedule(v_job.jobid);
  END LOOP;
  PERFORM cron.schedule('wompi-expiry-reconciler-sandbox','* * * * *',$job$
    SELECT net.http_post(
      url := 'https://xfrxvpzmderenmudegqt.supabase.co/functions/v1/wompi-expiry-reconciler',
      headers := jsonb_build_object('Content-Type','application/json','x-wompi-scheduler-secret',(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='wompi_scheduler_secret_sandbox' LIMIT 1)),
      body := jsonb_build_object('source','supabase_cron','environment','test','scheduled_at',now()),
      timeout_milliseconds := 5000
    );
  $job$);
END
$cron$;