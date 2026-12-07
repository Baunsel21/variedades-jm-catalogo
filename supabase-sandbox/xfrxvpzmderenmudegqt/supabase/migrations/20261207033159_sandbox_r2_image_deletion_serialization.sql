BEGIN;

-- Preflight is intentionally first: if any reference surface differs, abort before DDL.
DO $preflight$
DECLARE
  req record;
BEGIN
  IF pg_catalog.to_regprocedure('auth.uid()') IS NULL THEN
    RAISE EXCEPTION 'R2 deletion guard preflight: auth.uid() is missing';
  END IF;
  IF pg_catalog.to_regprocedure('public.is_store_admin()') IS NULL THEN
    RAISE EXCEPTION 'R2 deletion guard preflight: public.is_store_admin() is missing';
  END IF;
  IF (SELECT p.prorettype FROM pg_catalog.pg_proc AS p WHERE p.oid=pg_catalog.to_regprocedure('auth.uid()')) <> 'uuid'::regtype THEN
    RAISE EXCEPTION 'R2 deletion guard preflight: auth.uid() must return uuid';
  END IF;
  IF (SELECT p.prorettype FROM pg_catalog.pg_proc AS p WHERE p.oid=pg_catalog.to_regprocedure('public.is_store_admin()')) <> 'boolean'::regtype THEN
    RAISE EXCEPTION 'R2 deletion guard preflight: public.is_store_admin() must return boolean';
  END IF;

  FOR req IN
    SELECT * FROM (VALUES
      ('products','image_url','text'),
      ('products','size_guide_image','text'),
      ('products','variants','jsonb'),
      ('product_images','image_path','text'),
      ('orders','items','jsonb'),
      ('web_orders','items','jsonb'),
      ('web_order_tracking','tracking_url','text'),
      ('store_settings','homepage_config','jsonb'),
      ('storefront_promotion_settings','button_url','text'),
      ('storefront_promotion_settings','floating_buttons_config','jsonb'),
      ('admin_history_actions','metadata','jsonb'),
      ('sales','archived_at','timestamp with time zone'),
      ('sirevya_telegram_outbox','payload','jsonb')
    ) AS expected(table_name,column_name,data_type)
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM information_schema.columns AS c
      WHERE c.table_schema='public'
        AND c.table_name=req.table_name
        AND c.column_name=req.column_name
        AND c.data_type=req.data_type
    ) THEN
      RAISE EXCEPTION 'R2 deletion guard preflight: expected public.%.% type % is missing or incompatible',
        req.table_name, req.column_name, req.data_type;
    END IF;
  END LOOP;
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS n ON n.oid=c.relnamespace
    WHERE c.relkind IN ('r','p','v','m')
      AND n.nspname NOT IN ('pg_catalog','information_schema','auth','storage','realtime','vault','extensions','sirevya_private')
      AND n.nspname NOT LIKE 'pg_toast%'
      AND c.relname ~* '(order.*archiv|archiv.*order)'
  ) THEN
    RAISE EXCEPTION 'R2 deletion guard preflight: an unregistered order archive surface exists';
  END IF;

  IF pg_catalog.to_regclass('sirevya_private.r2_reference_serialization') IS NOT NULL THEN
    FOR req IN
      SELECT * FROM (VALUES
        ('r2_reference_serialization','singleton_id','smallint'),
        ('r2_reference_serialization','generation','bigint')
      ) AS expected(table_name,column_name,data_type)
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns AS c
        WHERE c.table_schema='sirevya_private' AND c.table_name=req.table_name
          AND c.column_name=req.column_name AND c.data_type=req.data_type
      ) THEN
        RAISE EXCEPTION 'R2 deletion guard preflight: private %.% type % is missing or incompatible',
          req.table_name,req.column_name,req.data_type;
      END IF;
    END LOOP;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_constraint AS c
      WHERE c.conrelid=pg_catalog.to_regclass('sirevya_private.r2_reference_serialization')
        AND c.contype='p' AND pg_catalog.pg_get_constraintdef(c.oid)='PRIMARY KEY (singleton_id)'
    ) OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_constraint AS c
      WHERE c.conrelid=pg_catalog.to_regclass('sirevya_private.r2_reference_serialization')
        AND c.contype='c' AND pg_catalog.pg_get_constraintdef(c.oid) ~ 'singleton_id = 1'
    ) THEN
      RAISE EXCEPTION 'R2 deletion guard preflight: serialization table key/check contract is incompatible';
    END IF;
  END IF;

  IF pg_catalog.to_regclass('sirevya_private.r2_product_image_state') IS NOT NULL THEN
    FOR req IN
      SELECT * FROM (VALUES
        ('object_key','text'),('state','text'),('operation_token','uuid'),('lease_until','timestamp with time zone'),
        ('content_sha256','text'),('last_error_code','text'),('created_at','timestamp with time zone'),
        ('updated_at','timestamp with time zone'),('deleted_at','timestamp with time zone')
      ) AS expected(column_name,data_type)
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns AS c
        WHERE c.table_schema='sirevya_private' AND c.table_name='r2_product_image_state'
          AND c.column_name=req.column_name AND c.data_type=req.data_type
      ) THEN
        RAISE EXCEPTION 'R2 deletion guard preflight: private product image state column %.% type % is missing or incompatible',
          'r2_product_image_state',req.column_name,req.data_type;
      END IF;
    END LOOP;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_constraint AS c
      WHERE c.conrelid=pg_catalog.to_regclass('sirevya_private.r2_product_image_state')
        AND c.contype='p' AND pg_catalog.pg_get_constraintdef(c.oid)='PRIMARY KEY (object_key)'
    ) OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_constraint AS c
      WHERE c.conrelid=pg_catalog.to_regclass('sirevya_private.r2_product_image_state')
        AND c.contype='c' AND pg_catalog.pg_get_constraintdef(c.oid) ~ 'state = ANY'
    ) THEN
      RAISE EXCEPTION 'R2 deletion guard preflight: product image state key/check contract is incompatible';
    END IF;
  END IF;
