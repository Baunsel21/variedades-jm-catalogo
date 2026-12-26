-- PREPARACIÓN LOCAL únicamente. No aplicar ni desplegar en Production/Sandbox.
-- La purga se invoca desde el dispatcher autenticado; no habilita VAPID ni envíos.
-- ADMIN_PUSH_ENABLED=false retiene eventos no vencidos; eventos con TTL agotado
-- se descartan aquí, incluidos los que quedaron pendientes durante la desactivación.
-- Expiraciones conocidas y suscripciones revocadas se eliminan al primer ciclo
-- seguro, pero se respetan leases de procesamiento que aún estén vigentes.
BEGIN;

CREATE OR REPLACE FUNCTION public.admin_push_purge_expired_subscriptions(p_limit integer DEFAULT 500)
RETURNS TABLE(subscriptions_deleted integer, outbox_deleted integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,public,pg_temp
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_limit integer := least(greatest(coalesce(p_limit,500),1),1000);
  v_outbox_deleted integer := 0;
  v_subscriptions_deleted integer := 0;
BEGIN
  WITH candidates AS (
    SELECT o.id
      FROM private.admin_push_outbox AS o
     WHERE o.expires_at <= v_now
       AND (o.status <> 'processing' OR o.lease_until IS NULL OR o.lease_until <= v_now)
     ORDER BY o.expires_at,o.id
     LIMIT v_limit
     FOR UPDATE OF o SKIP LOCKED
  )
  DELETE FROM private.admin_push_outbox AS o
   USING candidates AS c
   WHERE o.id=c.id;
  GET DIAGNOSTICS v_outbox_deleted = ROW_COUNT;

  WITH candidates AS (
    SELECT s.id
      FROM private.admin_push_subscriptions AS s
     WHERE ((s.expires_at IS NOT NULL AND s.expires_at <= v_now)
         OR s.revoked_at IS NOT NULL)
       AND NOT EXISTS (
         SELECT 1
           FROM private.admin_push_outbox AS o
          WHERE o.subscription_id=s.id
            AND o.status='processing'
            AND o.lease_until > v_now
       )
     ORDER BY CASE
       WHEN s.expires_at IS NOT NULL AND s.expires_at <= v_now THEN s.expires_at
       ELSE s.revoked_at
     END,s.id
     LIMIT v_limit
     FOR UPDATE OF s SKIP LOCKED
  )
  DELETE FROM private.admin_push_subscriptions AS s
   USING candidates AS c
   WHERE s.id=c.id;
  GET DIAGNOSTICS v_subscriptions_deleted = ROW_COUNT;

  RETURN QUERY SELECT v_subscriptions_deleted,v_outbox_deleted;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_push_purge_expired_subscriptions(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_push_purge_expired_subscriptions(integer) TO service_role;

COMMENT ON FUNCTION public.admin_push_purge_expired_subscriptions(integer) IS
  'Service-role-only bounded cleanup. Disabled Push retains eligible backlog until its 24-hour TTL; expired outbox events are discarded only after processing leases end, then expired/revoked subscriptions cascade-delete while active leases are skipped.';

COMMIT;
