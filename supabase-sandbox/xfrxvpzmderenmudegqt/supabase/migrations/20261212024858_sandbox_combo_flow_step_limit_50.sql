-- Align the Sandbox Arma tu combo flow limit with the cart's 50-line bound.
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
     AND jsonb_typeof(steps)='array' AND jsonb_array_length(steps) BETWEEN 2 AND 50
   )
 );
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
    OR jsonb_array_length(p_steps) NOT BETWEEN 2 AND 50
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
    OR jsonb_array_length(p_steps) NOT BETWEEN 2 AND 50 THEN
   RAISE EXCEPTION 'Arma tu combo necesita entre 2 y 50 pasos.' USING ERRCODE='22023';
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
     (c.rule_type='flow_steps' AND jsonb_typeof(c.steps)='array' AND jsonb_array_length(c.steps) BETWEEN 2 AND 50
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
REVOKE ALL ON FUNCTION public.get_public_storefront_product_combos_v2() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_storefront_product_combos_v2() TO anon,authenticated,service_role;
