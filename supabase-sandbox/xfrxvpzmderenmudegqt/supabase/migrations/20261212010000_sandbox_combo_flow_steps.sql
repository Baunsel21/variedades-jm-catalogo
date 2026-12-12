-- Arma tu combo: pasos configurables, selección por categoría/producto y pasos regalo.
-- Los combos de dos productos/categorías mantienen su ruta de cotización original.
DO $preflight$
BEGIN
 IF to_regclass('public.storefront_product_combos') IS NULL
    OR to_regclass('public.products') IS NULL
    OR to_regclass('public.store_settings') IS NULL
    OR to_regprocedure('public.sirevya_normalize_combo_category(text)') IS NULL THEN
   RAISE EXCEPTION 'Arma tu combo requiere las tablas y normalizador de promociones existentes.';
 END IF;
END $preflight$;

ALTER TABLE public.storefront_product_combos
 ADD COLUMN IF NOT EXISTS steps jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.storefront_product_combos
 DROP CONSTRAINT IF EXISTS storefront_product_combos_rule_fields_check;

ALTER TABLE public.storefront_product_combos
 ADD CONSTRAINT storefront_product_combos_rule_fields_check CHECK (
   (
     rule_type='product_pair'
     AND product_a_id IS NOT NULL AND product_b_id IS NOT NULL AND product_a_id<>product_b_id
     AND NULLIF(btrim(category_a),'') IS NULL AND NULLIF(btrim(category_b),'') IS NULL
     AND steps='[]'::jsonb
   )
   OR
   (
     rule_type='category_pair'
     AND product_a_id IS NULL AND product_b_id IS NULL
     AND NULLIF(btrim(category_a),'') IS NOT NULL AND NULLIF(btrim(category_b),'') IS NOT NULL
     AND sirevya_normalize_combo_category(category_a)<>sirevya_normalize_combo_category(category_b)
     AND steps='[]'::jsonb
   )
   OR
   (
     rule_type='flow_steps'
     AND product_a_id IS NULL AND product_b_id IS NULL
     AND NULLIF(btrim(category_a),'') IS NULL AND NULLIF(btrim(category_b),'') IS NULL
     AND jsonb_typeof(steps)='array' AND jsonb_array_length(steps) BETWEEN 2 AND 8
   )
 );

COMMENT ON COLUMN public.storefront_product_combos.steps IS
 'Ordered Arma tu combo steps. Each item selects one product or one product from a category; is_gift=true marks that selected line free.';

CREATE OR REPLACE FUNCTION public.apply_storefront_combo_flow_v1(
 p_steps jsonb,
 p_discount_type text,
 p_discount_value numeric,
 p_combo_price numeric,
 p_ids uuid[],
 p_categories text[],
 p_prices numeric[],
 p_remaining integer[],
 p_line_discounts numeric[]
)
RETURNS TABLE(remaining integer[],line_discounts numeric[],units integer,discount_total numeric)
LANGUAGE plpgsql IMMUTABLE
SET search_path TO 'public','pg_temp'
AS $function$
DECLARE
 v_remaining integer[]:=p_remaining;
 v_discounts numeric[]:=p_line_discounts;
 v_n integer:=coalesce(cardinality(p_ids),0);
 v_used integer[];
 v_selected integer[];
 v_gifts boolean[];
 v_step jsonb;
 v_i integer;
 v_candidate integer;
 v_idx integer;
 v_count integer;
 v_group_base numeric;
 v_group_gifts numeric;
 v_group_discount numeric;
 v_group_discount_total numeric;
 v_allocated numeric;
 v_share numeric;
 v_price numeric;
 v_is_gift boolean;
 v_match boolean;
 v_done boolean;
 v_units integer:=0;
 v_total numeric:=0;
 v_normal_positions integer;
 v_position integer;
