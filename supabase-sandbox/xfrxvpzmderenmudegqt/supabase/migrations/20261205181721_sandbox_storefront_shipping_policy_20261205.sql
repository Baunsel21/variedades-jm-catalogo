-- Sandbox-only storefront shipping policy repair.
-- Keeps the existing singleton/rules source of truth; does not touch orders,
-- reservations, inventory, payments, Wompi, Telegram, or Production.
BEGIN;

DO $preflight$
DECLARE
  v_quote oid := to_regprocedure('public.get_storefront_cart_quote(jsonb,text)');
  v_quote_impl oid := to_regprocedure('public._get_storefront_cart_quote_impl_sandbox_20261203(jsonb,text)');
  v_coupon oid := to_regprocedure('public.get_storefront_cart_quote_with_coupon(jsonb,text,text,text,text)');
  v_settings oid := to_regprocedure('public.get_public_storefront_shipping_settings()');
  v_admin_settings oid := to_regprocedure('public.admin_save_storefront_shipping_settings(bigint,bigint)');
  v_admin_rule oid := to_regprocedure('public.admin_save_storefront_shipping_rule(uuid,text,text,text[],bigint,bigint,integer,boolean)');
  v_coupon_def text;
  v_rule_def text;
  v_coupon_marker text := '-- SIREVYA_SHIPPING_POLICY_COUPON_GUARD';
  v_rule_marker text := '-- SIREVYA_SHIPPING_POLICY_ADMIN_GUARD';
  v_coupon_anchor text := 'v_shipping:=v_rule_cost;';
  v_rule_anchor text := 'v_destinations:=array_append(v_destinations,v_destination);';
