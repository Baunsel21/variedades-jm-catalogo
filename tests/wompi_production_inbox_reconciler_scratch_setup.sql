CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;

CREATE SCHEMA vault;
CREATE TABLE vault.test_secrets(name text PRIMARY KEY, decrypted_secret text NOT NULL);
CREATE VIEW vault.decrypted_secrets AS
  SELECT name, decrypted_secret FROM vault.test_secrets;
CREATE FUNCTION vault.create_secret(
  new_secret text,
  new_name text,
  new_description text,
  new_key_id uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql AS $function$
BEGIN
  INSERT INTO vault.test_secrets(name,decrypted_secret) VALUES(new_name,new_secret);
  RETURN gen_random_uuid();
END;
$function$;

CREATE SCHEMA cron;
CREATE TABLE cron.job(
  jobid bigserial PRIMARY KEY,
  jobname text NOT NULL,
  schedule text NOT NULL,
  command text NOT NULL
);
CREATE FUNCTION cron.unschedule(p_jobid bigint) RETURNS boolean
LANGUAGE plpgsql AS $function$
BEGIN
  DELETE FROM cron.job WHERE jobid=p_jobid;
  RETURN FOUND;
END;
$function$;
CREATE FUNCTION cron.schedule(p_jobname text,p_schedule text,p_command text) RETURNS bigint
LANGUAGE plpgsql AS $function$
DECLARE v_id bigint;
BEGIN
  INSERT INTO cron.job(jobname,schedule,command)
  VALUES(p_jobname,p_schedule,p_command)
  RETURNING jobid INTO v_id;
  RETURN v_id;
END;
$function$;

CREATE SCHEMA net;
CREATE FUNCTION net.http_post(
  url text, body jsonb, params jsonb, headers jsonb, timeout_milliseconds integer
) RETURNS bigint
LANGUAGE sql AS $function$
  SELECT 1::bigint;
$function$;
