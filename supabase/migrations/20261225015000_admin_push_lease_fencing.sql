-- PREPARACIÓN LOCAL únicamente. No aplicar ni desplegar en Production/Sandbox.
-- Token de fencing por reclamación y renovación mientras el worker procesa una fila.
-- Secuencia de compatibilidad: mantener ADMIN_PUSH_ENABLED=false, detener/quiescer
-- invocaciones del worker anterior, aplicar migraciones 11000-15000 y después
-- desplegar ambos Edge Functions actualizados antes de reanudar invocaciones.
-- El worker anterior es incompatible: estas RPC exigen token de lease/generación.
BEGIN;

ALTER TABLE private.admin_push_outbox
  ADD COLUMN IF NOT EXISTS lease_token uuid;
ALTER TABLE private.admin_push_subscriptions
  ADD COLUMN IF NOT EXISTS subscription_generation uuid NOT NULL DEFAULT gen_random_uuid();

-- Si la columna ya existía nullable, reparar generaciones antes de imponer el contrato.
UPDATE private.admin_push_subscriptions
   SET subscription_generation=gen_random_uuid()
 WHERE subscription_generation IS NULL;
ALTER TABLE private.admin_push_subscriptions
  ALTER COLUMN subscription_generation SET DEFAULT gen_random_uuid(),
  ALTER COLUMN subscription_generation SET NOT NULL;