END;
$preflight$;

CREATE SCHEMA IF NOT EXISTS sirevya_private;
REVOKE ALL ON SCHEMA sirevya_private FROM PUBLIC;
REVOKE ALL ON SCHEMA sirevya_private FROM anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS sirevya_private.r2_reference_serialization (
  singleton_id smallint PRIMARY KEY CHECK (singleton_id = 1),
  generation bigint NOT NULL DEFAULT 0
);
INSERT INTO sirevya_private.r2_reference_serialization(singleton_id,generation)
VALUES (1,0)
ON CONFLICT (singleton_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS sirevya_private.r2_product_image_state (
  object_key text PRIMARY KEY,
  state text NOT NULL CHECK (state IN ('uploading','available','upload_failed','deleting','delete_failed','deleted')),
  operation_token uuid,
  lease_until timestamptz,
  content_sha256 text,
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  deleted_at timestamptz
);

ALTER TABLE sirevya_private.r2_reference_serialization ENABLE ROW LEVEL SECURITY;
ALTER TABLE sirevya_private.r2_reference_serialization FORCE ROW LEVEL SECURITY;
ALTER TABLE sirevya_private.r2_product_image_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE sirevya_private.r2_product_image_state FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE sirevya_private.r2_reference_serialization FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE sirevya_private.r2_product_image_state FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION sirevya_private.r2_product_key_is_valid(p_object_key text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO pg_catalog, sirevya_private, pg_temp
AS $function$
  SELECT COALESCE(p_object_key ~* '^products/[A-Za-z0-9_-]{1,80}/(gallery|variants|size-guide)/[A-Za-z0-9_-]{1,120}\.(webp|jpe?g|png|gif|avif)$', false)
$function$;

CREATE OR REPLACE FUNCTION sirevya_private.r2_normalize_reference_document(p_document text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO pg_catalog, sirevya_private, pg_temp
AS $function$
DECLARE
  v_document text := pg_catalog.lower(COALESCE(p_document,''));
  i integer;
BEGIN
  -- Decode repeatedly encoded URL separators before matching an object key.
  FOR i IN 1..5 LOOP
    v_document := pg_catalog.replace(v_document,'%2f','/');
    v_document := pg_catalog.replace(v_document,'%5c','/');
    v_document := pg_catalog.replace(v_document,'%25','%');
  END LOOP;
  RETURN v_document;
END;
$function$;

CREATE OR REPLACE FUNCTION sirevya_private.r2_document_contains_key(p_document text, p_object_key text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO pg_catalog, sirevya_private, pg_temp
AS $function$
  SELECT COALESCE(pg_catalog.strpos(
    sirevya_private.r2_normalize_reference_document(p_document),
    sirevya_private.r2_normalize_reference_document(p_object_key)) > 0, false)
$function$;

CREATE OR REPLACE FUNCTION sirevya_private.r2_serialize_reference_writes()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, public, sirevya_private, pg_temp
AS $function$
BEGIN
  UPDATE sirevya_private.r2_reference_serialization
     SET generation = generation + 1
   WHERE singleton_id = 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'R2 reference serialization row is missing'
      USING ERRCODE='55000';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION sirevya_private.r2_product_image_is_referenced(p_object_key text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, public, sirevya_private, pg_temp
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.products AS p
    WHERE sirevya_private.r2_document_contains_key(p.image_url,p_object_key)
       OR sirevya_private.r2_document_contains_key(p.size_guide_image,p_object_key)
       OR sirevya_private.r2_document_contains_key(p.variants::text,p_object_key)
  ) THEN RETURN true; END IF;

  IF EXISTS (
    SELECT 1 FROM public.product_images AS g
    WHERE sirevya_private.r2_document_contains_key(g.image_path,p_object_key)
  ) THEN RETURN true; END IF;

  -- Includes every current Wompi and COD order snapshot; no payment-method filter is used.
  IF EXISTS (
    SELECT 1 FROM public.orders AS o
    WHERE sirevya_private.r2_document_contains_key(o.items::text,p_object_key)
  ) THEN RETURN true; END IF;
  IF EXISTS (
    SELECT 1 FROM public.web_orders AS o
    WHERE sirevya_private.r2_document_contains_key(o.items::text,p_object_key)
  ) THEN RETURN true; END IF;

  -- Generic archive/history payloads, persisted homepage content, and public promotion links.
  IF EXISTS (
    SELECT 1 FROM public.admin_history_actions AS h
    WHERE sirevya_private.r2_document_contains_key(h.metadata::text,p_object_key)
  ) THEN RETURN true; END IF;
  IF EXISTS (
    SELECT 1 FROM public.store_settings AS s
    WHERE sirevya_private.r2_document_contains_key(s.homepage_config::text,p_object_key)
  ) THEN RETURN true; END IF;
  IF EXISTS (
    SELECT 1 FROM public.storefront_promotion_settings AS s
    WHERE sirevya_private.r2_document_contains_key(s.button_url,p_object_key)
       OR sirevya_private.r2_document_contains_key(s.floating_buttons_config::text,p_object_key)
  ) THEN RETURN true; END IF;
  IF EXISTS (
    SELECT 1 FROM public.web_order_tracking AS t
    WHERE sirevya_private.r2_document_contains_key(t.tracking_url,p_object_key)
  ) THEN RETURN true; END IF;

  -- Read the Telegram outbox payload; its own write trigger participates in the same serialization.
  IF EXISTS (
    SELECT 1 FROM public.sirevya_telegram_outbox AS t
    WHERE sirevya_private.r2_document_contains_key(t.payload::text,p_object_key)
  ) THEN RETURN true; END IF;

  -- Sales archives retain product identifiers/names, not image columns; scan their row text defensively.
  IF EXISTS (
    SELECT 1 FROM public.sales AS s
    WHERE sirevya_private.r2_document_contains_key(pg_catalog.to_jsonb(s)::text,p_object_key)
  ) THEN RETURN true; END IF;

  RETURN false;
END;
$function$;

CREATE OR REPLACE FUNCTION sirevya_private.r2_has_unregistered_order_archive_surface()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO pg_catalog, public, sirevya_private, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS n ON n.oid=c.relnamespace
    WHERE c.relkind IN ('r','p','v','m')
      AND n.nspname NOT IN ('pg_catalog','information_schema','auth','storage','realtime','vault','extensions','sirevya_private')
      AND n.nspname NOT LIKE 'pg_toast%'
      AND c.relname ~* '(order.*archiv|archiv.*order)'
  )
$function$;

CREATE OR REPLACE FUNCTION sirevya_private.guard_r2_image_reference()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, public, sirevya_private, pg_temp
AS $function$
DECLARE
  v_document text;
  v_blocked_key text;
BEGIN
  v_document := pg_catalog.to_jsonb(NEW)::text;
  -- Normalize encoded separators before deciding whether this row carries an R2 product path.
  IF pg_catalog.strpos(sirevya_private.r2_normalize_reference_document(v_document),'products/') = 0 THEN
    RETURN NEW;
  END IF;

  PERFORM sirevya_private.r2_serialize_reference_writes();

  SELECT s.object_key
    INTO v_blocked_key
    FROM sirevya_private.r2_product_image_state AS s
   WHERE s.state IN ('uploading','upload_failed','deleting','delete_failed','deleted')
     AND sirevya_private.r2_document_contains_key(v_document,s.object_key)
   ORDER BY s.object_key
   LIMIT 1;

  IF v_blocked_key IS NOT NULL THEN
    RAISE EXCEPTION 'R2 image key is not referenceable: %',v_blocked_key
      USING ERRCODE='23514', CONSTRAINT='r2_image_reference_state_guard';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sirevya_begin_r2_product_image_upload(
  p_object_key text,
  p_operation_token uuid,
  p_sha256 text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, public, sirevya_private, pg_temp
AS $function$
DECLARE
  v_state text;
  v_lease_until timestamptz;
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.is_store_admin(),false) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'R2 image write requires an authenticated store admin'
      USING ERRCODE='42501';
  END IF;
  IF NOT sirevya_private.r2_product_key_is_valid(p_object_key)
     OR p_operation_token IS NULL
     OR p_sha256 IS NULL
     OR p_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid R2 image upload claim'
      USING ERRCODE='22023';
  END IF;

  PERFORM sirevya_private.r2_serialize_reference_writes();
  SELECT s.state,s.lease_until INTO v_state,v_lease_until
    FROM sirevya_private.r2_product_image_state AS s
   WHERE s.object_key=p_object_key
   FOR UPDATE;

  IF v_state IN ('deleting','delete_failed','deleted') THEN
    RETURN jsonb_build_object('claimed',false,'verification_complete',true,'reason','tombstoned');
  END IF;
  IF v_state='uploading' AND v_lease_until > clock_timestamp() THEN
    RETURN jsonb_build_object('claimed',false,'verification_complete',true,'reason','upload_in_progress');
  END IF;

  INSERT INTO sirevya_private.r2_product_image_state(
    object_key,state,operation_token,lease_until,content_sha256,last_error_code,deleted_at,updated_at
  ) VALUES (
    p_object_key,'uploading',p_operation_token,clock_timestamp()+interval '15 minutes',p_sha256,NULL,NULL,clock_timestamp()
  )
  ON CONFLICT (object_key) DO UPDATE
    SET state='uploading',
        operation_token=EXCLUDED.operation_token,
        lease_until=EXCLUDED.lease_until,
        content_sha256=EXCLUDED.content_sha256,
        last_error_code=NULL,
        deleted_at=NULL,
        updated_at=clock_timestamp();

  RETURN jsonb_build_object('claimed',true,'verification_complete',true,'state','uploading');
END;
$function$;

CREATE OR REPLACE FUNCTION public.sirevya_finish_r2_product_image_upload(
  p_object_key text,
  p_operation_token uuid,
  p_available boolean,
  p_observed_sha256 text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, public, sirevya_private, pg_temp
AS $function$
DECLARE
  v_updated integer;
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.is_store_admin(),false) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'R2 image write requires an authenticated store admin'
      USING ERRCODE='42501';
  END IF;
  IF NOT sirevya_private.r2_product_key_is_valid(p_object_key)
     OR p_operation_token IS NULL
     OR (p_observed_sha256 IS NOT NULL AND p_observed_sha256 !~ '^[0-9a-f]{64}$') THEN
    RAISE EXCEPTION 'Invalid R2 image upload completion'
      USING ERRCODE='22023';
  END IF;

  PERFORM sirevya_private.r2_serialize_reference_writes();
  UPDATE sirevya_private.r2_product_image_state
     SET state=CASE WHEN p_available THEN 'available' ELSE 'upload_failed' END,
         operation_token=NULL,
         lease_until=NULL,
         content_sha256=COALESCE(p_observed_sha256,content_sha256),
         last_error_code=CASE WHEN p_available THEN NULL ELSE 'R2_UPLOAD_NOT_CONFIRMED' END,
         updated_at=clock_timestamp()
   WHERE object_key=p_object_key AND state='uploading' AND operation_token=p_operation_token;
  GET DIAGNOSTICS v_updated=ROW_COUNT;
  RETURN jsonb_build_object('completed',v_updated=1,'verification_complete',true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.sirevya_claim_r2_product_image_deletion(
  p_object_key text,
  p_operation_token uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, public, sirevya_private, pg_temp
AS $function$
DECLARE
  v_state text;
  v_lease_until timestamptz;
  v_referenced boolean;
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.is_store_admin(),false) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'R2 image deletion requires an authenticated store admin'
      USING ERRCODE='42501';
  END IF;
  IF NOT sirevya_private.r2_product_key_is_valid(p_object_key) OR p_operation_token IS NULL THEN
    RAISE EXCEPTION 'Invalid R2 image deletion claim'
      USING ERRCODE='22023';
  END IF;

  PERFORM sirevya_private.r2_serialize_reference_writes();

  IF sirevya_private.r2_has_unregistered_order_archive_surface() THEN
    RETURN jsonb_build_object('claimed',false,'verification_complete',false,'reason','UNREGISTERED_ORDER_ARCHIVE_SURFACE');
  END IF;

  SELECT s.state,s.lease_until INTO v_state,v_lease_until
    FROM sirevya_private.r2_product_image_state AS s
   WHERE s.object_key=p_object_key
   FOR UPDATE;

  IF v_state='deleted' THEN
    RETURN jsonb_build_object('claimed',false,'verification_complete',true,'reason','already_deleted');
  END IF;
  IF v_state='uploading' THEN
    RETURN jsonb_build_object('claimed',false,'verification_complete',true,'reason','upload_in_progress');
  END IF;
  IF v_state='upload_failed' THEN
    -- A retried create-only PUT must reconcile this key before any deletion can be claimed.
    RETURN jsonb_build_object('claimed',false,'verification_complete',false,'reason','upload_outcome_unknown');
  END IF;
  IF v_state='deleting' AND v_lease_until > clock_timestamp() THEN
    RETURN jsonb_build_object('claimed',false,'verification_complete',true,'reason','delete_in_progress');
  END IF;

  -- A single failed/missing source query raises and rolls back; the Worker must not delete on RPC error.
  v_referenced := sirevya_private.r2_product_image_is_referenced(p_object_key);
  IF v_referenced THEN
    RETURN jsonb_build_object('claimed',false,'verification_complete',true,'reason','referenced');
  END IF;

  INSERT INTO sirevya_private.r2_product_image_state(
    object_key,state,operation_token,lease_until,content_sha256,last_error_code,deleted_at,updated_at
  ) VALUES (
    p_object_key,'deleting',p_operation_token,clock_timestamp()+interval '2 minutes',NULL,NULL,NULL,clock_timestamp()
  )
  ON CONFLICT (object_key) DO UPDATE
    SET state='deleting',
        operation_token=EXCLUDED.operation_token,
        lease_until=EXCLUDED.lease_until,
        last_error_code=NULL,
        deleted_at=NULL,
        updated_at=clock_timestamp();

  RETURN jsonb_build_object('claimed',true,'verification_complete',true,'state','deleting');
END;
$function$;

CREATE OR REPLACE FUNCTION public.sirevya_finish_r2_product_image_deletion(
  p_object_key text,
  p_operation_token uuid,
  p_deleted boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, public, sirevya_private, pg_temp
AS $function$
DECLARE
  v_updated integer;
BEGIN
  IF auth.uid() IS NULL OR COALESCE(public.is_store_admin(),false) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'R2 image deletion requires an authenticated store admin'
      USING ERRCODE='42501';
  END IF;
  IF NOT sirevya_private.r2_product_key_is_valid(p_object_key) OR p_operation_token IS NULL THEN
    RAISE EXCEPTION 'Invalid R2 image deletion completion'
      USING ERRCODE='22023';
  END IF;

  PERFORM sirevya_private.r2_serialize_reference_writes();
  UPDATE sirevya_private.r2_product_image_state
     SET state=CASE WHEN p_deleted THEN 'deleted' ELSE 'delete_failed' END,
         operation_token=NULL,
         lease_until=NULL,
         deleted_at=CASE WHEN p_deleted THEN clock_timestamp() ELSE NULL END,
         last_error_code=CASE WHEN p_deleted THEN NULL ELSE 'R2_DELETE_NOT_CONFIRMED' END,
         updated_at=clock_timestamp()
   WHERE object_key=p_object_key AND state='deleting' AND operation_token=p_operation_token;
  GET DIAGNOSTICS v_updated=ROW_COUNT;
  RETURN jsonb_build_object('completed',v_updated=1,'verification_complete',true);
END;
$function$;

-- Triggers cover direct references, Wompi/COD snapshots, archive/history metadata,
-- persisted homepage/promotion images, tracking URLs, sales archive rows and Telegram outbox payloads.
DROP TRIGGER IF EXISTS sirevya_r2_guard_products_images ON public.products;
CREATE TRIGGER sirevya_r2_guard_products_images
BEFORE INSERT OR UPDATE OF image_url,size_guide_image,variants ON public.products
FOR EACH ROW EXECUTE FUNCTION sirevya_private.guard_r2_image_reference();

DROP TRIGGER IF EXISTS sirevya_r2_guard_product_images ON public.product_images;
CREATE TRIGGER sirevya_r2_guard_product_images
BEFORE INSERT OR UPDATE OF image_path ON public.product_images
FOR EACH ROW EXECUTE FUNCTION sirevya_private.guard_r2_image_reference();

DROP TRIGGER IF EXISTS sirevya_r2_guard_orders_items ON public.orders;
CREATE TRIGGER sirevya_r2_guard_orders_items
BEFORE INSERT OR UPDATE OF items ON public.orders
FOR EACH ROW EXECUTE FUNCTION sirevya_private.guard_r2_image_reference();

DROP TRIGGER IF EXISTS sirevya_r2_guard_web_orders_items ON public.web_orders;
CREATE TRIGGER sirevya_r2_guard_web_orders_items
BEFORE INSERT OR UPDATE OF items ON public.web_orders
FOR EACH ROW EXECUTE FUNCTION sirevya_private.guard_r2_image_reference();

DROP TRIGGER IF EXISTS sirevya_r2_guard_archive_metadata ON public.admin_history_actions;
CREATE TRIGGER sirevya_r2_guard_archive_metadata
BEFORE INSERT OR UPDATE OF metadata ON public.admin_history_actions
FOR EACH ROW EXECUTE FUNCTION sirevya_private.guard_r2_image_reference();

DROP TRIGGER IF EXISTS sirevya_r2_guard_homepage_config ON public.store_settings;
CREATE TRIGGER sirevya_r2_guard_homepage_config
BEFORE INSERT OR UPDATE OF homepage_config ON public.store_settings
FOR EACH ROW EXECUTE FUNCTION sirevya_private.guard_r2_image_reference();

DROP TRIGGER IF EXISTS sirevya_r2_guard_promotion_config ON public.storefront_promotion_settings;
CREATE TRIGGER sirevya_r2_guard_promotion_config
BEFORE INSERT OR UPDATE OF button_url,floating_buttons_config ON public.storefront_promotion_settings
FOR EACH ROW EXECUTE FUNCTION sirevya_private.guard_r2_image_reference();

DROP TRIGGER IF EXISTS sirevya_r2_guard_tracking_url ON public.web_order_tracking;
CREATE TRIGGER sirevya_r2_guard_tracking_url
BEFORE INSERT OR UPDATE OF tracking_url ON public.web_order_tracking
FOR EACH ROW EXECUTE FUNCTION sirevya_private.guard_r2_image_reference();

DROP TRIGGER IF EXISTS sirevya_r2_guard_sales_archive ON public.sales;
CREATE TRIGGER sirevya_r2_guard_sales_archive
BEFORE INSERT OR UPDATE ON public.sales
FOR EACH ROW EXECUTE FUNCTION sirevya_private.guard_r2_image_reference();

DROP TRIGGER IF EXISTS sirevya_r2_guard_telegram_outbox ON public.sirevya_telegram_outbox;
CREATE TRIGGER sirevya_r2_guard_telegram_outbox
BEFORE INSERT OR UPDATE OF payload ON public.sirevya_telegram_outbox
FOR EACH ROW EXECUTE FUNCTION sirevya_private.guard_r2_image_reference();

DO $trigger_assertions$
DECLARE
  required_trigger record;
BEGIN
  FOR required_trigger IN
    SELECT * FROM (VALUES
      ('sirevya_r2_guard_products_images','public.products'::regclass),
      ('sirevya_r2_guard_product_images','public.product_images'::regclass),
      ('sirevya_r2_guard_orders_items','public.orders'::regclass),
      ('sirevya_r2_guard_web_orders_items','public.web_orders'::regclass),
      ('sirevya_r2_guard_archive_metadata','public.admin_history_actions'::regclass),
      ('sirevya_r2_guard_homepage_config','public.store_settings'::regclass),
      ('sirevya_r2_guard_promotion_config','public.storefront_promotion_settings'::regclass),
      ('sirevya_r2_guard_tracking_url','public.web_order_tracking'::regclass),
      ('sirevya_r2_guard_sales_archive','public.sales'::regclass),
      ('sirevya_r2_guard_telegram_outbox','public.sirevya_telegram_outbox'::regclass)
    ) AS expected(trigger_name,relation_id)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger AS t
      WHERE t.tgname=required_trigger.trigger_name
        AND t.tgrelid=required_trigger.relation_id
        AND NOT t.tgisinternal AND t.tgenabled IN ('O','A')
    ) THEN
      RAISE EXCEPTION 'R2 deletion guard postflight: trigger % on % is missing or disabled',
        required_trigger.trigger_name,required_trigger.relation_id;
    END IF;
  END LOOP;
END;
$trigger_assertions$;

ALTER FUNCTION sirevya_private.r2_product_key_is_valid(text) OWNER TO postgres;
ALTER FUNCTION sirevya_private.r2_document_contains_key(text,text) OWNER TO postgres;
ALTER FUNCTION sirevya_private.r2_normalize_reference_document(text) OWNER TO postgres;
ALTER FUNCTION sirevya_private.r2_serialize_reference_writes() OWNER TO postgres;
ALTER FUNCTION sirevya_private.r2_product_image_is_referenced(text) OWNER TO postgres;
ALTER FUNCTION sirevya_private.r2_has_unregistered_order_archive_surface() OWNER TO postgres;
ALTER FUNCTION sirevya_private.guard_r2_image_reference() OWNER TO postgres;
ALTER FUNCTION public.sirevya_begin_r2_product_image_upload(text,uuid,text) OWNER TO postgres;
ALTER FUNCTION public.sirevya_finish_r2_product_image_upload(text,uuid,boolean,text) OWNER TO postgres;
ALTER FUNCTION public.sirevya_claim_r2_product_image_deletion(text,uuid) OWNER TO postgres;
ALTER FUNCTION public.sirevya_finish_r2_product_image_deletion(text,uuid,boolean) OWNER TO postgres;

REVOKE ALL ON FUNCTION sirevya_private.r2_product_key_is_valid(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION sirevya_private.r2_normalize_reference_document(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION sirevya_private.r2_document_contains_key(text,text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION sirevya_private.r2_serialize_reference_writes() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION sirevya_private.r2_product_image_is_referenced(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION sirevya_private.r2_has_unregistered_order_archive_surface() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION sirevya_private.guard_r2_image_reference() FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.sirevya_begin_r2_product_image_upload(text,uuid,text) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.sirevya_finish_r2_product_image_upload(text,uuid,boolean,text) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.sirevya_claim_r2_product_image_deletion(text,uuid) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.sirevya_finish_r2_product_image_deletion(text,uuid,boolean) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.sirevya_begin_r2_product_image_upload(text,uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sirevya_finish_r2_product_image_upload(text,uuid,boolean,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sirevya_claim_r2_product_image_deletion(text,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sirevya_finish_r2_product_image_deletion(text,uuid,boolean) TO authenticated;

COMMENT ON TABLE sirevya_private.r2_product_image_state IS
  'Sandbox R2 object operation state. Tombstoned keys are never reusable; accessed only by SECURITY DEFINER RPCs.';
COMMENT ON FUNCTION public.sirevya_begin_r2_product_image_upload(text,uuid,text) IS
  'Claims an authenticated product-image upload for 15 minutes. A retry after expiry must use a fresh operation token; reference writes and deletion remain blocked while state is uploading.';
COMMENT ON FUNCTION public.sirevya_claim_r2_product_image_deletion(text,uuid) IS
  'Claims deletion only after complete reference scan under the shared DB serialization row; refuses unresolved upload_failed state. Worker must not call R2 DELETE unless claimed=true and verification_complete=true.';

COMMIT;
