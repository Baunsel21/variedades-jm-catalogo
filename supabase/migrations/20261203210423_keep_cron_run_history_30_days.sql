DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM cron.job
    WHERE jobname = 'sirevya-cron-history-retention'
  ) THEN
    PERFORM cron.schedule(
      'sirevya-cron-history-retention',
      '25 3 * * *',
      $command$
        DELETE FROM cron.job_run_details
        WHERE end_time IS NOT NULL
          AND start_time < now() - interval '30 days';
      $command$
    );
  END IF;
END;
$migration$;
