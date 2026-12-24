-- Reject non-finite numeric inputs at the administrative RPC boundary.
-- This migration is intentionally additive and does not touch live data or permissions.
BEGIN;

CREATE OR REPLACE FUNCTION public.admin_upsert_product_cost(
  p_product_id uuid,
  p_variant_key text DEFAULT '',
  p_purchase_cost numeric DEFAULT 0,
  p_import_cost numeric DEFAULT 0,
  p_other_cost numeric DEFAULT 0,
  p_effective_from date DEFAULT current_date
)
RETURNS public.product_cost_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE result public.product_cost_profiles;
BEGIN
  IF NOT public.is_store_admin() THEN RAISE EXCEPTION 'ADMIN_REQUIRED'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = p_product_id AND p.user_id = auth.uid()) THEN
    RAISE EXCEPTION 'PRODUCT_NOT_OWNED';
  END IF;
  IF p_purchase_cost IS NULL OR p_import_cost IS NULL OR p_other_cost IS NULL
     OR p_purchase_cost::text IN ('NaN','Infinity','-Infinity')
     OR p_import_cost::text IN ('NaN','Infinity','-Infinity')
     OR p_other_cost::text IN ('NaN','Infinity','-Infinity') THEN
    RAISE EXCEPTION 'COST_MUST_BE_FINITE';
  END IF;
  IF p_purchase_cost < 0 OR p_import_cost < 0 OR p_other_cost < 0 THEN
    RAISE EXCEPTION 'COST_MUST_BE_NON_NEGATIVE';
  END IF;
  INSERT INTO public.product_cost_profiles(user_id, product_id, variant_key, purchase_cost, import_cost, other_cost, effective_from)
  VALUES (auth.uid(), p_product_id, btrim(coalesce(p_variant_key,'')), p_purchase_cost, p_import_cost, p_other_cost, p_effective_from)
  ON CONFLICT (product_id, variant_key) DO UPDATE SET
    purchase_cost=EXCLUDED.purchase_cost, import_cost=EXCLUDED.import_cost, other_cost=EXCLUDED.other_cost,
    effective_from=EXCLUDED.effective_from, updated_at=now()
  RETURNING * INTO result;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_storefront_product_combo_v2(
 p_combo_id uuid,p_rule_type text,p_product_a_id uuid,p_product_b_id uuid,
 p_category_a text,p_category_b text,p_title text,p_message text,p_button_label text,
 p_enabled boolean,p_start_at timestamptz,p_end_at timestamptz,p_discount_type text,
 p_discount_value numeric,p_combo_price numeric,p_display_location text,p_display_category text,
 p_priority integer,p_time_zone text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
DECLARE v_admin_user_id uuid;v_id uuid;v_enabled boolean;
BEGIN
 SELECT s.admin_user_id INTO v_admin_user_id FROM public.store_settings s WHERE s.id=1;
 IF auth.uid() IS NULL OR v_admin_user_id IS NULL OR auth.uid() IS DISTINCT FROM v_admin_user_id THEN
   RAISE EXCEPTION 'Este usuario no está autorizado para guardar promociones combinadas.' USING ERRCODE='42501';
 END IF;
 IF (p_discount_value IS NOT NULL AND p_discount_value::text IN ('NaN','Infinity','-Infinity'))
    OR (p_combo_price IS NOT NULL AND p_combo_price::text IN ('NaN','Infinity','-Infinity')) THEN
   RAISE EXCEPTION 'Los importes de la promoción deben ser números finitos.' USING ERRCODE='22023';
 END IF;
 IF p_priority IS NULL OR p_priority NOT BETWEEN 0 AND 1000 THEN
   RAISE EXCEPTION 'La prioridad debe ser un entero entre 0 y 1000.' USING ERRCODE='22023';
 END IF;
 IF p_time_zone IS DISTINCT FROM 'America/Bogota' THEN
   RAISE EXCEPTION 'La zona horaria de la tienda debe ser America/Bogota.' USING ERRCODE='22023';
 END IF;
 SELECT saved.id,saved.enabled INTO v_id,v_enabled
 FROM public.admin_save_storefront_product_combo(
   p_combo_id,p_rule_type,p_product_a_id,p_product_b_id,p_category_a,p_category_b,
   p_title,p_message,p_button_label,p_enabled,p_start_at,p_end_at,p_discount_type,
   p_discount_value,p_combo_price,p_display_location,p_display_category
 ) AS saved;
 IF NOT FOUND OR v_id IS NULL THEN
   RAISE EXCEPTION 'No se pudo guardar la combinación base; se revirtió la prioridad.';
 END IF;
 UPDATE public.storefront_product_combos
    SET priority=p_priority,time_zone=p_time_zone,updated_at=now(),updated_by=auth.uid()
  WHERE id=v_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró el combo guardado; la transacción se revirtió.'; END IF;
 RETURN jsonb_build_object('id',v_id,'enabled',v_enabled,'priority',p_priority,'time_zone',p_time_zone);
END $function$;

CREATE OR REPLACE FUNCTION public.admin_save_storefront_combo_flow_v1(
 p_combo_id uuid,
 p_steps jsonb,
 p_title text,p_message text,p_button_label text,p_enabled boolean,
 p_start_at timestamptz,p_end_at timestamptz,
 p_discount_type text,p_discount_value numeric,p_combo_price numeric,
 p_display_location text,p_display_category text,
 p_priority integer,p_time_zone text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
DECLARE
 v_admin uuid;
 v_step jsonb;
 v_category text;
 v_id uuid;
 v_count integer;
BEGIN
 SELECT s.admin_user_id INTO v_admin FROM public.store_settings s WHERE s.id=1;
 IF auth.uid() IS NULL OR v_admin IS NULL OR auth.uid() IS DISTINCT FROM v_admin THEN
   RAISE EXCEPTION 'Este usuario no está autorizado para guardar combos.' USING ERRCODE='42501';
 END IF;
 IF jsonb_typeof(p_steps) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_steps) NOT BETWEEN 2 AND 50 THEN
   RAISE EXCEPTION 'Arma tu combo necesita entre 2 y 50 pasos.' USING ERRCODE='22023';
 END IF;
 IF (p_discount_value IS NOT NULL AND p_discount_value::text IN ('NaN','Infinity','-Infinity'))
    OR (p_combo_price IS NOT NULL AND p_combo_price::text IN ('NaN','Infinity','-Infinity')) THEN
   RAISE EXCEPTION 'Los importes del combo deben ser números finitos.' USING ERRCODE='22023';
 END IF;
 IF p_enabled IS NULL OR p_discount_type NOT IN ('none','percent','fixed_amount','combo_price')
    OR p_priority IS NULL OR p_priority NOT BETWEEN 0 AND 1000
    OR p_time_zone IS DISTINCT FROM 'America/Bogota'
    OR p_display_location NOT IN ('home','category','both')
    OR (p_display_location IN ('category','both') AND NULLIF(btrim(p_display_category),'') IS NULL)
    OR (p_display_location='home' AND p_display_category IS NOT NULL)
    OR (p_start_at IS NOT NULL AND p_end_at IS NOT NULL AND p_start_at>=p_end_at) THEN
   RAISE EXCEPTION 'La configuración del combo contiene valores inválidos.' USING ERRCODE='22023';
 END IF;
 IF p_discount_type='percent' AND (p_discount_value IS NULL OR p_discount_value<=0 OR p_discount_value>100) THEN
   RAISE EXCEPTION 'El porcentaje debe estar entre 1 y 100.' USING ERRCODE='22023';
 ELSIF p_discount_type='fixed_amount' AND (p_discount_value IS NULL OR p_discount_value<=0) THEN
   RAISE EXCEPTION 'El descuento fijo debe ser mayor que cero.' USING ERRCODE='22023';
 ELSIF p_discount_type='combo_price' AND (p_combo_price IS NULL OR p_combo_price<0) THEN
   RAISE EXCEPTION 'El precio final no puede ser negativo ni estar vacío.' USING ERRCODE='22023';
 END IF;
 FOR v_step IN SELECT value FROM jsonb_array_elements(p_steps) AS x(value) LOOP
   IF v_step->>'selection_type'='product' THEN
     IF NULLIF(v_step->>'product_id','') IS NULL
        OR EXISTS (SELECT 1 FROM public.products p WHERE p.id=(v_step->>'product_id')::uuid AND p.user_id<>v_admin)
        OR NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id=(v_step->>'product_id')::uuid AND p.user_id=v_admin) THEN
       RAISE EXCEPTION 'Uno de los productos de los pasos no pertenece al catálogo.' USING ERRCODE='22023';
     END IF;
   ELSIF v_step->>'selection_type'='category' THEN
     IF NULLIF(btrim(v_step->>'category'),'') IS NULL
        OR NOT EXISTS (SELECT 1 FROM public.products p WHERE p.user_id=v_admin AND public.sirevya_normalize_combo_category(p.category)=public.sirevya_normalize_combo_category(v_step->>'category')) THEN
       RAISE EXCEPTION 'Una categoría de los pasos no tiene productos en el catálogo.' USING ERRCODE='22023';
     END IF;
   ELSE
     RAISE EXCEPTION 'Cada paso debe elegir una categoría o un producto concreto.' USING ERRCODE='22023';
   END IF;
 END LOOP;
 IF NULLIF(btrim(p_title),'') IS NULL OR length(p_title)>90
    OR NULLIF(btrim(p_message),'') IS NULL OR length(p_message)>240
    OR NULLIF(btrim(p_button_label),'') IS NULL OR length(p_button_label)>32 THEN
   RAISE EXCEPTION 'Completa título, mensaje y botón respetando sus límites.' USING ERRCODE='22023';
 END IF;
 IF p_combo_id IS NULL THEN
   INSERT INTO public.storefront_product_combos(
     rule_type,product_a_id,product_b_id,category_a,category_b,steps,
     title,message,button_label,enabled,start_at,end_at,discount_type,discount_value,combo_price,
     display_location,display_category,priority,time_zone,created_at,updated_at,updated_by
   ) VALUES (
     'flow_steps',NULL,NULL,NULL,NULL,p_steps,
     btrim(p_title),btrim(p_message),btrim(p_button_label),p_enabled,p_start_at,p_end_at,
     p_discount_type,CASE WHEN p_discount_type IN ('percent','fixed_amount') THEN p_discount_value ELSE 0 END,
     CASE WHEN p_discount_type='combo_price' THEN p_combo_price ELSE NULL END,
     p_display_location,CASE WHEN p_display_location IN ('category','both') THEN btrim(p_display_category) ELSE NULL END,
     p_priority,p_time_zone,now(),now(),auth.uid()
   ) RETURNING id INTO v_id;
 ELSE
   UPDATE public.storefront_product_combos
      SET steps=p_steps,title=btrim(p_title),message=btrim(p_message),button_label=btrim(p_button_label),
          enabled=p_enabled,start_at=p_start_at,end_at=p_end_at,discount_type=p_discount_type,
          discount_value=CASE WHEN p_discount_type IN ('percent','fixed_amount') THEN p_discount_value ELSE 0 END,
          combo_price=CASE WHEN p_discount_type='combo_price' THEN p_combo_price ELSE NULL END,
          display_location=p_display_location,
          display_category=CASE WHEN p_display_location IN ('category','both') THEN btrim(p_display_category) ELSE NULL END,
          priority=p_priority,time_zone=p_time_zone,updated_at=now(),updated_by=auth.uid()
    WHERE id=p_combo_id AND rule_type='flow_steps'
    RETURNING id INTO v_id;
   IF v_id IS NULL THEN RAISE EXCEPTION 'No se encontró el combo que intentas editar.' USING ERRCODE='P0002'; END IF;
 END IF;
 RETURN jsonb_build_object('id',v_id,'enabled',p_enabled,'rule_type','flow_steps');
