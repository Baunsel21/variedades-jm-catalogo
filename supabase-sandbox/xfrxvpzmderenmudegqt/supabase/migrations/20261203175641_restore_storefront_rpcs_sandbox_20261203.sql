-- Restauración aislada de contratos RPC usados por el storefront y el panel Sandbox.
-- No modifica pedidos, pagos, reservas, inventario ni ajustes existentes de contraentrega.
-- Requiere las tablas base ya instaladas por la línea base del proyecto Sandbox.

DO $preflight$
BEGIN
  IF to_regclass('public.store_settings') IS NULL
     OR to_regclass('public.products') IS NULL
     OR to_regclass('public.storefront_cod_settings') IS NULL
     OR to_regclass('public.storefront_product_combos') IS NULL
     OR to_regprocedure('public.get_public_catalog()') IS NULL
     OR to_regprocedure('public.sirevya_normalize_combo_category(text)') IS NULL THEN
    RAISE EXCEPTION 'Faltan tablas o funciones base del storefront Sandbox; migración cancelada.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.store_settings WHERE id=1 AND admin_user_id IS NOT NULL) THEN
    RAISE EXCEPTION 'No existe el administrador singleton configurado en Sandbox; migración cancelada.';
  END IF;
END;
$preflight$;

-- Base aislada para el popup estacional y los tres botones flotantes del catálogo.
-- La fila inicial mantiene ambas campañas apagadas hasta que el administrador las active.
CREATE TABLE IF NOT EXISTS public.storefront_promotion_settings (
  id smallint NOT NULL DEFAULT 1 PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT false,
  style text NOT NULL DEFAULT 'halloween',
  eyebrow text NOT NULL DEFAULT 'TEMPORADA DE HALLOWEEN',
  title text NOT NULL DEFAULT '¡Halloween con estilo!',
  message text NOT NULL DEFAULT 'Descubre novedades y elige tus favoritos para esta temporada.',
  button_label text NOT NULL DEFAULT 'Ver catálogo',
  button_url text NOT NULL DEFAULT '#catalogo',
  background_color text NOT NULL DEFAULT '#21132f',
  accent_color text NOT NULL DEFAULT '#ff914d',
  text_color text NOT NULL DEFAULT '#ffffff',
  popup_size text NOT NULL DEFAULT 'small',
  popup_shape text NOT NULL DEFAULT 'rounded',
  popup_position text NOT NULL DEFAULT 'center',
  animation_style text NOT NULL DEFAULT 'falling',
  animate boolean NOT NULL DEFAULT true,
  delay_ms integer NOT NULL DEFAULT 1600,
  visible_duration_ms integer NOT NULL DEFAULT 3000,
  display_frequency text NOT NULL DEFAULT 'once_per_session',
  start_at timestamptz,
  end_at timestamptz,
  floating_buttons_config jsonb NOT NULL DEFAULT '{"enabled":false,"interval_seconds":20,"visible_seconds":3,"campaign_version":0,"buttons":[{"key":"best_selling","label":"Más vendido","icon":"👑","background_color":"#fff8e7","text_color":"#5d4012","accent_color":"#c6a15b","appearance":"gold","target_category":"","sort_order":1,"enabled":true},{"key":"trending","label":"Tendencia","icon":"🔥","background_color":"#fff8e7","text_color":"#5d4012","accent_color":"#c6a15b","appearance":"gold","target_category":"","sort_order":2,"enabled":true},{"key":"top_product","label":"Producto Top","icon":"⭐","background_color":"#fff8e7","text_color":"#5d4012","accent_color":"#c6a15b","appearance":"gold","target_category":"","sort_order":3,"enabled":true}]}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT storefront_promotion_settings_id_check CHECK (id=1),
  CONSTRAINT storefront_promotion_settings_style_check CHECK (style IN ('halloween','elegant','romantic','festive')),
  CONSTRAINT storefront_promotion_settings_size_check CHECK (popup_size IN ('micro','tiny','small','medium','large')),
  CONSTRAINT storefront_promotion_settings_shape_check CHECK (popup_shape IN ('rounded','circle')),
  CONSTRAINT storefront_promotion_settings_position_check CHECK (popup_position IN ('center','bottom-right','bottom-center')),
  CONSTRAINT storefront_promotion_settings_animation_check CHECK (animation_style IN ('falling','sparkle','none')),
  CONSTRAINT storefront_promotion_settings_delay_check CHECK (delay_ms IN (0,800,1600,3000,5000)),
  CONSTRAINT storefront_promotion_settings_duration_check CHECK (visible_duration_ms IN (0,3000,5000,8000,10000)),
  CONSTRAINT storefront_promotion_settings_frequency_check CHECK (display_frequency IN ('once_per_session','every_page_load')),
  CONSTRAINT storefront_promotion_settings_dates_check CHECK (start_at IS NULL OR end_at IS NULL OR start_at<end_at)
);
ALTER TABLE public.storefront_promotion_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.storefront_promotion_settings FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.storefront_promotion_settings TO service_role;
INSERT INTO public.storefront_promotion_settings(id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- La lectura de atributos usa el catálogo público ya instalado, que resta stock reservado
-- y variantes disponibles con la misma lógica que el checkout; no duplica el cálculo.
CREATE OR REPLACE FUNCTION public.get_public_product_commercial_attributes()
RETURNS TABLE(
  id uuid,is_featured boolean,is_new boolean,promo_price numeric,
  promo_starts_at timestamptz,promo_ends_at timestamptz,last_units_threshold integer,
  available_stock integer,available_variants jsonb,stock_reliable boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
  SELECT c.id,false,false,NULL::numeric,NULL::timestamptz,NULL::timestamptz,3,
         greatest(0,coalesce(c.quantity,0))::integer,
         CASE WHEN jsonb_typeof(c.variants)='array' AND jsonb_array_length(c.variants)>0 THEN (
           SELECT jsonb_agg(
             jsonb_build_object(
               'color',coalesce(v.value->>'color',''),
               'size',coalesce(v.value->>'size',''),
               'available_stock',greatest(0,coalesce((v.value->>'stock')::integer,0))
             ) ORDER BY v.ordinality
           )
           FROM jsonb_array_elements(c.variants) WITH ORDINALITY AS v(value,ordinality)
         ) ELSE NULL::jsonb END,
         true
  FROM public.get_public_catalog() AS c;
$function$;
REVOKE ALL ON FUNCTION public.get_public_product_commercial_attributes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_product_commercial_attributes() TO anon,authenticated,service_role;

-- El Sandbox no tiene una tabla pública de orden; se devuelve un orden estable
-- derivado de las categorías de productos, coincidente con el fallback del storefront.
CREATE OR REPLACE FUNCTION public.get_public_category_order()
RETURNS TABLE(name text,sort_order integer)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
  SELECT q.name,row_number() OVER (ORDER BY lower(q.name),q.name)::integer
  FROM (
    SELECT DISTINCT btrim(p.category)::text AS name
    FROM public.products AS p
    WHERE p.user_id=(SELECT s.admin_user_id FROM public.store_settings AS s WHERE s.id=1)
      AND nullif(btrim(p.category),'') IS NOT NULL
    LIMIT 1000
  ) AS q
  ORDER BY lower(q.name),q.name;
$function$;
REVOKE ALL ON FUNCTION public.get_public_category_order() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_category_order() TO anon,authenticated,service_role;

-- Contraentrega: lectura pública de solo dos campos; las escrituras quedan ligadas
-- al usuario administrador del singleton y a un conjunto de ciudades permitido.
CREATE OR REPLACE FUNCTION public.get_public_storefront_cod_settings()
RETURNS TABLE(enabled boolean,allowed_cities text[])
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
  SELECT c.enabled,coalesce(c.allowed_cities,'{}'::text[])
  FROM public.storefront_cod_settings AS c
  WHERE c.id=1
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public.get_public_storefront_cod_settings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_storefront_cod_settings() TO anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.admin_get_storefront_cod_settings()
RETURNS TABLE(enabled boolean,allowed_cities text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public','auth','pg_temp'
AS $function$
DECLARE v_admin uuid;
BEGIN
  SELECT s.admin_user_id INTO v_admin FROM public.store_settings AS s WHERE s.id=1;
  IF auth.uid() IS NULL OR v_admin IS NULL OR auth.uid() IS DISTINCT FROM v_admin THEN
    RAISE EXCEPTION 'Se requiere una sesión de administración autorizada.' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT c.enabled,coalesce(c.allowed_cities,'{}'::text[])
    FROM public.storefront_cod_settings AS c WHERE c.id=1 LIMIT 1;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_get_storefront_cod_settings() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_get_storefront_cod_settings() TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.admin_save_storefront_cod_settings(p_enabled boolean,p_allowed_cities text[])
RETURNS TABLE(enabled boolean,allowed_cities text[])
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public','auth','pg_temp'
AS $function$
DECLARE
  v_admin uuid;
  v_cities text[]:='{}'::text[];
  v_input text;
  v_city text;
BEGIN
  SELECT s.admin_user_id INTO v_admin FROM public.store_settings AS s WHERE s.id=1;
  IF auth.uid() IS NULL OR v_admin IS NULL OR auth.uid() IS DISTINCT FROM v_admin THEN
    RAISE EXCEPTION 'Se requiere una sesión de administración autorizada.' USING ERRCODE='42501';
  END IF;
  IF p_enabled IS NULL OR p_allowed_cities IS NULL OR cardinality(p_allowed_cities)>13 THEN
    RAISE EXCEPTION 'La configuración de contraentrega no es válida.' USING ERRCODE='22023';
  END IF;
  IF p_enabled THEN
    FOREACH v_input IN ARRAY p_allowed_cities LOOP
      CASE lower(btrim(v_input))
        WHEN 'cali' THEN v_city:='Cali';
        WHEN 'bogotá' THEN v_city:='Bogotá';
        WHEN 'medellín' THEN v_city:='Medellín';
        WHEN 'barranquilla' THEN v_city:='Barranquilla';
        WHEN 'cartagena' THEN v_city:='Cartagena';
        WHEN 'bucaramanga' THEN v_city:='Bucaramanga';
        WHEN 'pereira' THEN v_city:='Pereira';
        WHEN 'armenia' THEN v_city:='Armenia';
        WHEN 'manizales' THEN v_city:='Manizales';
        WHEN 'cúcuta' THEN v_city:='Cúcuta';
        WHEN 'pasto' THEN v_city:='Pasto';
        WHEN '__other__' THEN v_city:='__other__';
        WHEN '*' THEN v_city:='*';
        ELSE RAISE EXCEPTION 'Ciudad no permitida para contraentrega: %',left(coalesce(v_input,''),80) USING ERRCODE='22023';
      END CASE;
      IF NOT v_city=ANY(v_cities) THEN v_cities:=array_append(v_cities,v_city); END IF;
    END LOOP;
    IF cardinality(v_cities)=0 THEN RAISE EXCEPTION 'Selecciona al menos una ciudad habilitada.' USING ERRCODE='22023'; END IF;
    IF '*'=ANY(v_cities) AND cardinality(v_cities)<>1 THEN RAISE EXCEPTION '“Todas las ciudades” no se puede combinar con ciudades individuales.' USING ERRCODE='22023'; END IF;
  END IF;
  UPDATE public.storefront_cod_settings AS c
     SET enabled=p_enabled,allowed_cities=v_cities,updated_at=now(),updated_by=auth.uid()
   WHERE c.id=1;
  IF NOT FOUND THEN RAISE EXCEPTION 'No existe la fila singleton de contraentrega.' USING ERRCODE='P0002'; END IF;
  RETURN QUERY SELECT c.enabled,c.allowed_cities FROM public.storefront_cod_settings AS c WHERE c.id=1;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_save_storefront_cod_settings(boolean,text[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_save_storefront_cod_settings(boolean,text[]) TO authenticated,service_role;

-- Datos de combos del catálogo; el RPC público solo expone campañas vigentes
-- cuyos productos/categorías siguen perteneciendo a la tienda.
CREATE OR REPLACE FUNCTION public.get_public_storefront_product_combos_v2()
RETURNS TABLE(
  id uuid,rule_type text,product_a_id uuid,product_b_id uuid,category_a text,category_b text,
  title text,message text,button_label text,display_location text,display_category text,
  start_at timestamptz,end_at timestamptz,discount_type text,discount_value numeric,
  combo_price numeric,created_at timestamptz,priority integer,time_zone text
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
  SELECT c.id,c.rule_type::text,c.product_a_id,c.product_b_id,c.category_a,c.category_b,
         c.title::text,c.message::text,c.button_label::text,c.display_location,c.display_category,
         c.start_at,c.end_at,c.discount_type,c.discount_value,c.combo_price,c.created_at,c.priority,c.time_zone
  FROM public.storefront_product_combos AS c
  WHERE c.enabled=true
    AND (c.start_at IS NULL OR c.start_at<=now())
    AND (c.end_at IS NULL OR c.end_at>now())
    AND (
      (c.rule_type='product_pair'
       AND EXISTS (SELECT 1 FROM public.products p WHERE p.id=c.product_a_id AND p.user_id=(SELECT s.admin_user_id FROM public.store_settings s WHERE s.id=1))
       AND EXISTS (SELECT 1 FROM public.products p WHERE p.id=c.product_b_id AND p.user_id=(SELECT s.admin_user_id FROM public.store_settings s WHERE s.id=1)))
      OR
      (c.rule_type='category_pair'
       AND EXISTS (SELECT 1 FROM public.products p WHERE p.user_id=(SELECT s.admin_user_id FROM public.store_settings s WHERE s.id=1) AND public.sirevya_normalize_combo_category(p.category)=public.sirevya_normalize_combo_category(c.category_a))
       AND EXISTS (SELECT 1 FROM public.products p WHERE p.user_id=(SELECT s.admin_user_id FROM public.store_settings s WHERE s.id=1) AND public.sirevya_normalize_combo_category(p.category)=public.sirevya_normalize_combo_category(c.category_b)))
    )
  ORDER BY c.priority DESC,c.created_at ASC,c.id ASC;
$function$;
REVOKE ALL ON FUNCTION public.get_public_storefront_product_combos_v2() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_storefront_product_combos_v2() TO anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.admin_list_storefront_product_combos_v2()
RETURNS TABLE(
  id uuid,rule_type text,product_a_id uuid,product_b_id uuid,product_a_name text,product_b_name text,
  category_a text,category_b text,title text,message text,button_label text,enabled boolean,
  start_at timestamptz,end_at timestamptz,updated_at timestamptz,discount_type text,
  discount_value numeric,combo_price numeric,created_at timestamptz,display_location text,
  display_category text,priority integer,time_zone text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public','auth','pg_temp'
AS $function$
DECLARE v_admin uuid;
BEGIN
  SELECT s.admin_user_id INTO v_admin FROM public.store_settings AS s WHERE s.id=1;
  IF auth.uid() IS NULL OR v_admin IS NULL OR auth.uid() IS DISTINCT FROM v_admin THEN
    RAISE EXCEPTION 'Este usuario no está autorizado para consultar promociones.' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
  SELECT c.id,c.rule_type::text,c.product_a_id,c.product_b_id,pa.name::text,pb.name::text,
         c.category_a,c.category_b,c.title::text,c.message::text,c.button_label::text,c.enabled,
         c.start_at,c.end_at,c.updated_at,c.discount_type::text,c.discount_value,c.combo_price,
         c.created_at,c.display_location,c.display_category,c.priority,c.time_zone
  FROM public.storefront_product_combos AS c
  LEFT JOIN public.products AS pa ON pa.id=c.product_a_id
  LEFT JOIN public.products AS pb ON pb.id=c.product_b_id
  ORDER BY c.priority DESC,c.start_at NULLS LAST,c.created_at ASC,c.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_list_storefront_product_combos_v2() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_list_storefront_product_combos_v2() TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.admin_save_storefront_product_combo_v2(
  p_combo_id uuid,p_rule_type text,p_product_a_id uuid,p_product_b_id uuid,
  p_category_a text,p_category_b text,p_title text,p_message text,p_button_label text,
  p_enabled boolean,p_start_at timestamptz,p_end_at timestamptz,p_discount_type text,
  p_discount_value numeric,p_combo_price numeric,p_display_location text,p_display_category text,
  p_priority integer,p_time_zone text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public','auth','pg_temp'
AS $function$
DECLARE
  v_admin uuid;v_id uuid;v_enabled boolean;v_rule text;v_a uuid;v_b uuid;v_ca text;v_cb text;
  v_discount_type text;v_discount_value numeric;v_combo_price numeric;v_display text;v_display_category text;
BEGIN
  SELECT s.admin_user_id INTO v_admin FROM public.store_settings AS s WHERE s.id=1;
  IF auth.uid() IS NULL OR v_admin IS NULL OR auth.uid() IS DISTINCT FROM v_admin THEN
    RAISE EXCEPTION 'Se requiere una sesión de administración autorizada.' USING ERRCODE='42501';
  END IF;
  IF p_rule_type NOT IN ('product_pair','category_pair') OR p_enabled IS NULL
     OR p_discount_type NOT IN ('none','percent','fixed_amount','combo_price')
     OR p_display_location NOT IN ('home','category','both')
     OR p_priority IS NULL OR p_priority NOT BETWEEN 0 AND 1000
     OR p_time_zone IS DISTINCT FROM 'America/Bogota'
     OR p_start_at IS NOT NULL AND p_end_at IS NOT NULL AND p_start_at>=p_end_at THEN
    RAISE EXCEPTION 'La configuración de la promoción no es válida.' USING ERRCODE='22023';
  END IF;
  IF nullif(btrim(p_title),'') IS NULL OR length(btrim(p_title))>90
     OR nullif(btrim(p_message),'') IS NULL OR length(btrim(p_message))>240
     OR nullif(btrim(p_button_label),'') IS NULL OR length(btrim(p_button_label))>32 THEN
    RAISE EXCEPTION 'Completa los textos de la promoción y respeta sus longitudes máximas.' USING ERRCODE='22023';
  END IF;
  v_rule:=p_rule_type;v_a:=p_product_a_id;v_b:=p_product_b_id;v_ca:=nullif(btrim(p_category_a),'');v_cb:=nullif(btrim(p_category_b),'');
  IF v_rule='product_pair' THEN
    IF v_a IS NULL OR v_b IS NULL OR v_a=v_b
       OR NOT EXISTS(SELECT 1 FROM public.products p WHERE p.id=v_a AND p.user_id=v_admin)
       OR NOT EXISTS(SELECT 1 FROM public.products p WHERE p.id=v_b AND p.user_id=v_admin) THEN
      RAISE EXCEPTION 'Selecciona dos productos distintos que pertenezcan a la tienda.' USING ERRCODE='22023';
    END IF;
    v_ca:=NULL;v_cb:=NULL;
  ELSE
    IF v_ca IS NULL OR v_cb IS NULL OR public.sirevya_normalize_combo_category(v_ca)=public.sirevya_normalize_combo_category(v_cb)
       OR NOT EXISTS(SELECT 1 FROM public.products p WHERE p.user_id=v_admin AND public.sirevya_normalize_combo_category(p.category)=public.sirevya_normalize_combo_category(v_ca))
       OR NOT EXISTS(SELECT 1 FROM public.products p WHERE p.user_id=v_admin AND public.sirevya_normalize_combo_category(p.category)=public.sirevya_normalize_combo_category(v_cb)) THEN
      RAISE EXCEPTION 'Selecciona dos categorías distintas con productos vigentes.' USING ERRCODE='22023';
    END IF;
    v_a:=NULL;v_b:=NULL;
  END IF;
  v_discount_type:=p_discount_type;
  v_discount_value:=coalesce(p_discount_value,0);
  v_combo_price:=p_combo_price;
  IF v_discount_type='none' THEN v_discount_value:=0;v_combo_price:=NULL;
  ELSIF v_discount_type='percent' THEN
    IF v_discount_value<=0 OR v_discount_value>100 THEN RAISE EXCEPTION 'El porcentaje debe ser mayor que 0 y no superar 100.' USING ERRCODE='22023'; END IF;
    v_combo_price:=NULL;
  ELSIF v_discount_type='fixed_amount' THEN
    IF v_discount_value<=0 THEN RAISE EXCEPTION 'El descuento fijo debe ser mayor que cero.' USING ERRCODE='22023'; END IF;
    v_combo_price:=NULL;
  ELSIF v_discount_type='combo_price' THEN
    IF v_combo_price IS NULL OR v_combo_price<0 THEN RAISE EXCEPTION 'El precio del combo no puede ser negativo ni vacío.' USING ERRCODE='22023'; END IF;
    v_discount_value:=0;
  END IF;
  v_display:=p_display_location;v_display_category=nullif(btrim(p_display_category),'');
  IF v_display='home' THEN v_display_category:=NULL;
  ELSIF v_display_category IS NULL OR length(v_display_category)>80 OR NOT EXISTS(
    SELECT 1 FROM public.products p WHERE p.user_id=v_admin AND p.category=v_display_category
  ) THEN RAISE EXCEPTION 'La categoría de visualización debe existir en los productos actuales.' USING ERRCODE='22023';
  END IF;
  IF p_combo_id IS NULL THEN
    INSERT INTO public.storefront_product_combos(
      rule_type,product_a_id,product_b_id,category_a,category_b,title,message,button_label,enabled,
      start_at,end_at,discount_type,discount_value,combo_price,display_location,display_category,
      priority,time_zone,updated_at,updated_by
    ) VALUES(
      v_rule,v_a,v_b,v_ca,v_cb,btrim(p_title),btrim(p_message),btrim(p_button_label),p_enabled,
      p_start_at,p_end_at,v_discount_type,v_discount_value,v_combo_price,v_display,v_display_category,
      p_priority,p_time_zone,now(),auth.uid()
    ) RETURNING id,enabled INTO v_id,v_enabled;
  ELSE
    UPDATE public.storefront_product_combos AS c SET
      rule_type=v_rule,product_a_id=v_a,product_b_id=v_b,category_a=v_ca,category_b=v_cb,
      title=btrim(p_title),message=btrim(p_message),button_label=btrim(p_button_label),enabled=p_enabled,
      start_at=p_start_at,end_at=p_end_at,discount_type=v_discount_type,discount_value=v_discount_value,
      combo_price=v_combo_price,display_location=v_display,display_category=v_display_category,
      priority=p_priority,time_zone=p_time_zone,updated_at=now(),updated_by=auth.uid()
    WHERE c.id=p_combo_id RETURNING c.id,c.enabled INTO v_id,v_enabled;
    IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró la promoción que se intentaba editar.' USING ERRCODE='P0002'; END IF;
  END IF;
  RETURN jsonb_build_object('id',v_id,'enabled',v_enabled,'priority',p_priority,'time_zone',p_time_zone);
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_save_storefront_product_combo_v2(uuid,text,uuid,uuid,text,text,text,text,text,boolean,timestamptz,timestamptz,text,numeric,numeric,text,text,integer,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_save_storefront_product_combo_v2(uuid,text,uuid,uuid,text,text,text,text,text,boolean,timestamptz,timestamptz,text,numeric,numeric,text,text,integer,text) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.admin_delete_storefront_product_combo(p_combo_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public','auth','pg_temp'
AS $function$
DECLARE v_admin uuid;
BEGIN
  SELECT s.admin_user_id INTO v_admin FROM public.store_settings AS s WHERE s.id=1;
  IF auth.uid() IS NULL OR v_admin IS NULL OR auth.uid() IS DISTINCT FROM v_admin THEN
    RAISE EXCEPTION 'Se requiere una sesión de administración autorizada.' USING ERRCODE='42501';
  END IF;
  IF p_combo_id IS NULL THEN RAISE EXCEPTION 'Identificador de promoción requerido.' USING ERRCODE='22023'; END IF;
  DELETE FROM public.storefront_product_combos WHERE id=p_combo_id;
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_delete_storefront_product_combo(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_storefront_product_combo(uuid) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.get_public_storefront_promotion()
RETURNS TABLE(
  enabled boolean,style text,eyebrow text,title text,message text,button_label text,button_url text,
  background_color text,accent_color text,text_color text,popup_size text,popup_shape text,
  popup_position text,animation_style text,animate boolean,delay_ms integer,visible_duration_ms integer,
  display_frequency text,start_at timestamptz,end_at timestamptz,updated_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
  SELECT p.enabled,p.style,p.eyebrow,p.title,p.message,p.button_label,p.button_url,
         p.background_color,p.accent_color,p.text_color,p.popup_size,p.popup_shape,
         p.popup_position,p.animation_style,p.animate,p.delay_ms,p.visible_duration_ms,
         p.display_frequency,p.start_at,p.end_at,p.updated_at
  FROM public.storefront_promotion_settings AS p WHERE p.id=1 LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public.get_public_storefront_promotion() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_storefront_promotion() TO anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.set_public_storefront_promotion(
  p_enabled boolean,p_style text,p_eyebrow text,p_title text,p_message text,p_button_label text,
  p_button_url text,p_background_color text,p_accent_color text,p_text_color text,p_popup_size text,
  p_popup_shape text,p_popup_position text,p_animation_style text,p_animate boolean,p_delay_ms integer,
  p_visible_duration_ms integer,p_start_at timestamptz,p_end_at timestamptz,p_display_frequency text
)
RETURNS TABLE(
  enabled boolean,style text,eyebrow text,title text,message text,button_label text,button_url text,
  background_color text,accent_color text,text_color text,popup_size text,popup_shape text,
  popup_position text,animation_style text,animate boolean,delay_ms integer,visible_duration_ms integer,
  display_frequency text,start_at timestamptz,end_at timestamptz,updated_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public','auth','pg_temp'
AS $function$
DECLARE v_admin uuid;
BEGIN
  SELECT s.admin_user_id INTO v_admin FROM public.store_settings AS s WHERE s.id=1;
  IF auth.uid() IS NULL OR v_admin IS NULL OR auth.uid() IS DISTINCT FROM v_admin THEN
    RAISE EXCEPTION 'Se requiere una sesión de administración autorizada.' USING ERRCODE='42501';
  END IF;
  IF p_enabled IS NULL OR p_animate IS NULL
     OR p_style NOT IN ('halloween','elegant','romantic','festive')
     OR coalesce(length(btrim(p_eyebrow)),0)>48 OR coalesce(length(btrim(p_title)),0) NOT BETWEEN 1 AND 90
     OR coalesce(length(btrim(p_message)),0) NOT BETWEEN 1 AND 240 OR coalesce(length(btrim(p_button_label)),0) NOT BETWEEN 1 AND 32
     OR (p_button_url NOT IN ('#catalogo','#inicio','#contactanos') AND p_button_url !~* '^https://[^[:space:]]+$')
     OR p_background_color !~ '^#[0-9A-Fa-f]{6}$' OR p_accent_color !~ '^#[0-9A-Fa-f]{6}$' OR p_text_color !~ '^#[0-9A-Fa-f]{6}$'
     OR p_popup_size NOT IN ('micro','tiny','small','medium','large') OR p_popup_shape NOT IN ('rounded','circle')
     OR p_popup_position NOT IN ('center','bottom-right','bottom-center') OR p_animation_style NOT IN ('falling','sparkle','none')
     OR p_delay_ms NOT IN (0,800,1600,3000,5000) OR p_visible_duration_ms NOT IN (0,3000,5000,8000,10000)
     OR p_display_frequency NOT IN ('once_per_session','every_page_load')
     OR p_start_at IS NOT NULL AND p_end_at IS NOT NULL AND p_start_at>=p_end_at THEN
    RAISE EXCEPTION 'La configuración de la promoción no es válida.' USING ERRCODE='22023';
  END IF;
  UPDATE public.storefront_promotion_settings AS p SET
    enabled=p_enabled,style=p_style,eyebrow=btrim(p_eyebrow),title=btrim(p_title),message=btrim(p_message),
    button_label=btrim(p_button_label),button_url=btrim(p_button_url),background_color=lower(p_background_color),
    accent_color=lower(p_accent_color),text_color=lower(p_text_color),popup_size=p_popup_size,
    popup_shape=p_popup_shape,popup_position=p_popup_position,animation_style=p_animation_style,
    animate=p_animate,delay_ms=p_delay_ms,visible_duration_ms=p_visible_duration_ms,
    display_frequency=p_display_frequency,start_at=p_start_at,end_at=p_end_at,updated_at=now(),updated_by=auth.uid()
  WHERE p.id=1;
  IF NOT FOUND THEN RAISE EXCEPTION 'No existe la configuración singleton de promoción.' USING ERRCODE='P0002'; END IF;
  RETURN QUERY SELECT * FROM public.get_public_storefront_promotion();
END;
$function$;
REVOKE ALL ON FUNCTION public.set_public_storefront_promotion(boolean,text,text,text,text,text,text,text,text,text,text,text,text,text,boolean,integer,integer,timestamptz,timestamptz,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.set_public_storefront_promotion(boolean,text,text,text,text,text,text,text,text,text,text,text,text,text,boolean,integer,integer,timestamptz,timestamptz,text) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.get_public_storefront_floating_promotions()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
  SELECT coalesce(
    (SELECT jsonb_build_object('success',true,'campaign',p.floating_buttons_config)
       FROM public.storefront_promotion_settings AS p WHERE p.id=1 LIMIT 1),
    jsonb_build_object('success',false,'message','La configuración de promociones no está disponible.')
  );
$function$;
REVOKE ALL ON FUNCTION public.get_public_storefront_floating_promotions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_storefront_floating_promotions() TO anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.admin_save_storefront_floating_promotions(p_config jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public','auth','pg_temp'
AS $function$
DECLARE
  v_admin uuid;v_current jsonb;v_enabled boolean;v_interval integer;v_visible integer;v_version bigint;
  v_buttons jsonb;v_button jsonb;v_normalized jsonb:='[]'::jsonb;v_key text;v_label text;v_icon text;
  v_target text;v_appearance text;v_bg text;v_text text;v_accent text;v_order integer;v_button_enabled boolean;
  v_keys text[]:=ARRAY[]::text[];v_orders integer[]:=ARRAY[]::integer[];
BEGIN
  SELECT s.admin_user_id INTO v_admin FROM public.store_settings AS s WHERE s.id=1;
  IF auth.uid() IS NULL OR v_admin IS NULL OR auth.uid() IS DISTINCT FROM v_admin THEN
    RAISE EXCEPTION 'Se requiere una sesión de administración autorizada.' USING ERRCODE='42501';
  END IF;
  SELECT p.floating_buttons_config INTO v_current FROM public.storefront_promotion_settings AS p WHERE p.id=1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No existe la configuración singleton de promociones.' USING ERRCODE='P0002'; END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_config->'enabled') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_config->'interval_seconds') IS DISTINCT FROM 'number'
     OR coalesce(p_config->>'interval_seconds','') !~ '^[0-9]{1,4}$'
     OR jsonb_typeof(p_config->'visible_seconds') IS DISTINCT FROM 'number'
     OR coalesce(p_config->>'visible_seconds','') !~ '^[0-9]{1,2}$'
     OR jsonb_typeof(p_config->'buttons') IS DISTINCT FROM 'array'
     OR jsonb_array_length(coalesce(p_config->'buttons','[]'::jsonb))<>3 THEN
    RAISE EXCEPTION 'La configuración de la campaña flotante no es válida.' USING ERRCODE='22023';
  END IF;
  v_enabled:=(p_config->>'enabled')::boolean;v_interval:=(p_config->>'interval_seconds')::integer;v_visible:=(p_config->>'visible_seconds')::integer;
  IF v_interval NOT BETWEEN 10 AND 7200 OR v_visible NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'El intervalo debe ser 10–7200 segundos y la duración visible 1–30 segundos.' USING ERRCODE='22023';
  END IF;
  v_buttons:=p_config->'buttons';
  FOR v_button IN SELECT value FROM jsonb_array_elements(v_buttons) AS x(value) LOOP
    v_key:=coalesce(v_button->>'key','');v_label:=btrim(coalesce(v_button->>'label',''));v_icon:=btrim(coalesce(v_button->>'icon',''));
    v_target:=btrim(coalesce(v_button->>'target_category',''));v_appearance:=coalesce(v_button->>'appearance','');
    v_bg:=coalesce(v_button->>'background_color','');v_text:=coalesce(v_button->>'text_color','');v_accent:=coalesce(v_button->>'accent_color','');
    IF jsonb_typeof(v_button->'enabled') IS DISTINCT FROM 'boolean' OR coalesce(v_button->>'sort_order','') !~ '^[1-3]$' THEN
      RAISE EXCEPTION 'Cada botón requiere enabled y un orden entero del 1 al 3.' USING ERRCODE='22023';
    END IF;
    v_button_enabled:=(v_button->>'enabled')::boolean;v_order:=(v_button->>'sort_order')::integer;
    IF v_key NOT IN ('best_selling','trending','top_product') OR v_key=ANY(v_keys)
       OR length(v_label) NOT BETWEEN 1 AND 32 OR length(v_icon) NOT BETWEEN 1 AND 8
       OR v_order=ANY(v_orders) OR v_appearance NOT IN ('gold','solid','outline')
       OR v_bg !~ '^#[0-9A-Fa-f]{6}$' OR v_text !~ '^#[0-9A-Fa-f]{6}$' OR v_accent !~ '^#[0-9A-Fa-f]{6}$'
       OR length(v_target)>80 THEN
      RAISE EXCEPTION 'Un botón contiene valores o colores no válidos.' USING ERRCODE='22023';
    END IF;
    IF v_enabled AND v_button_enabled AND (v_target='' OR NOT EXISTS(
      SELECT 1 FROM public.products AS p WHERE p.user_id=v_admin AND p.category=v_target
    )) THEN RAISE EXCEPTION 'Cada botón activo debe apuntar a una categoría vigente.' USING ERRCODE='22023'; END IF;
    v_keys:=array_append(v_keys,v_key);v_orders:=array_append(v_orders,v_order);
    v_normalized:=v_normalized||jsonb_build_array(jsonb_build_object(
      'key',v_key,'enabled',v_button_enabled,'label',v_label,'icon',v_icon,'target_category',v_target,
      'sort_order',v_order,'appearance',v_appearance,'background_color',lower(v_bg),'text_color',lower(v_text),'accent_color',lower(v_accent)
    ));
  END LOOP;
  IF cardinality(v_keys)<>3 OR NOT ('best_selling'=ANY(v_keys) AND 'trending'=ANY(v_keys) AND 'top_product'=ANY(v_keys))
     OR cardinality(v_orders)<>3 OR NOT (1=ANY(v_orders) AND 2=ANY(v_orders) AND 3=ANY(v_orders)) THEN
    RAISE EXCEPTION 'Conserva los tres botones únicos con orden 1, 2 y 3.' USING ERRCODE='22023';
  END IF;
  IF coalesce(v_current->>'campaign_version','') ~ '^[0-9]{1,18}$' THEN v_version:=(v_current->>'campaign_version')::bigint; ELSE v_version:=0; END IF;
  IF v_version>=999999999999999999 THEN RAISE EXCEPTION 'La versión de campaña alcanzó su límite.' USING ERRCODE='22003'; END IF;
  v_version:=v_version+1;
  v_current:=jsonb_build_object('enabled',v_enabled,'interval_seconds',v_interval,'visible_seconds',v_visible,'campaign_version',v_version,'buttons',v_normalized);
  UPDATE public.storefront_promotion_settings SET floating_buttons_config=v_current,updated_at=now(),updated_by=auth.uid() WHERE id=1;
  RETURN jsonb_build_object('success',true,'campaign',v_current);
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_save_storefront_floating_promotions(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_save_storefront_floating_promotions(jsonb) TO authenticated,service_role;