BEGIN
 IF jsonb_typeof(p_steps) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_steps) NOT BETWEEN 2 AND 8
    OR v_n=0
    OR cardinality(p_categories)<>v_n
    OR cardinality(p_prices)<>v_n
    OR cardinality(v_remaining)<>v_n
    OR cardinality(v_discounts)<>v_n THEN
   RETURN QUERY SELECT v_remaining,v_discounts,0,0::numeric; RETURN;
 END IF;
 LOOP
   v_used:=array_fill(0,ARRAY[v_n]);
   v_selected:=ARRAY[]::integer[];
   v_gifts:=ARRAY[]::boolean[];
   v_group_base:=0;v_group_gifts:=0;v_done:=true;
   -- Fixed-product steps are matched first so overlapping categories cannot steal
   -- a product that a later fixed-product step requires.
   FOR v_step IN
     SELECT e.value
       FROM jsonb_array_elements(p_steps) WITH ORDINALITY AS e(value,ord)
      ORDER BY CASE WHEN e.value->>'selection_type'='product' THEN 0 ELSE 1 END,e.ord
   LOOP
     v_candidate:=NULL;
     FOR v_i IN 1..v_n LOOP
       IF v_remaining[v_i]-v_used[v_i]<=0 THEN CONTINUE; END IF;
       IF v_step->>'selection_type'='product' THEN
         v_match:=p_ids[v_i]=(v_step->>'product_id')::uuid;
       ELSIF v_step->>'selection_type'='category' THEN
         v_match:=public.sirevya_normalize_combo_category(p_categories[v_i])=
                  public.sirevya_normalize_combo_category(v_step->>'category');
       ELSE
         v_match:=false;
       END IF;
       IF v_match THEN v_candidate:=v_i; EXIT; END IF;
     END LOOP;
     IF v_candidate IS NULL THEN v_done:=false;EXIT;END IF;
     v_used[v_candidate]:=v_used[v_candidate]+1;
     v_selected:=array_append(v_selected,v_candidate);
     v_is_gift:=coalesce((v_step->>'is_gift')::boolean,false);
     v_gifts:=array_append(v_gifts,v_is_gift);
     IF v_is_gift THEN v_group_gifts:=v_group_gifts+p_prices[v_candidate];
     ELSE v_group_base:=v_group_base+p_prices[v_candidate]; END IF;
   END LOOP;
   IF NOT v_done THEN EXIT; END IF;
   v_group_discount:=0;
   IF v_group_base>0 THEN
     IF p_discount_type='percent' THEN
       v_group_discount:=round(v_group_base*least(100,greatest(0,coalesce(p_discount_value,0)))/100,0);
     ELSIF p_discount_type='fixed_amount' THEN
       v_group_discount:=least(v_group_base,greatest(0,coalesce(p_discount_value,0)));
     ELSIF p_discount_type='combo_price' THEN
       v_group_discount:=greatest(0,v_group_base-greatest(0,coalesce(p_combo_price,0)));
     END IF;
   END IF;
   v_group_discount:=least(v_group_base,greatest(0,v_group_discount));
   v_group_discount_total:=v_group_discount+v_group_gifts;
   IF v_group_discount_total<=0 THEN
     -- A non-discounted flow is only useful when it contains at least one gift step.
     EXIT;
   END IF;
   v_normal_positions:=0;
   FOR v_i IN 1..cardinality(v_selected) LOOP
     IF NOT v_gifts[v_i] THEN v_normal_positions:=v_normal_positions+1;END IF;
   END LOOP;
   v_allocated:=0;v_position:=0;
   FOR v_i IN 1..cardinality(v_selected) LOOP
     v_idx:=v_selected[v_i];v_price:=p_prices[v_idx];
     IF v_gifts[v_i] THEN
       v_share:=v_price;
     ELSE
       v_position:=v_position+1;
       IF v_position=v_normal_positions THEN
         v_share:=v_group_discount-v_allocated;
       ELSIF v_group_base>0 THEN
         v_share:=round(v_group_discount*v_price/v_group_base,0);
         v_allocated:=v_allocated+v_share;
       ELSE v_share:=0; END IF;
     END IF;
     v_discounts[v_idx]:=v_discounts[v_idx]+greatest(0,v_share);
   END LOOP;
   FOR v_i IN 1..v_n LOOP
     v_remaining[v_i]:=greatest(0,v_remaining[v_i]-v_used[v_i]);
   END LOOP;
   v_units:=v_units+1;v_total:=v_total+v_group_discount_total;
 END LOOP;
 RETURN QUERY SELECT v_remaining,v_discounts,v_units,v_total;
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
    OR jsonb_array_length(p_steps) NOT BETWEEN 2 AND 8 THEN
   RAISE EXCEPTION 'Arma tu combo necesita entre 2 y 8 pasos.' USING ERRCODE='22023';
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

