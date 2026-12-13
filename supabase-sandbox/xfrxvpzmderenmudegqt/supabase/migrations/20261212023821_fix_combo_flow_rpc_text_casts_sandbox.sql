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

