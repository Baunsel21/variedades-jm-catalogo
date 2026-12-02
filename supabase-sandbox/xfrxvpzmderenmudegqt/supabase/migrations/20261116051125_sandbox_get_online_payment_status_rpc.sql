CREATE OR REPLACE FUNCTION public.get_online_payment_status()
 RETURNS TABLE(online_payments_enabled boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(
    (select s.online_payments_enabled from public.store_settings as s where s.id = 1),
    false
  ) as online_payments_enabled;
$function$;
REVOKE ALL ON FUNCTION public.get_online_payment_status() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_online_payment_status() TO anon,authenticated,service_role;