BEGIN
  IF to_regclass('public.storefront_shipping_settings') IS NULL
     OR to_regclass('public.storefront_shipping_rules') IS NULL
     OR to_regclass('public.storefront_shipping_rule_destinations') IS NULL
     OR to_regprocedure('public.normalize_storefront_delivery_city(text)') IS NULL
     OR v_quote IS NULL OR v_quote_impl IS NULL OR v_coupon IS NULL OR v_settings IS NULL
     OR v_admin_settings IS NULL OR v_admin_rule IS NULL THEN
    RAISE EXCEPTION 'Sandbox storefront shipping prerequisites are missing; migration cancelled before changes.';
  END IF;

  IF (SELECT atttypid FROM pg_attribute WHERE attrelid='public.storefront_shipping_settings'::regclass AND attname='id' AND attnum>0 AND NOT attisdropped) IS DISTINCT FROM 'smallint'::regtype
     OR (SELECT atttypid FROM pg_attribute WHERE attrelid='public.storefront_shipping_settings'::regclass AND attname='national_shipping_cost' AND attnum>0 AND NOT attisdropped) IS DISTINCT FROM 'bigint'::regtype
     OR (SELECT atttypid FROM pg_attribute WHERE attrelid='public.storefront_shipping_settings'::regclass AND attname='free_shipping_threshold' AND attnum>0 AND NOT attisdropped) IS DISTINCT FROM 'bigint'::regtype
     OR (SELECT atttypid FROM pg_attribute WHERE attrelid='public.storefront_shipping_rules'::regclass AND attname='shipping_cost' AND attnum>0 AND NOT attisdropped) IS DISTINCT FROM 'bigint'::regtype
     OR (SELECT atttypid FROM pg_attribute WHERE attrelid='public.storefront_shipping_rules'::regclass AND attname='free_shipping_threshold' AND attnum>0 AND NOT attisdropped) IS DISTINCT FROM 'bigint'::regtype
     OR (SELECT atttypid FROM pg_attribute WHERE attrelid='public.storefront_shipping_rule_destinations'::regclass AND attname='destination_key' AND attnum>0 AND NOT attisdropped) IS DISTINCT FROM 'text'::regtype THEN
    RAISE EXCEPTION 'Sandbox storefront shipping schema is incompatible; migration cancelled before changes.';
  END IF;

  IF (SELECT count(*) FROM public.storefront_shipping_settings WHERE id=1) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'Sandbox storefront shipping singleton id=1 is missing; migration cancelled before changes.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p WHERE p.oid=v_quote AND p.prorettype='jsonb'::regtype AND p.prosecdef
      AND p.pronargdefaults=1 AND p.proconfig @> ARRAY['search_path=public, pg_temp']::text[]
      AND pg_get_userbyid(p.proowner)='postgres'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_proc p WHERE p.oid=v_quote_impl AND p.prorettype='jsonb'::regtype AND p.prosecdef
      AND p.pronargdefaults=1 AND p.proconfig @> ARRAY['search_path=public, pg_temp']::text[]
      AND pg_get_userbyid(p.proowner)='postgres'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_proc p WHERE p.oid=v_coupon AND p.prorettype='jsonb'::regtype AND p.prosecdef
      AND p.proconfig @> ARRAY['search_path=pg_catalog, public, pg_temp']::text[]
      AND pg_get_userbyid(p.proowner)='postgres'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_proc p WHERE p.oid=v_settings AND p.prorettype='jsonb'::regtype AND p.prosecdef
      AND p.proconfig @> ARRAY['search_path=public, pg_temp']::text[]
      AND pg_get_userbyid(p.proowner)='postgres'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_proc p WHERE p.oid=v_admin_settings AND p.prorettype='jsonb'::regtype AND p.prosecdef
      AND p.proconfig @> ARRAY['search_path=public, pg_temp']::text[]
      AND pg_get_userbyid(p.proowner)='postgres'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_proc p WHERE p.oid=v_admin_rule AND p.prorettype='jsonb'::regtype AND p.prosecdef
      AND p.proconfig @> ARRAY['search_path=public, pg_temp']::text[]
      AND pg_get_userbyid(p.proowner)='postgres'
  ) THEN
    RAISE EXCEPTION 'Sandbox storefront shipping RPC security/owner/search_path contract is incompatible; migration cancelled before changes.';
  END IF;

  IF has_function_privilege('anon',v_quote,'EXECUTE') IS DISTINCT FROM true
     OR has_function_privilege('authenticated',v_quote,'EXECUTE') IS DISTINCT FROM true
     OR has_function_privilege('service_role',v_quote,'EXECUTE') IS DISTINCT FROM true
     OR has_function_privilege('anon',v_coupon,'EXECUTE') IS DISTINCT FROM true
     OR has_function_privilege('authenticated',v_coupon,'EXECUTE') IS DISTINCT FROM true
     OR has_function_privilege('service_role',v_coupon,'EXECUTE') IS DISTINCT FROM true
     OR has_function_privilege('anon',v_settings,'EXECUTE') IS DISTINCT FROM true
     OR has_function_privilege('authenticated',v_settings,'EXECUTE') IS DISTINCT FROM true
     OR has_function_privilege('service_role',v_settings,'EXECUTE') IS DISTINCT FROM true
     OR has_function_privilege('anon',v_admin_settings,'EXECUTE') IS DISTINCT FROM false
     OR has_function_privilege('authenticated',v_admin_settings,'EXECUTE') IS DISTINCT FROM true
     OR has_function_privilege('service_role',v_admin_settings,'EXECUTE') IS DISTINCT FROM false
     OR has_function_privilege('anon',v_admin_rule,'EXECUTE') IS DISTINCT FROM false
     OR has_function_privilege('authenticated',v_admin_rule,'EXECUTE') IS DISTINCT FROM true
     OR has_function_privilege('service_role',v_admin_rule,'EXECUTE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Sandbox storefront shipping RPC grants differ from the reviewed contract; migration cancelled before changes.';
  END IF;

  v_coupon_def:=pg_get_functiondef(v_coupon);
  v_rule_def:=pg_get_functiondef(v_admin_rule);
  IF position(v_coupon_marker IN v_coupon_def)=0
     AND (length(v_coupon_def)-length(replace(v_coupon_def,v_coupon_anchor,'')))<>length(v_coupon_anchor) THEN
    RAISE EXCEPTION 'Sandbox coupon quote implementation has changed; rate validation anchor is not unique.';
  END IF;
  IF position(v_rule_marker IN v_rule_def)=0
     AND (length(v_rule_def)-length(replace(v_rule_def,v_rule_anchor,'')))<>length(v_rule_anchor) THEN
    RAISE EXCEPTION 'Sandbox admin shipping rule implementation has changed; destination validation anchor is not unique.';
  END IF;
END;
$preflight$;

-- Restore only invalid/missing values to the already-published initial defaults
-- in the existing admin UI/migration: COP 15,000 general tariff and COP 130,000 threshold.
-- Any valid custom value is preserved. This updates only the settings singleton.
UPDATE public.storefront_shipping_settings
   SET national_shipping_cost=CASE WHEN national_shipping_cost IS NULL OR national_shipping_cost<=0 THEN 15000 ELSE national_shipping_cost END,
       free_shipping_threshold=CASE WHEN free_shipping_threshold IS NULL OR free_shipping_threshold<=0 THEN 130000 ELSE free_shipping_threshold END,
       updated_at=now()
 WHERE id=1 AND (national_shipping_cost IS NULL OR national_shipping_cost<=0 OR free_shipping_threshold IS NULL OR free_shipping_threshold<=0);

-- Cali is free regardless of cart total or a legacy city-rule override.
CREATE OR REPLACE FUNCTION public.get_public_storefront_shipping_settings()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
DECLARE
  v_row public.storefront_shipping_settings%ROWTYPE;
  v_rules jsonb;
BEGIN
  SELECT * INTO v_row FROM public.storefront_shipping_settings WHERE id=1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'message','La configuración de envíos no está disponible.');
  END IF;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id',active_rules.id,
      'scope',active_rules.scope,
      'name',active_rules.name,
      'priority',active_rules.priority,
      'shipping_cost',active_rules.shipping_cost,
      'free_shipping_threshold',active_rules.free_shipping_threshold,
      'destinations',active_rules.destinations
    ) ORDER BY CASE WHEN active_rules.scope='city' THEN 0 ELSE 1 END,
                     active_rules.priority DESC,active_rules.id
  ),'[]'::jsonb)
  INTO v_rules
  FROM (
    SELECT r.id,r.scope,r.name,r.priority,r.shipping_cost,r.free_shipping_threshold,
           coalesce(array_agg(d.destination ORDER BY d.destination_key),ARRAY[]::text[]) AS destinations
      FROM public.storefront_shipping_rules AS r
      LEFT JOIN public.storefront_shipping_rule_destinations AS d ON d.rule_id=r.id
     WHERE r.enabled=true
     GROUP BY r.id,r.scope,r.name,r.priority,r.shipping_cost,r.free_shipping_threshold
     ORDER BY CASE WHEN r.scope='city' THEN 0 ELSE 1 END,r.priority DESC,r.id
     LIMIT 500
  ) AS active_rules;

  RETURN jsonb_build_object(
    'success',true,
    'national_shipping_cost',v_row.national_shipping_cost,
    'free_shipping_threshold',v_row.free_shipping_threshold,
    'free_shipping_in_cali',true,
    'destination_rules',v_rules,
    'updated_at',v_row.updated_at
  );