-- Cada alta/upsert rota la generación; los cambios operativos de updated_at no.
CREATE OR REPLACE FUNCTION public.admin_push_upsert_subscription(
  p_admin_user_id uuid,p_subscription_hash text,p_subscription_envelope jsonb,
  p_encryption_key_version integer,p_expires_at timestamptz DEFAULT NULL
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,public,pg_temp
AS $function$
DECLARE v_id bigint;
BEGIN
  IF p_admin_user_id IS NULL OR p_subscription_hash !~ '^[0-9a-f]{64}$'
     OR p_encryption_key_version IS NULL OR p_encryption_key_version<1
     OR jsonb_typeof(p_subscription_envelope)<>'object'
     OR NOT (p_subscription_envelope ? 'iv' AND p_subscription_envelope ? 'ciphertext') THEN
    RAISE EXCEPTION 'INVALID_PUSH_SUBSCRIPTION';
  END IF;
  INSERT INTO private.admin_push_subscriptions(admin_user_id,subscription_hash,subscription_envelope,encryption_key_version,subscription_generation,expires_at,revoked_at,updated_at)
  VALUES(p_admin_user_id,p_subscription_hash,p_subscription_envelope,p_encryption_key_version,gen_random_uuid(),p_expires_at,NULL,clock_timestamp())
  ON CONFLICT(subscription_hash) DO UPDATE SET
    subscription_envelope=EXCLUDED.subscription_envelope,
    encryption_key_version=EXCLUDED.encryption_key_version,
    subscription_generation=gen_random_uuid(),
    expires_at=EXCLUDED.expires_at,revoked_at=NULL,updated_at=clock_timestamp()
  WHERE private.admin_push_subscriptions.admin_user_id=EXCLUDED.admin_user_id
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RAISE EXCEPTION 'PUSH_SUBSCRIPTION_OWNER_MISMATCH'; END IF;
  RETURN v_id;
END;
$function$;

-- Las filas antiguas aún con lease conservan la protección hasta que expire;
-- sus tokens aleatorios invalidan cualquier worker previo a esta migración.
UPDATE private.admin_push_outbox
   SET lease_token=gen_random_uuid()
 WHERE status='processing' AND lease_until>clock_timestamp() AND lease_token IS NULL;
UPDATE private.admin_push_outbox
   SET lease_token=NULL
 WHERE status<>'processing' AND lease_token IS NOT NULL;

-- Se reemplazan las RPCs sin token para que no quede una ruta de despacho que
-- permita finalizar/reintentar una fila con un lease obsoleto.
DROP FUNCTION public.admin_push_claim_outbox(integer,integer);
DROP FUNCTION public.admin_push_get_delivery_subscription(bigint);
DROP FUNCTION public.admin_push_finish_outbox(bigint);
DROP FUNCTION public.admin_push_retry_outbox(bigint,integer,boolean,text);
DROP FUNCTION public.admin_push_revoke_subscription_by_id(bigint);
DROP FUNCTION IF EXISTS public.admin_push_finish_outbox(bigint,uuid);
DROP FUNCTION IF EXISTS public.admin_push_retry_outbox(bigint,uuid,integer,boolean,text);
DROP FUNCTION IF EXISTS public.admin_push_get_delivery_subscription(bigint,uuid);
DROP FUNCTION IF EXISTS public.admin_push_revoke_subscription_for_lease(bigint,uuid);

CREATE FUNCTION public.admin_push_claim_outbox(p_limit integer DEFAULT 20,p_lease_seconds integer DEFAULT 60)
RETURNS TABLE(id bigint,subscription_id bigint,event_key text,payload jsonb,attempts integer,lease_token uuid,subscription_generation uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,public,auth,pg_temp
AS $function$
DECLARE v_now timestamptz:=clock_timestamp();
BEGIN
  -- IDs no positivos/fuera del rango entero seguro JS y leases processing sin
  -- token no pueden mutarse con certeza por Edge: se limpian sin confiar en su respuesta.
  WITH malformed AS (
    SELECT o.id
      FROM private.admin_push_outbox AS o
     WHERE o.status IN ('pending','retryable','processing')
       AND (o.id<=0 OR o.id>9007199254740991::bigint
         OR o.subscription_id<=0 OR o.subscription_id>9007199254740991::bigint
         OR (o.status='processing' AND o.lease_token IS NULL))
     ORDER BY o.created_at,o.id
     LIMIT least(greatest(coalesce(p_limit,20),1),100)
     FOR UPDATE OF o SKIP LOCKED
  )
  UPDATE private.admin_push_outbox AS o
     SET status='quarantined',payload='{}'::jsonb,lease_until=NULL,lease_token=NULL,
         last_error_code='malformed_claim_row'
    FROM malformed AS m
   WHERE o.id=m.id;

  -- Ocho intentos es terminal aunque el último worker haya muerto con el lease.
  WITH exhausted AS (
    SELECT o.id
      FROM private.admin_push_outbox AS o
     WHERE o.status IN ('pending','retryable','processing') AND o.attempts>=8
       AND (o.status<>'processing' OR o.lease_until IS NULL OR o.lease_until<=v_now)
     ORDER BY o.created_at,o.id
     LIMIT least(greatest(coalesce(p_limit,20),1),100)
     FOR UPDATE OF o SKIP LOCKED
  )
  UPDATE private.admin_push_outbox AS o
     SET status='quarantined',payload='{}'::jsonb,lease_until=NULL,lease_token=NULL,
         last_error_code='attempt_limit_reached'
    FROM exhausted AS e
   WHERE o.id=e.id;
  RETURN QUERY
  WITH candidates AS (
    SELECT o.id,s.subscription_generation
      FROM private.admin_push_outbox AS o
      JOIN private.admin_push_subscriptions AS s ON s.id=o.subscription_id
     WHERE s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at>v_now)
       AND o.status IN ('pending','retryable','processing') AND o.attempts<8
       AND o.available_at<=v_now AND o.expires_at>v_now
       AND (o.status<>'processing' OR o.lease_until IS NULL OR o.lease_until<=v_now)
     ORDER BY o.created_at,o.id
     LIMIT least(greatest(coalesce(p_limit,20),1),100)
     FOR UPDATE OF o SKIP LOCKED
  )
  UPDATE private.admin_push_outbox AS o
     SET status='processing',attempts=o.attempts+1,
         lease_until=clock_timestamp()+make_interval(secs=>least(greatest(coalesce(p_lease_seconds,60),15),300)),
         lease_token=gen_random_uuid()
    FROM candidates AS c
   WHERE o.id=c.id
  RETURNING o.id,o.subscription_id,o.event_key,o.payload,o.attempts,o.lease_token,c.subscription_generation;
END;
$function$;

COMMENT ON FUNCTION public.admin_push_claim_outbox(integer,integer) IS
  'Quarantines stored ids outside the JS safe integer range and processing rows without a lease token. If an Edge invocation receives an unusable claim id/token/generation, it cannot safely mutate that claim; the lease remains until expiry and a later authenticated invocation can reclaim it here. No scheduler is created.';

CREATE FUNCTION public.admin_push_renew_outbox_lease(
  p_id bigint,p_lease_token uuid,p_lease_seconds integer DEFAULT 60
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,public,pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
  UPDATE private.admin_push_outbox
     SET lease_until=clock_timestamp()+make_interval(secs=>least(greatest(coalesce(p_lease_seconds,60),15),300))
   WHERE id=p_id AND status='processing' AND lease_token=p_lease_token
     AND lease_until>clock_timestamp() AND expires_at>clock_timestamp();
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count=1;
END;
$function$;

CREATE FUNCTION public.admin_push_get_delivery_subscription(p_outbox_id bigint,p_lease_token uuid)
RETURNS TABLE(subscription_id bigint,subscription_envelope jsonb,encryption_key_version integer,subscription_generation uuid,delivery_state text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,public,auth,pg_temp
AS $function$
DECLARE
  v_user_id uuid; v_subscription_id bigint; v_subscription_envelope jsonb;
  v_key_version integer; v_subscription_generation uuid;
  v_revoked_at timestamptz; v_expires_at timestamptz;
  v_prior_claim text; v_authorized boolean; v_rows integer;
BEGIN
  SELECT s.admin_user_id,s.id,s.subscription_envelope,s.encryption_key_version,
         s.subscription_generation,s.revoked_at,s.expires_at
    INTO v_user_id,v_subscription_id,v_subscription_envelope,v_key_version,
         v_subscription_generation,v_revoked_at,v_expires_at
    FROM private.admin_push_outbox AS o
    JOIN private.admin_push_subscriptions AS s ON s.id=o.subscription_id
   WHERE o.id=p_outbox_id AND o.status='processing' AND o.lease_token=p_lease_token
     AND o.lease_until>clock_timestamp()
   FOR UPDATE OF o,s;
  IF NOT FOUND OR v_user_id IS NULL THEN RETURN; END IF;
  IF v_revoked_at IS NOT NULL OR (v_expires_at IS NOT NULL AND v_expires_at<=clock_timestamp()) THEN
    UPDATE private.admin_push_outbox
       SET status='quarantined',payload='{}'::jsonb,lease_until=NULL,lease_token=NULL,
           last_error_code='subscription_inactive'
     WHERE id=p_outbox_id AND status='processing' AND lease_token=p_lease_token;
    GET DIAGNOSTICS v_rows=ROW_COUNT;
    IF v_rows=1 THEN
      RETURN QUERY SELECT v_subscription_id,NULL::jsonb,NULL::integer,v_subscription_generation,'quarantined'::text;
    END IF;
    RETURN;
  END IF;

  v_prior_claim:=current_setting('request.jwt.claim.sub',true);
  PERFORM set_config('request.jwt.claim.sub',v_user_id::text,true);
  v_authorized:=coalesce(public.is_store_admin(),false);
  PERFORM set_config('request.jwt.claim.sub',coalesce(v_prior_claim,''),true);
  IF NOT v_authorized THEN
    UPDATE private.admin_push_subscriptions AS s SET revoked_at=clock_timestamp(),updated_at=clock_timestamp()
     WHERE s.admin_user_id=v_user_id AND s.id IN (
       SELECT o.subscription_id FROM private.admin_push_outbox AS o
        WHERE o.id=p_outbox_id AND o.status='processing' AND o.lease_token=p_lease_token
     );
    UPDATE private.admin_push_outbox
       SET status='quarantined',payload='{}'::jsonb,lease_until=NULL,lease_token=NULL,
           last_error_code='admin_no_longer_authorized'
     WHERE id=p_outbox_id AND status='processing' AND lease_token=p_lease_token;
    RETURN QUERY SELECT v_subscription_id,NULL::jsonb,NULL::integer,NULL::uuid,'quarantined'::text;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT s.id,s.subscription_envelope,s.encryption_key_version,s.subscription_generation,'ready'::text
    FROM private.admin_push_outbox AS o
    JOIN private.admin_push_subscriptions AS s ON s.id=o.subscription_id
   WHERE o.id=p_outbox_id AND o.status='processing' AND o.lease_token=p_lease_token
     AND o.lease_until>clock_timestamp() AND s.admin_user_id=v_user_id AND s.revoked_at IS NULL
     AND (s.expires_at IS NULL OR s.expires_at>clock_timestamp());
END;
$function$;

CREATE FUNCTION public.admin_push_finish_outbox(p_id bigint,p_lease_token uuid,p_subscription_generation uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,public,pg_temp
AS $function$
DECLARE v_count integer; v_subscription bigint; v_current_generation uuid;
BEGIN
  SELECT o.subscription_id,s.subscription_generation
    INTO v_subscription,v_current_generation
    FROM private.admin_push_outbox AS o
    JOIN private.admin_push_subscriptions AS s ON s.id=o.subscription_id
   WHERE o.id=p_id AND o.status='processing' AND o.lease_token=p_lease_token
     AND o.lease_until>clock_timestamp() AND o.expires_at>clock_timestamp()
   FOR UPDATE OF o,s;
  IF NOT FOUND OR p_subscription_generation IS NULL
     OR v_current_generation IS DISTINCT FROM p_subscription_generation THEN
    RETURN false;
  END IF;
  UPDATE private.admin_push_outbox
     SET status='accepted',accepted_at=clock_timestamp(),lease_until=NULL,lease_token=NULL,
         payload='{}'::jsonb,last_error_code=NULL
   WHERE id=p_id AND status='processing' AND lease_token=p_lease_token
     AND lease_until>clock_timestamp() AND expires_at>clock_timestamp()
  RETURNING subscription_id INTO v_subscription;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  IF v_count=1 THEN
    UPDATE private.admin_push_subscriptions
       SET last_success_at=clock_timestamp(),failure_count=0,updated_at=clock_timestamp()
     WHERE id=v_subscription AND subscription_generation=p_subscription_generation;
  END IF;
  RETURN v_count=1;
END;
$function$;

CREATE FUNCTION public.admin_push_retry_outbox(
  p_id bigint,p_lease_token uuid,p_subscription_generation uuid,p_delay_seconds integer DEFAULT 60,
  p_quarantine boolean DEFAULT false,p_error_code text DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,public,pg_temp
AS $function$
DECLARE v_count integer; v_subscription bigint; v_status text; v_current_generation uuid;
BEGIN
  SELECT o.subscription_id,s.subscription_generation
    INTO v_subscription,v_current_generation
    FROM private.admin_push_outbox AS o
    JOIN private.admin_push_subscriptions AS s ON s.id=o.subscription_id
   WHERE o.id=p_id AND o.status='processing' AND o.lease_token=p_lease_token
     AND o.lease_until>clock_timestamp()
   FOR UPDATE OF o,s;
  IF NOT FOUND OR p_subscription_generation IS NULL
     OR v_current_generation IS DISTINCT FROM p_subscription_generation THEN
    RETURN NULL;
  END IF;
  UPDATE private.admin_push_outbox AS o
     SET status=CASE WHEN p_quarantine OR o.attempts>=8 OR o.expires_at<=clock_timestamp() THEN 'quarantined' ELSE 'retryable' END,
         available_at=clock_timestamp()+make_interval(secs=>least(greatest(coalesce(p_delay_seconds,60),5),3600)),
         lease_until=NULL,lease_token=NULL,
         payload=CASE WHEN p_quarantine OR o.attempts>=8 OR o.expires_at<=clock_timestamp() THEN '{}'::jsonb ELSE o.payload END,
         last_error_code=left(regexp_replace(coalesce(p_error_code,'push_error'),'[^A-Za-z0-9_.-]','','g'),80)
   WHERE o.id=p_id AND o.status='processing' AND o.lease_token=p_lease_token
     AND o.lease_until>clock_timestamp()
  RETURNING o.subscription_id,o.status INTO v_subscription,v_status;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  IF v_count=1 THEN
    UPDATE private.admin_push_subscriptions
       SET failure_count=failure_count+1,updated_at=clock_timestamp()
     WHERE id=v_subscription AND subscription_generation=p_subscription_generation;
  END IF;
  RETURN CASE WHEN v_count=1 THEN v_status ELSE NULL END;
END;
$function$;

CREATE FUNCTION public.admin_push_revoke_subscription_for_lease(
  p_id bigint,p_lease_token uuid,p_subscription_generation uuid
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,public,pg_temp
AS $function$
DECLARE v_subscription bigint; v_current_generation uuid; v_revoked_at timestamptz; v_count integer;
BEGIN
  SELECT s.id,s.subscription_generation,s.revoked_at INTO v_subscription,v_current_generation,v_revoked_at
    FROM private.admin_push_outbox AS o
    JOIN private.admin_push_subscriptions AS s ON s.id=o.subscription_id
   WHERE o.id=p_id AND o.status='processing' AND o.lease_token=p_lease_token
     AND o.lease_until>clock_timestamp()
   FOR UPDATE OF o,s;
  IF v_subscription IS NULL THEN RETURN 'lease_lost'; END IF;
  IF v_revoked_at IS NOT NULL THEN RETURN 'already_revoked'; END IF;
  IF p_subscription_generation IS NULL OR v_current_generation IS DISTINCT FROM p_subscription_generation THEN
    RETURN 'generation_changed';
  END IF;
  UPDATE private.admin_push_subscriptions
     SET revoked_at=clock_timestamp(),updated_at=clock_timestamp()
     WHERE id=v_subscription AND revoked_at IS NULL AND subscription_generation=p_subscription_generation;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN CASE WHEN v_count=1 THEN 'revoked' ELSE 'generation_changed' END;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_push_claim_outbox(integer,integer),
  public.admin_push_renew_outbox_lease(bigint,uuid,integer),
  public.admin_push_get_delivery_subscription(bigint,uuid),
  public.admin_push_finish_outbox(bigint,uuid,uuid),
  public.admin_push_retry_outbox(bigint,uuid,uuid,integer,boolean,text),
  public.admin_push_revoke_subscription_for_lease(bigint,uuid,uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_push_claim_outbox(integer,integer),
  public.admin_push_renew_outbox_lease(bigint,uuid,integer),
  public.admin_push_get_delivery_subscription(bigint,uuid),
  public.admin_push_finish_outbox(bigint,uuid,uuid),
  public.admin_push_retry_outbox(bigint,uuid,uuid,integer,boolean,text),
  public.admin_push_revoke_subscription_for_lease(bigint,uuid,uuid)
  TO service_role;

COMMENT ON COLUMN private.admin_push_outbox.lease_token IS
  'Per-claim fencing token. All worker renewal and state transitions must match the current token.';
COMMENT ON COLUMN private.admin_push_subscriptions.subscription_generation IS
  'Stable generation for endpoint/key rotation. Changes on subscription upsert only; updated_at changes do not invalidate delivery-generation checks.';
COMMENT ON FUNCTION public.admin_push_retry_outbox(bigint,uuid,uuid,integer,boolean,text) IS
  'retryable retains the generic payload and backoff until another attempt; accepted and quarantined are terminal and clear payload.';
COMMENT ON FUNCTION public.admin_push_renew_outbox_lease(bigint,uuid,integer) IS
  'Renews only a current, unexpired processing lease with its fencing token; stale workers cannot renew or mutate state.';

COMMIT;