DROP FUNCTION IF EXISTS public.admin_list_storefront_product_combos_v2();
CREATE FUNCTION public.admin_list_storefront_product_combos_v2()
RETURNS TABLE(
 id uuid,rule_type text,product_a_id uuid,product_b_id uuid,product_a_name text,product_b_name text,
 category_a text,category_b text,title text,message text,button_label text,enabled boolean,
 start_at timestamptz,end_at timestamptz,updated_at timestamptz,discount_type text,
 discount_value numeric,combo_price numeric,created_at timestamptz,display_location text,
 display_category text,priority integer,time_zone text,steps jsonb
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
DECLARE v_admin uuid;
BEGIN
 SELECT s.admin_user_id INTO v_admin FROM public.store_settings s WHERE s.id=1;
 IF auth.uid() IS NULL OR v_admin IS NULL OR auth.uid() IS DISTINCT FROM v_admin THEN
   RAISE EXCEPTION 'Este usuario no está autorizado para consultar las promociones.' USING ERRCODE='42501';
 END IF;
 RETURN QUERY
 SELECT c.id,c.rule_type,c.product_a_id,c.product_b_id,pa.name::text,pb.name::text,
        c.category_a,c.category_b,c.title::text,c.message::text,c.button_label::text,c.enabled,
        c.start_at,c.end_at,c.updated_at,c.discount_type,c.discount_value,c.combo_price,
        c.created_at,c.display_location,c.display_category,c.priority,c.time_zone,c.steps
 FROM public.storefront_product_combos c
 LEFT JOIN public.products pa ON pa.id=c.product_a_id
 LEFT JOIN public.products pb ON pb.id=c.product_b_id
 ORDER BY c.priority DESC,c.start_at NULLS LAST,c.created_at,c.id;
END $function$;

DROP FUNCTION IF EXISTS public.get_public_storefront_product_combos_v2();
CREATE FUNCTION public.get_public_storefront_product_combos_v2()
RETURNS TABLE(
 id uuid,rule_type text,product_a_id uuid,product_b_id uuid,category_a text,category_b text,
 title text,message text,button_label text,display_location text,display_category text,
 start_at timestamptz,end_at timestamptz,discount_type text,discount_value numeric,
 combo_price numeric,created_at timestamptz,priority integer,time_zone text,steps jsonb
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
 SELECT c.id,c.rule_type,c.product_a_id,c.product_b_id,c.category_a,c.category_b,
        c.title::text,c.message::text,c.button_label::text,c.display_location,c.display_category,
        c.start_at,c.end_at,c.discount_type,c.discount_value,c.combo_price,c.created_at,
        c.priority,c.time_zone,c.steps
 FROM public.storefront_product_combos c
 WHERE c.enabled=true
   AND (c.start_at IS NULL OR c.start_at<=now())
   AND (c.end_at IS NULL OR c.end_at>now())
   AND (
     (c.rule_type='product_pair'
       AND EXISTS(SELECT 1 FROM public.products p WHERE p.id=c.product_a_id AND p.user_id=(SELECT s.admin_user_id FROM public.store_settings s WHERE s.id=1))
       AND EXISTS(SELECT 1 FROM public.products p WHERE p.id=c.product_b_id AND p.user_id=(SELECT s.admin_user_id FROM public.store_settings s WHERE s.id=1)))
     OR
     (c.rule_type='category_pair'
       AND EXISTS(SELECT 1 FROM public.products p WHERE p.user_id=(SELECT s.admin_user_id FROM public.store_settings s WHERE s.id=1) AND public.sirevya_normalize_combo_category(p.category)=public.sirevya_normalize_combo_category(c.category_a))
       AND EXISTS(SELECT 1 FROM public.products p WHERE p.user_id=(SELECT s.admin_user_id FROM public.store_settings s WHERE s.id=1) AND public.sirevya_normalize_combo_category(p.category)=public.sirevya_normalize_combo_category(c.category_b)))
     OR
     (c.rule_type='flow_steps' AND jsonb_typeof(c.steps)='array' AND jsonb_array_length(c.steps) BETWEEN 2 AND 8
       AND NOT EXISTS (
         SELECT 1 FROM jsonb_array_elements(c.steps) step(value)
          WHERE NOT EXISTS (
            SELECT 1 FROM public.products p
             WHERE p.user_id=(SELECT s.admin_user_id FROM public.store_settings s WHERE s.id=1)
               AND (
                 (step.value->>'selection_type'='product' AND p.id=(step.value->>'product_id')::uuid)
                 OR
                 (step.value->>'selection_type'='category' AND public.sirevya_normalize_combo_category(p.category)=public.sirevya_normalize_combo_category(step.value->>'category'))
               )
          )
       ))
   )
 ORDER BY c.priority DESC,c.created_at,c.id;
$function$;

REVOKE ALL ON FUNCTION public.apply_storefront_combo_flow_v1(jsonb,text,numeric,numeric,uuid[],text[],numeric[],integer[],numeric[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_storefront_combo_flow_v1(jsonb,text,numeric,numeric,uuid[],text[],numeric[],integer[],numeric[]) TO service_role;
REVOKE ALL ON FUNCTION public.admin_save_storefront_combo_flow_v1(uuid,jsonb,text,text,text,boolean,timestamptz,timestamptz,text,numeric,numeric,text,text,integer,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_save_storefront_combo_flow_v1(uuid,jsonb,text,text,text,boolean,timestamptz,timestamptz,text,numeric,numeric,text,text,integer,text) TO authenticated,service_role;
REVOKE ALL ON FUNCTION public.admin_list_storefront_product_combos_v2() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_list_storefront_product_combos_v2() TO authenticated,service_role;
REVOKE ALL ON FUNCTION public.get_public_storefront_product_combos_v2() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_storefront_product_combos_v2() TO anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public._get_storefront_cart_quote_impl_sandbox_20261203(p_items jsonb, p_city text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_input jsonb; v_product public.products%ROWTYPE; v_line_count integer:=0; v_qty integer;
  v_owner_id uuid; v_city text:=btrim(coalesce(p_city,'')); v_base numeric(14,2):=0;
  v_discount numeric(14,2):=0; v_subtotal numeric(14,2):=0; v_shipping numeric(14,2):=0; v_total numeric(14,2):=0;
  v_ids uuid[]:=ARRAY[]::uuid[]; v_names text[]:=ARRAY[]::text[]; v_codes text[]:=ARRAY[]::text[];
  v_categories text[]:=ARRAY[]::text[]; v_prices numeric[]:=ARRAY[]::numeric[]; v_qtys integer[]:=ARRAY[]::integer[];
  v_remaining integer[]:=ARRAY[]::integer[]; v_line_discounts numeric[]:=ARRAY[]::numeric[];
  v_colors text[]:=ARRAY[]::text[]; v_sizes text[]:=ARRAY[]::text[];
  v_rule record; v_n integer; i integer; j integer; v_is_a boolean; v_is_b boolean; v_units integer; v_promo_price numeric(14,2); v_promo_discount numeric(14,2);
  v_pair_total numeric(14,2); v_save_per_pair numeric(14,2); v_share_a numeric(14,2); v_share_b numeric(14,2);
  v_rule_units integer; v_rule_discount numeric(14,2); v_applied jsonb:='[]'::jsonb; v_item_json jsonb:='[]'::jsonb;
  v_original_line numeric(14,2); v_net_line numeric(14,2); v_normalized_city text;
  v_national_shipping_cost bigint; v_free_shipping_threshold bigint;
  v_shipping_rule_id uuid; v_shipping_rule_scope text; v_shipping_rule_name text;
  v_destination_status text; v_resolved_shipping_cost bigint; v_resolved_threshold bigint; v_rule_city_key text;
BEGIN
  SELECT s.admin_user_id INTO v_owner_id FROM public.store_settings AS s WHERE s.id=1;
  IF v_owner_id IS NULL THEN
    RETURN jsonb_build_object('success',false,'message','La tienda no tiene administrador configurado.');
  END IF;
  IF v_city='' THEN
    RETURN jsonb_build_object('success',false,'message','Selecciona tu ciudad para calcular el envío correctamente.');
  END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items)<1 OR jsonb_array_length(p_items)>50 THEN
    RETURN jsonb_build_object('success',false,'message','El carrito debe contener de 1 a 50 líneas.');
  END IF;
  FOR v_input IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    IF coalesce(btrim(v_input->>'id'),'')='' THEN RETURN jsonb_build_object('success',false,'message','Una línea no contiene identificador de producto.'); END IF;
    v_qty:=coalesce((v_input->>'qty')::integer,0);
    IF v_qty<1 OR v_qty>100 THEN RETURN jsonb_build_object('success',false,'message','La cantidad de una línea no es válida.'); END IF;
    SELECT * INTO v_product FROM public.products p WHERE p.id=(v_input->>'id')::uuid AND p.user_id=v_owner_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'message','Uno de los productos ya no existe.'); END IF;
    IF coalesce(v_product.sale_price,0)<0 THEN RETURN jsonb_build_object('success',false,'message','El precio guardado de un producto no es válido.'); END IF;
    v_ids:=array_append(v_ids,v_product.id);v_names:=array_append(v_names,coalesce(v_product.name,'Producto'));
    v_codes:=array_append(v_codes,coalesce(v_product.code,''));v_categories:=array_append(v_categories,coalesce(v_product.category,''));
    -- SIREVYA_PRODUCT_PROMOTION_PRICING
    v_promo_price:=NULL;
    IF coalesce(v_product.promo_enabled,false)
       AND v_product.promo_price IS NOT NULL
       AND v_product.promo_price>0
       AND v_product.promo_price<v_product.sale_price
       AND v_product.promo_starts_at IS NOT NULL
       AND v_product.promo_ends_at IS NOT NULL
       AND v_product.promo_ends_at>v_product.promo_starts_at
       AND now()>=v_product.promo_starts_at
       AND now()<v_product.promo_ends_at THEN
      v_promo_price:=v_product.promo_price;
    END IF;
    v_prices:=array_append(v_prices,coalesce(v_product.sale_price,0)::numeric);
    v_qtys:=array_append(v_qtys,v_qty);
    IF v_promo_price IS NULL THEN
      v_remaining:=array_append(v_remaining,v_qty);
      v_line_discounts:=array_append(v_line_discounts,0::numeric);
    ELSE
      v_promo_discount:=round((v_product.sale_price-v_promo_price)*v_qty,0);
      v_remaining:=array_append(v_remaining,0);
      v_line_discounts:=array_append(v_line_discounts,v_promo_discount);
      v_applied:=v_applied||jsonb_build_array(jsonb_build_object(
        'type','product_promotion','title','Oferta','product_id',v_product.id::text,
        'units',v_qty,'discount_total',v_promo_discount));
    END IF;
    v_colors:=array_append(v_colors,btrim(coalesce(v_input->>'color','')));
    v_sizes:=array_append(v_sizes,btrim(coalesce(v_input->>'size','')));
    v_base:=v_base+(coalesce(v_product.sale_price,0)::numeric*v_qty);v_line_count:=v_line_count+1;
  END LOOP;
  v_n:=array_length(v_ids,1);
  FOR v_rule IN
    SELECT c.* FROM public.storefront_product_combos c
    WHERE c.enabled=true AND (c.discount_type<>'none' OR (c.rule_type='flow_steps' AND EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(c.steps,'[]'::jsonb)) step(value) WHERE coalesce((step.value->>'is_gift')::boolean,false))))
      AND (c.start_at IS NULL OR c.start_at<=now()) AND (c.end_at IS NULL OR c.end_at>now())
    ORDER BY c.created_at ASC,c.id ASC
  LOOP
    v_rule_units:=0;v_rule_discount:=0;
    IF v_rule.rule_type='flow_steps' THEN
      SELECT f.remaining,f.line_discounts,f.units,f.discount_total
        INTO v_remaining,v_line_discounts,v_rule_units,v_rule_discount
        FROM public.apply_storefront_combo_flow_v1(
          v_rule.steps,v_rule.discount_type,v_rule.discount_value,v_rule.combo_price,
          v_ids,v_categories,v_prices,v_remaining,v_line_discounts
        ) AS f;
      IF v_rule_discount>0 THEN
        v_applied:=v_applied||jsonb_build_array(jsonb_build_object(
          'id',v_rule.id,'title',v_rule.title,'rule_type',v_rule.rule_type,'steps',v_rule.steps,
          'discount_type',v_rule.discount_type,'discount_value',v_rule.discount_value,'combo_price',v_rule.combo_price,
          'units',v_rule_units,'discount_total',v_rule_discount));
      END IF;
      CONTINUE;
    END IF;
    FOR i IN 1..v_n LOOP
      IF v_remaining[i]<=0 THEN CONTINUE; END IF;
      IF v_rule.rule_type='product_pair' THEN v_is_a:=v_ids[i]=v_rule.product_a_id;
      ELSE v_is_a:=public.sirevya_normalize_combo_category(v_categories[i])=public.sirevya_normalize_combo_category(v_rule.category_a); END IF;
      IF NOT v_is_a THEN CONTINUE; END IF;
      FOR j IN 1..v_n LOOP
        IF i=j OR v_remaining[j]<=0 THEN CONTINUE; END IF;
        IF v_rule.rule_type='product_pair' THEN v_is_b:=v_ids[j]=v_rule.product_b_id;
        ELSE v_is_b:=public.sirevya_normalize_combo_category(v_categories[j])=public.sirevya_normalize_combo_category(v_rule.category_b); END IF;
        IF NOT v_is_b THEN CONTINUE; END IF;
        v_pair_total:=v_prices[i]+v_prices[j];
        IF v_pair_total<=0 THEN CONTINUE; END IF;
        IF v_rule.discount_type='percent' THEN v_save_per_pair:=round(v_pair_total*least(100,coalesce(v_rule.discount_value,0))/100,0);
        ELSIF v_rule.discount_type='fixed_amount' THEN v_save_per_pair:=least(v_pair_total,coalesce(v_rule.discount_value,0));
        ELSIF v_rule.discount_type='combo_price' THEN v_save_per_pair:=greatest(0,v_pair_total-coalesce(v_rule.combo_price,0));
        ELSE v_save_per_pair:=0; END IF;
        v_save_per_pair:=least(v_pair_total,greatest(0,v_save_per_pair));
        IF v_save_per_pair<=0 THEN CONTINUE; END IF;
        v_units:=least(v_remaining[i],v_remaining[j]);
        v_share_a:=round(v_save_per_pair*v_prices[i]/v_pair_total,0);
        v_share_b:=v_save_per_pair-v_share_a;
        v_line_discounts[i]:=v_line_discounts[i]+v_share_a*v_units;
        v_line_discounts[j]:=v_line_discounts[j]+v_share_b*v_units;
        v_remaining[i]:=v_remaining[i]-v_units;v_remaining[j]:=v_remaining[j]-v_units;
        v_rule_units:=v_rule_units+v_units;v_rule_discount:=v_rule_discount+(v_save_per_pair*v_units);
      END LOOP;
    END LOOP;
    IF v_rule_discount>0 THEN
      v_applied:=v_applied||jsonb_build_array(jsonb_build_object(
        'id',v_rule.id,'title',v_rule.title,'rule_type',v_rule.rule_type,'category_a',v_rule.category_a,'category_b',v_rule.category_b,
        'discount_type',v_rule.discount_type,'discount_value',v_rule.discount_value,'combo_price',v_rule.combo_price,
        'units',v_rule_units,'discount_total',v_rule_discount));
    END IF;
  END LOOP;
  FOR i IN 1..v_n LOOP
    v_original_line:=v_prices[i]*v_qtys[i];v_line_discounts[i]:=least(v_original_line,greatest(0,v_line_discounts[i]));
    v_net_line:=greatest(0,v_original_line-v_line_discounts[i]);v_discount:=v_discount+v_line_discounts[i];
    v_item_json:=v_item_json||jsonb_build_array(jsonb_build_object(
      'id',v_ids[i]::text,'name',v_names[i],'code',v_codes[i],'category',v_categories[i],
      'qty',v_qtys[i],'price',v_prices[i],'color',v_colors[i],'size',v_sizes[i],
      'original_subtotal',v_original_line,'discount_total',v_line_discounts[i],'net_subtotal',v_net_line));
  END LOOP;
  v_subtotal:=greatest(0,v_base-v_discount);
  v_normalized_city:=public.normalize_storefront_delivery_city(v_city);
  v_rule_city_key:=CASE WHEN v_normalized_city IN ('cali','santiago de cali','cali valle del cauca') THEN 'cali' ELSE v_normalized_city END;

  SELECT s.national_shipping_cost,s.free_shipping_threshold
    INTO v_national_shipping_cost,v_free_shipping_threshold
    FROM public.storefront_shipping_settings AS s WHERE s.id=1 FOR SHARE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'message','La configuración de envíos no está disponible.');
  END IF;

  SELECT r.id,r.scope,r.name,r.shipping_cost,r.free_shipping_threshold
    INTO v_shipping_rule_id,v_shipping_rule_scope,v_shipping_rule_name,v_resolved_shipping_cost,v_resolved_threshold
    FROM public.storefront_shipping_rule_destinations AS d
    JOIN public.storefront_shipping_rules AS r ON r.id=d.rule_id
   WHERE d.destination_key=v_rule_city_key AND r.enabled=true
   ORDER BY CASE WHEN r.scope='city' THEN 0 ELSE 1 END,r.priority DESC,r.id
   LIMIT 1
   FOR SHARE OF r;

  IF FOUND THEN
    v_destination_status:='matched_'||v_shipping_rule_scope;
  ELSIF v_normalized_city IN ('cali','santiago de cali','cali valle del cauca') THEN
    v_shipping:=0;
    v_destination_status:='cali_free';
    v_shipping_rule_name:='Envío gratis en Cali';
    v_resolved_shipping_cost:=0;
    v_resolved_threshold:=NULL;
  ELSE
    v_destination_status:='fallback';
    v_shipping_rule_name:='Tarifa general';
    v_resolved_shipping_cost:=v_national_shipping_cost;
    v_resolved_threshold:=v_free_shipping_threshold;
  END IF;

  IF v_destination_status<>'cali_free' THEN
    IF v_resolved_threshold IS NOT NULL AND v_subtotal>=v_resolved_threshold THEN
      v_shipping:=0;
    ELSE
      v_shipping:=v_resolved_shipping_cost;
    END IF;
  END IF;

  v_total:=v_subtotal+v_shipping;
  RETURN jsonb_build_object(
    'success',true,'original_subtotal',v_base,'discount_total',v_discount,'discounted_subtotal',v_subtotal,
    'shipping',v_shipping,'total',v_total,'items',v_item_json,'discounts',v_applied,'currency','COP',
    'normalized_city',v_normalized_city,'destination_status',v_destination_status,
    'shipping_rule_id',v_shipping_rule_id,'shipping_rule_scope',v_shipping_rule_scope,
    'shipping_rule_name',v_shipping_rule_name,'shipping_rule_cost',v_resolved_shipping_cost,
    'shipping_rule_threshold',v_resolved_threshold
  );
EXCEPTION
  WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RETURN jsonb_build_object('success',false,'message','El carrito contiene un identificador o una cantidad no válida.');
  WHEN OTHERS THEN
    RETURN jsonb_build_object('success',false,'message','No se pudo calcular el total del carrito. Verifica los productos y las promociones.');
END
$function$;

REVOKE ALL ON FUNCTION public._get_storefront_cart_quote_impl_sandbox_20261203(jsonb,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public._get_storefront_cart_quote_impl_sandbox_20261203(jsonb,text) TO service_role;
