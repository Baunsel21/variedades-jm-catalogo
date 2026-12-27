CREATE OR REPLACE FUNCTION public.store_sirevya_push_secrets(p_secrets jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, vault
AS $function$
DECLARE
  item record;
  created_count integer := 0;
BEGIN
  IF jsonb_typeof(p_secrets) <> 'object' THEN
    RAISE EXCEPTION 'invalid_secret_payload';
  END IF;
  FOR item IN SELECT key, value FROM jsonb_each_text(p_secrets) LOOP
    IF item.key <> ALL (ARRAY[
      'ADMIN_PUSH_ENABLED',
      'ADMIN_PUSH_WORKER_TOKEN',
      'ADMIN_PUSH_VAPID_PUBLIC_KEY',
      'ADMIN_PUSH_VAPID_PRIVATE_KEY',
      'ADMIN_PUSH_VAPID_SUBJECT',
      'ADMIN_PUSH_DATA_ENCRYPTION_KEY',
      'WHATSAPP_DATA_ENCRYPTION_KEY',
      'WHATSAPP_WORKER_TOKEN',
      'WHATSAPP_DISPATCHER_TOKEN'
    ]) THEN
      RAISE EXCEPTION 'secret_name_not_allowed';
    END IF;
    PERFORM vault.create_secret(item.value, item.key, 'Sirevya runtime configuration');
    created_count := created_count + 1;
  END LOOP;
  RETURN created_count;
END;
$function$;
REVOKE ALL ON FUNCTION public.store_sirevya_push_secrets(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_sirevya_push_secrets(jsonb) TO service_role;