END $function$;

CREATE OR REPLACE FUNCTION public.admin_save_storefront_product_combo_v2(
 p_combo_id uuid,p_rule_type text,p_product_a_id uuid,p_product_b_id uuid,
 p_category_a text,p_category_b text,p_title text,p_message text,p_button_label text,
 p_enabled boolean,p_start_at timestamptz,p_end_at timestamptz,p_discount_type text,
 p_discount_value numeric,p_combo_price numeric,p_display_location text,p_display_category text,
 p_priority integer,p_time_zone text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
DECLARE v_admin_user_id uuid;v_id uuid;v_enabled boolean;
BEGIN
 SELECT s.admin_user_id INTO v_admin_user_id FROM public.store_settings s WHERE s.id=1;
 IF auth.uid() IS NULL OR v_admin_user_id IS NULL OR auth.uid() IS DISTINCT FROM v_admin_user_id THEN
   RAISE EXCEPTION 'Este usuario no está autorizado para guardar promociones combinadas.' USING ERRCODE='42501';
 END IF;
 IF (p_discount_value IS NOT NULL AND p_discount_value::text IN ('NaN','Infinity','-Infinity'))
    OR (p_combo_price IS NOT NULL AND p_combo_price::text IN ('NaN','Infinity','-Infinity')) THEN
   RAISE EXCEPTION 'Los importes de la promoción deben ser números finitos.' USING ERRCODE='22023';
 END IF;
 IF p_priority IS NULL OR p_priority NOT BETWEEN 0 AND 1000 THEN
   RAISE EXCEPTION 'La prioridad debe ser un entero entre 0 y 1000.' USING ERRCODE='22023';
 END IF;
 IF p_time_zone IS DISTINCT FROM 'America/Bogota' THEN
   RAISE EXCEPTION 'La zona horaria de la tienda debe ser America/Bogota.' USING ERRCODE='22023';
 END IF;
 SELECT saved.id,saved.enabled INTO v_id,v_enabled
 FROM public.admin_save_storefront_product_combo(
   p_combo_id,p_rule_type,p_product_a_id,p_product_b_id,p_category_a,p_category_b,
   p_title,p_message,p_button_label,p_enabled,p_start_at,p_end_at,p_discount_type,
   p_discount_value,p_combo_price,p_display_location,p_display_category
 ) AS saved;
 IF NOT FOUND OR v_id IS NULL THEN
   RAISE EXCEPTION 'No se pudo guardar la combinación base; se revirtió la prioridad.';
 END IF;
 UPDATE public.storefront_product_combos
    SET priority=p_priority,time_zone=p_time_zone,updated_at=now(),updated_by=auth.uid()
  WHERE id=v_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró el combo guardado; la transacción se revirtió.'; END IF;
 RETURN jsonb_build_object('id',v_id,'enabled',v_enabled,'priority',p_priority,'time_zone',p_time_zone);
END $function$;

REVOKE ALL ON FUNCTION public.admin_save_storefront_product_combo_v2(uuid,text,uuid,uuid,text,text,text,text,text,boolean,timestamptz,timestamptz,text,numeric,numeric,text,text,integer,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_save_storefront_product_combo_v2(uuid,text,uuid,uuid,text,text,text,text,text,boolean,timestamptz,timestamptz,text,numeric,numeric,text,text,integer,text) TO authenticated,service_role;


-- Defense in depth: NOT VALID avoids scanning or changing existing financial rows.
-- PostgreSQL still enforces these checks for every new or updated row.
DO $finite_amount_constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='product_cost_profiles_finite_amounts_check' AND conrelid='public.product_cost_profiles'::regclass) THEN
    ALTER TABLE public.product_cost_profiles
      ADD CONSTRAINT product_cost_profiles_finite_amounts_check
      CHECK (purchase_cost::text NOT IN ('NaN','Infinity','-Infinity')
         AND import_cost::text NOT IN ('NaN','Infinity','-Infinity')
         AND other_cost::text NOT IN ('NaN','Infinity','-Infinity')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='product_cost_history_finite_amounts_check' AND conrelid='public.product_cost_history'::regclass) THEN
    ALTER TABLE public.product_cost_history
      ADD CONSTRAINT product_cost_history_finite_amounts_check
      CHECK (purchase_cost::text NOT IN ('NaN','Infinity','-Infinity')
         AND import_cost::text NOT IN ('NaN','Infinity','-Infinity')
         AND other_cost::text NOT IN ('NaN','Infinity','-Infinity')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='storefront_product_combos_finite_amounts_check' AND conrelid='public.storefront_product_combos'::regclass) THEN
    ALTER TABLE public.storefront_product_combos
      ADD CONSTRAINT storefront_product_combos_finite_amounts_check
      CHECK ((discount_value IS NULL OR discount_value::text NOT IN ('NaN','Infinity','-Infinity'))
         AND (combo_price IS NULL OR combo_price::text NOT IN ('NaN','Infinity','-Infinity'))) NOT VALID;
  END IF;
END;
$finite_amount_constraints$;

COMMIT;