END
$function$;
REVOKE ALL ON FUNCTION public.get_public_storefront_shipping_settings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_storefront_shipping_settings() TO anon,authenticated,service_role;

-- One global threshold applies to all non-Cali destinations; city rules replace
-- only the tariff. Missing/zero rates below the threshold fail closed.
CREATE OR REPLACE FUNCTION public.get_storefront_cart_quote(
  p_items jsonb,
  p_city text DEFAULT ''::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
DECLARE
  v_normalized_city text;
  v_city_key text;
  v_quote jsonb;
  v_subtotal numeric;
  v_fee numeric;
  v_global_threshold bigint;
  v_shipping numeric;
BEGIN
  v_normalized_city:=public.normalize_storefront_delivery_city(p_city);
  IF coalesce(v_normalized_city,'')='' THEN
    RETURN jsonb_build_object('success',false,'code','SHIPPING_CITY_REQUIRED','message','Selecciona tu ciudad para calcular el envío correctamente.');
  END IF;

  v_quote:=public._get_storefront_cart_quote_impl_sandbox_20261203(p_items,p_city);
  IF coalesce((v_quote->>'success')::boolean,false) IS DISTINCT FROM true THEN
    RETURN v_quote;
  END IF;
  IF v_quote->>'discounted_subtotal' IS NULL OR v_quote->>'shipping_rule_cost' IS NULL THEN
    RETURN jsonb_build_object('success',false,'code','SHIPPING_UNAVAILABLE','message','La cotización de ciudad/zona está incompleta y no se puede confirmar.');
  END IF;
  v_subtotal:=round((v_quote->>'discounted_subtotal')::numeric,0);
  v_fee:=round((v_quote->>'shipping_rule_cost')::numeric,0);
  v_city_key:=CASE WHEN lower(v_normalized_city) IN ('cali','santiago de cali','cali valle del cauca') THEN 'cali' ELSE lower(v_normalized_city) END;

  IF v_city_key='cali' THEN
    RETURN v_quote||jsonb_build_object(
      'shipping',0,'total',v_subtotal,'destination_status','cali_free',
      'shipping_rule_id',NULL,'shipping_rule_scope',NULL,
      'shipping_rule_name','Envío gratis en Cali','shipping_rule_cost',0,
      'shipping_rule_threshold',NULL
    );
  END IF;

  SELECT s.free_shipping_threshold INTO v_global_threshold
    FROM public.storefront_shipping_settings AS s WHERE s.id=1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','SHIPPING_UNAVAILABLE','message','La configuración de envíos no está disponible.');
  END IF;

  IF v_global_threshold IS NOT NULL AND v_global_threshold>0 AND v_subtotal>=v_global_threshold THEN
    v_shipping:=0;
  ELSIF v_fee IS NULL OR v_fee<=0 THEN
    RETURN jsonb_build_object(
      'success',false,'code','SHIPPING_RATE_MISSING',
      'message','Falta configurar una tarifa de envío válida para '||coalesce(v_quote->>'normalized_city',p_city,'tu ciudad')||'. No se puede confirmar el pedido hasta registrar una tarifa mayor que $0.'
    );
  ELSE
    v_shipping:=v_fee;
  END IF;

  RETURN v_quote||jsonb_build_object(
    'shipping',v_shipping,'total',v_subtotal+v_shipping,
    'shipping_rule_threshold',v_global_threshold
  );
EXCEPTION
  WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RETURN jsonb_build_object('success',false,'code','QUOTE_INVALID','message','El carrito o la ciudad contienen un valor no válido.');
END
$function$;
REVOKE ALL ON FUNCTION public.get_storefront_cart_quote(jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote(jsonb,text) TO anon,authenticated,service_role;

-- Preserve the existing coupon RPC OID/body and inject only its missing-rate
-- guard. This also covers a coupon that moves the discounted subtotal below the
-- global threshold after the base quote had qualified for free shipping.
DO $patch_coupon_quote$
DECLARE
  v_oid oid:=to_regprocedure('public.get_storefront_cart_quote_with_coupon(jsonb,text,text,text,text)');
  v_def text;
  v_anchor text:='v_shipping:=v_rule_cost;';
  v_marker text:='-- SIREVYA_SHIPPING_POLICY_COUPON_GUARD';
  v_insert text:=E'-- SIREVYA_SHIPPING_POLICY_COUPON_GUARD\n    IF v_rule_cost IS NULL OR v_rule_cost<=0 THEN\n      RETURN jsonb_build_object(\n        ''success'',false,''code'',''SHIPPING_RATE_MISSING'',\n        ''message'',''Falta configurar una tarifa de envío válida para ''||coalesce(v_normalized_city,p_city,''tu ciudad'')||''. No se puede confirmar el pedido hasta registrar una tarifa mayor que $0.''\n      );\n    END IF;\n    v_shipping:=v_rule_cost;';
BEGIN
  v_def:=pg_get_functiondef(v_oid);
  IF position(v_marker IN v_def)=0 THEN
    IF (length(v_def)-length(replace(v_def,v_anchor,'')))<>length(v_anchor) THEN
      RAISE EXCEPTION 'Sandbox coupon quote changed while applying the missing-rate guard.';
    END IF;
    v_def:=replace(v_def,v_anchor,v_insert);
    EXECUTE v_def;
  END IF;
END;
$patch_coupon_quote$;

-- Stop administrators from saving a zero general tariff. The old row was
-- corrected above from the existing documented COP 15,000 Sandbox default.
CREATE OR REPLACE FUNCTION public.admin_save_storefront_shipping_settings(
  p_national_shipping_cost bigint,
  p_free_shipping_threshold bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
BEGIN
  IF coalesce(public.is_store_admin(),false) IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('success',false,'message','No tienes autorización para modificar los envíos.');
  END IF;
  IF p_national_shipping_cost IS NULL OR p_national_shipping_cost<1 OR p_national_shipping_cost>5000000 THEN
    RETURN jsonb_build_object('success',false,'message','La tarifa general debe estar entre $1 y $5.000.000; $0 indica una tarifa pendiente.');
  END IF;
  IF p_free_shipping_threshold IS NULL OR p_free_shipping_threshold<1 OR p_free_shipping_threshold>50000000 THEN
    RETURN jsonb_build_object('success',false,'message','El umbral global debe estar entre $1 y $50.000.000.');
  END IF;
  INSERT INTO public.storefront_shipping_settings(id,national_shipping_cost,free_shipping_threshold,updated_at,updated_by)
  VALUES (1,p_national_shipping_cost,p_free_shipping_threshold,now(),auth.uid())
  ON CONFLICT (id) DO UPDATE SET
    national_shipping_cost=EXCLUDED.national_shipping_cost,
    free_shipping_threshold=EXCLUDED.free_shipping_threshold,
    updated_at=EXCLUDED.updated_at,
    updated_by=EXCLUDED.updated_by;
  RETURN public.get_public_storefront_shipping_settings()||jsonb_build_object('message','Configuración de envíos guardada.');
END
$function$;

-- City/zone rules carry a destination tariff only. The one global threshold is
-- configured in the general shipping panel and applies consistently everywhere.
DO $patch_shipping_rule_admin$
DECLARE
  v_oid oid:=to_regprocedure('public.admin_save_storefront_shipping_rule(uuid,text,text,text[],bigint,bigint,integer,boolean)');
  v_def text;
  v_anchor text:='v_destinations:=array_append(v_destinations,v_destination);';
  v_marker text:='-- SIREVYA_SHIPPING_POLICY_ADMIN_GUARD';
  v_insert text:=E'v_destinations:=array_append(v_destinations,v_destination);\n  -- SIREVYA_SHIPPING_POLICY_ADMIN_GUARD\n  IF p_free_shipping_threshold IS NOT NULL THEN\n    RAISE EXCEPTION ''El umbral de envío gratis es general y se configura en Tarifas de envío; no lo dupliques por ciudad/zona.'' USING ERRCODE=''22023'';\n  END IF;\n  IF coalesce(p_enabled,false) THEN\n    IF ''cali''=ANY(v_keys) THEN\n      IF cardinality(v_keys)<>1 THEN\n        RAISE EXCEPTION ''Cali debe tener una regla de Ciudad exclusiva; no la combines con tarifas de otros destinos.'' USING ERRCODE=''22023'';\n      END IF;\n      IF p_shipping_cost<>0 THEN\n        RAISE EXCEPTION ''Cali siempre tiene envío gratis; configura su regla con $0 o elimínala.'' USING ERRCODE=''22023'';\n      END IF;\n    ELSIF p_shipping_cost<=0 THEN\n      RAISE EXCEPTION ''Una regla activa fuera de Cali requiere una tarifa mayor que $0.'' USING ERRCODE=''22023'';\n    END IF;\n  END IF;';
BEGIN
  v_def:=pg_get_functiondef(v_oid);
  IF position(v_marker IN v_def)=0 THEN
    IF (length(v_def)-length(replace(v_def,v_anchor,'')))<>length(v_anchor) THEN
      RAISE EXCEPTION 'Sandbox admin shipping rule changed while applying the tariff/threshold guard.';
    END IF;
    v_def:=replace(v_def,v_anchor,v_insert);
    EXECUTE v_def;
  END IF;
END;
$patch_shipping_rule_admin$;

COMMIT;