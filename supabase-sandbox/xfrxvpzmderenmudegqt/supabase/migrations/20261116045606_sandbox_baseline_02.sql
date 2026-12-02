SET search_path = pg_catalog, public;
CREATE UNIQUE INDEX web_orders_client_reference_uq ON public.web_orders USING btree (client_reference) WHERE (client_reference IS NOT NULL);
ALTER TABLE public.inventory_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storefront_cod_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storefront_coupon_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storefront_coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storefront_product_combos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storefront_shipping_rule_destinations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storefront_shipping_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storefront_shipping_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storefront_wompi_checkout_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storefront_wompi_payment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.web_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY "inventory reservations none" ON public.inventory_reservations AS PERMISSIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "products own" ON public.products AS PERMISSIVE FOR ALL TO authenticated USING ((( SELECT is_store_admin() AS is_store_admin
 LIMIT 1) AND (user_id = ( SELECT auth.uid() AS uid
 LIMIT 1)))) WITH CHECK ((( SELECT is_store_admin() AS is_store_admin
 LIMIT 1) AND (user_id = ( SELECT auth.uid() AS uid
 LIMIT 1))));
CREATE POLICY "web_orders_authenticated_read" ON public.web_orders AS PERMISSIVE FOR SELECT TO authenticated USING (is_store_admin());
CREATE POLICY "web_orders_authenticated_update" ON public.web_orders AS PERMISSIVE FOR UPDATE TO authenticated USING (is_store_admin()) WITH CHECK (is_store_admin());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.inventory_reservations TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.orders TO service_role;
GRANT SELECT ON public.products TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.products TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.products TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.store_settings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.storefront_cod_settings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.storefront_product_combos TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.storefront_shipping_settings TO service_role;
GRANT SELECT ON public.storefront_wompi_payment_attempts TO service_role;
GRANT SELECT, UPDATE, DELETE ON public.web_orders TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.web_orders TO service_role;
CREATE OR REPLACE FUNCTION public.storefront_cod_city_allowed(p_city text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_enabled boolean;v_cities text[];v_city text;v_key text;v_known text[]:=ARRAY['cali','bogota','medellin','barranquilla','cartagena','bucaramanga','pereira','armenia','manizales','cucuta','pasto']::text[];
BEGIN
 SELECT c.enabled,c.allowed_cities INTO v_enabled,v_cities FROM public.storefront_cod_settings c WHERE c.id=1;
 IF NOT coalesce(v_enabled,false) THEN RETURN false; END IF;
 v_city:=lower(regexp_replace(translate(trim(coalesce(p_city,'')),'ÁÉÍÓÚÜÑáéíóúüñ','AEIOUUNaeiouun'),'[,.]+',' ','g'));
 v_key:=regexp_replace(v_city,'[[:space:]]+',' ','g');
 IF v_key IN ('santiago de cali','cali valle del cauca') THEN v_key:='cali'; END IF;
 IF '*'=ANY(coalesce(v_cities,ARRAY[]::text[])) THEN RETURN v_key<>''; END IF;
 IF EXISTS(SELECT 1 FROM unnest(coalesce(v_cities,ARRAY[]::text[])) c WHERE lower(regexp_replace(translate(trim(c),'ÁÉÍÓÚÜÑáéíóúüñ','AEIOUUNaeiouun'),'[,.]+',' ','g'))=v_key) THEN RETURN true; END IF;
 RETURN '__other__'=ANY(coalesce(v_cities,ARRAY[]::text[])) AND v_key<>'' AND NOT(v_key=ANY(v_known));
END $function$;
CREATE OR REPLACE FUNCTION public.get_storefront_cart_quote(p_items jsonb, p_city text DEFAULT ''::text)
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
  v_rule record; v_n integer; i integer; j integer; v_is_a boolean; v_is_b boolean; v_units integer;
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
    v_prices:=array_append(v_prices,coalesce(v_product.sale_price,0)::numeric);v_qtys:=array_append(v_qtys,v_qty);v_remaining:=array_append(v_remaining,v_qty);
    v_line_discounts:=array_append(v_line_discounts,0::numeric);v_colors:=array_append(v_colors,btrim(coalesce(v_input->>'color','')));v_sizes:=array_append(v_sizes,btrim(coalesce(v_input->>'size','')));
    v_base:=v_base+(coalesce(v_product.sale_price,0)::numeric*v_qty);v_line_count:=v_line_count+1;
  END LOOP;
  v_n:=array_length(v_ids,1);
  FOR v_rule IN
    SELECT c.* FROM public.storefront_product_combos c
    WHERE c.enabled=true AND c.discount_type<>'none'
      AND (c.start_at IS NULL OR c.start_at<=now()) AND (c.end_at IS NULL OR c.end_at>now())
    ORDER BY c.created_at ASC,c.id ASC
  LOOP
    v_rule_units:=0;v_rule_discount:=0;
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
CREATE OR REPLACE FUNCTION public.get_storefront_cart_quote_with_coupon(p_items jsonb, p_city text, p_coupon_code text, p_customer_email text, p_customer_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_legacy_quote jsonb;
  v_items jsonb;
  v_discounts jsonb;
  v_coupon public.storefront_coupons%ROWTYPE;
  v_coupon_code text:=upper(btrim(coalesce(p_coupon_code,'')));
  v_normalized_city text;
  v_input jsonb;
  v_line jsonb;
  v_line_out jsonb;
  v_item_count integer;
  v_index integer:=0;
  v_combo_total numeric:=0;
  v_original_subtotal numeric:=0;
  v_subtotal numeric:=0;
  v_coupon_discount numeric:=0;
  v_total_discount numeric:=0;
  v_shipping numeric:=0;
  v_total numeric:=0;
  v_line_net_total numeric:=0;
  v_line_original numeric;
  v_line_combo numeric;
  v_line_net numeric;
  v_share numeric;
  v_remaining_coupon numeric;
  v_remaining_base numeric;
  v_last_positive_index integer:=0;
  v_rule_cost numeric;
  v_rule_threshold numeric;
  v_destination_status text;
  v_message text;
BEGIN
  IF v_coupon_code<>'' AND NOT public._storefront_coupons_are_enabled() THEN
    RETURN jsonb_build_object('success',false,'code','COUPONS_DISABLED','message','Los cupones están temporalmente desactivados.');
  END IF;
  IF v_coupon_code='' THEN
    v_legacy_quote:=public.get_storefront_cart_quote(p_items,p_city);
    IF coalesce((v_legacy_quote->>'success')::boolean,false) IS DISTINCT FROM true THEN
      RETURN v_legacy_quote||jsonb_build_object('coupon_id',NULL,'coupon_code',NULL,'coupon_discount_total',0,'coupon',NULL);
    END IF;
    v_items:='[]'::jsonb;
    FOR v_input IN SELECT value FROM jsonb_array_elements(coalesce(v_legacy_quote->'items','[]'::jsonb)) AS x(value) LOOP
      v_items:=v_items||(v_input||jsonb_build_object('coupon_discount_total',0));
    END LOOP;
    RETURN v_legacy_quote||jsonb_build_object(
      'items',v_items,'coupon_id',NULL,'coupon_code',NULL,'coupon_discount_total',0,'coupon',NULL
    );
  END IF;
  IF v_coupon_code !~ '^[A-Z0-9][A-Z0-9_-]{0,63}$' THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_INVALID','message','El código del cupón no es válido.');
  END IF;
  v_legacy_quote:=public.get_storefront_cart_quote(p_items,p_city);
  IF coalesce((v_legacy_quote->>'success')::boolean,false) IS DISTINCT FROM true THEN
    RETURN v_legacy_quote||jsonb_build_object('code','QUOTE_INVALID');
  END IF;
  IF (v_legacy_quote->>'discount_total') IS NULL
     OR (v_legacy_quote->>'original_subtotal') IS NULL
     OR (v_legacy_quote->>'discounted_subtotal') IS NULL THEN
    RETURN jsonb_build_object('success',false,'code','QUOTE_INVALID','message','La cotización legacy está incompleta.');
  END IF;
  IF round((v_legacy_quote->>'discount_total')::numeric,0)>0 THEN
    RETURN jsonb_build_object(
      'success',false,'code','COUPON_COMBO_CONFLICT',
      'message','Este cupón no se puede combinar con descuentos de combo.'
    );
  END IF;
  SELECT c.* INTO v_coupon
    FROM public.storefront_coupons AS c
   WHERE c.code=v_coupon_code
   LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_INVALID','message','El cupón no existe.');
  END IF;
  IF NOT v_coupon.enabled THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_DISABLED','message','El cupón no está activo.');
  END IF;
  IF v_coupon.starts_at IS NOT NULL AND v_coupon.starts_at>now() THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_NOT_STARTED','message','El cupón todavía no está vigente.');
  END IF;
  IF v_coupon.end_at IS NOT NULL AND v_coupon.end_at<=now() THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_EXPIRED','message','El cupón ya no está vigente.');
  END IF;
  v_original_subtotal:=round((v_legacy_quote->>'original_subtotal')::numeric,0);
  v_subtotal:=round((v_legacy_quote->>'discounted_subtotal')::numeric,0);
  IF v_subtotal<v_coupon.minimum_subtotal THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_MINIMUM_NOT_MET','message','El subtotal no alcanza el mínimo requerido para este cupón.');
  END IF;
  IF lower(v_coupon.discount_type)='percent' THEN
    v_coupon_discount:=round(v_subtotal*v_coupon.discount_value/100,0);
  ELSE
    v_coupon_discount:=least(v_subtotal,v_coupon.discount_value);
  END IF;
  v_coupon_discount:=least(v_subtotal,greatest(0,v_coupon_discount));
  IF v_coupon_discount<=0 THEN
    RETURN jsonb_build_object('success',false,'code','COUPON_ZERO_DISCOUNT','message','El cupón no produce un descuento sobre este subtotal.');
  END IF;
  v_items:='[]'::jsonb;
  v_item_count:=jsonb_array_length(coalesce(v_legacy_quote->'items','[]'::jsonb));
  IF v_item_count<1 THEN
    RETURN jsonb_build_object('success',false,'code','QUOTE_INVALID','message','La cotización legacy no contiene líneas.');
  END IF;
  SELECT coalesce(max(x.ordinality),0)::integer INTO v_last_positive_index
    FROM jsonb_array_elements(coalesce(v_legacy_quote->'items','[]'::jsonb)) WITH ORDINALITY AS x(value,ordinality)
   WHERE greatest(0,round(coalesce((x.value->>'net_subtotal')::numeric,
     coalesce((x.value->>'original_subtotal')::numeric,0)-coalesce((x.value->>'discount_total')::numeric,0)),0))>0;
  IF v_last_positive_index=0 THEN
    RETURN jsonb_build_object('success',false,'code','QUOTE_INVALID','message','La cotización no contiene una línea elegible para distribuir el cupón.');
  END IF;
  v_remaining_coupon:=v_coupon_discount;
  v_remaining_base:=v_subtotal;
  FOR v_input IN
    SELECT value FROM jsonb_array_elements(coalesce(v_legacy_quote->'items','[]'::jsonb)) WITH ORDINALITY AS x(value,ordinality)
    ORDER BY ordinality
  LOOP
    v_index:=v_index+1;
    v_line_original:=round(coalesce((v_input->>'original_subtotal')::numeric,0),0);
    v_line_combo:=round(coalesce((v_input->>'discount_total')::numeric,0),0);
    v_line_net:=greatest(0,round(coalesce((v_input->>'net_subtotal')::numeric,v_line_original-v_line_combo),0));
    v_combo_total:=v_combo_total+v_line_combo;
    v_line_net_total:=v_line_net_total+v_line_net;
    IF v_index=v_last_positive_index THEN
      v_share:=v_remaining_coupon;
    ELSIF v_remaining_coupon<=0 OR v_line_net<=0 OR v_remaining_base<=0 THEN
      v_share:=0;
    ELSE
      v_share:=least(v_line_net,greatest(0,round(v_remaining_coupon*v_line_net/v_remaining_base,0)));
    END IF;
    v_share:=least(v_line_net,greatest(0,v_share));
    v_remaining_coupon:=greatest(0,v_remaining_coupon-v_share);
    v_remaining_base:=greatest(0,v_remaining_base-v_line_net);
    v_line_out:=v_input||jsonb_build_object(
      'discount_total',v_line_combo+v_share,
      'coupon_discount_total',v_share,
      'net_subtotal',greatest(0,v_line_net-v_share)
    );
    v_items:=v_items||v_line_out;
  END LOOP;
  IF v_remaining_coupon<>0 THEN
    RETURN jsonb_build_object('success',false,'code','QUOTE_INVALID','message','No se pudo distribuir exactamente el descuento del cupón.');
  END IF;
  IF round(v_combo_total,0)<>round((v_legacy_quote->>'discount_total')::numeric,0) THEN
    RETURN jsonb_build_object('success',false,'code','QUOTE_INVALID','message','La distribución de descuentos legacy no concilia.');
  END IF;
  IF round(v_line_net_total,0)<>round((v_legacy_quote->>'discounted_subtotal')::numeric,0) THEN
    RETURN jsonb_build_object('success',false,'code','QUOTE_INVALID','message','Los subtotales por línea no concilian con el subtotal del servidor.');
  END IF;
  v_total_discount:=v_combo_total+v_coupon_discount;
  v_subtotal:=greatest(0,v_original_subtotal-v_total_discount);
  v_destination_status:=v_legacy_quote->>'destination_status';
  IF v_destination_status IS NULL
     OR v_destination_status NOT IN ('matched_city','matched_zone','cali_free','fallback')
     OR v_legacy_quote->>'shipping_rule_cost' IS NULL THEN
    RETURN jsonb_build_object('success',false,'code','SHIPPING_UNAVAILABLE','message','La cotización de ciudad/zona no incluye una regla verificable.');
  END IF;
  v_normalized_city:=v_legacy_quote->>'normalized_city';
  v_rule_cost:=round((v_legacy_quote->>'shipping_rule_cost')::numeric,0);
  v_rule_threshold:=nullif(v_legacy_quote->>'shipping_rule_threshold','')::numeric;
  IF v_destination_status='cali_free' THEN
    v_shipping:=0;
  ELSIF v_rule_threshold IS NOT NULL AND v_subtotal>=v_rule_threshold THEN
    v_shipping:=0;
  ELSE
    v_shipping:=v_rule_cost;
  END IF;
  v_total:=v_subtotal+v_shipping;
  v_discounts:=coalesce(v_legacy_quote->'discounts','[]'::jsonb)||jsonb_build_array(jsonb_build_object(
    'id',v_coupon.id,'code',v_coupon.code,'discount_type',v_coupon.discount_type,
    'discount_value',v_coupon.discount_value,'minimum_subtotal',v_coupon.minimum_subtotal,
    'discount_total',v_coupon_discount,'coupon_discount_total',v_coupon_discount
  ));
  RETURN jsonb_build_object(
    'success',true,'original_subtotal',v_original_subtotal,'discount_total',v_total_discount,
    'discounted_subtotal',v_subtotal,'shipping',v_shipping,'total',v_total,
    'items',v_items,'discounts',v_discounts,'currency','COP',
    'coupon_id',v_coupon.id,'coupon_code',v_coupon.code,'coupon_discount_total',v_coupon_discount,
    'normalized_city',v_normalized_city,'destination_status',v_destination_status,
    'shipping_rule_id',v_legacy_quote->>'shipping_rule_id',
    'shipping_rule_scope',v_legacy_quote->>'shipping_rule_scope',
    'shipping_rule_name',v_legacy_quote->>'shipping_rule_name',
    'shipping_rule_cost',v_rule_cost,'shipping_rule_threshold',v_rule_threshold,
    'coupon',jsonb_build_object(
      'id',v_coupon.id,'code',v_coupon.code,'discount_type',v_coupon.discount_type,
      'discount_value',v_coupon.discount_value,'minimum_subtotal',v_coupon.minimum_subtotal,
      'global_limit',v_coupon.global_limit,'per_customer_limit',v_coupon.per_customer_limit,
      'starts_at',v_coupon.starts_at,'end_at',v_coupon.end_at,'enabled',v_coupon.enabled
    )
  );
EXCEPTION
  WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RETURN jsonb_build_object('success',false,'code','QUOTE_INVALID','message','El carrito o el cupón contienen un valor no válido.');
  WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_message=MESSAGE_TEXT;
    RETURN jsonb_build_object('success',false,'code','COUPON_QUOTE_FAILED','message','No se pudo verificar el cupón y la cotización.');
END;
$function$;
CREATE OR REPLACE FUNCTION public.cleanup_inventory_reservations()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r record;
  v_product public.products%ROWTYPE;
  v_variants jsonb;
  v_new_variants jsonb;
  v_total integer;
  v_found boolean;
BEGIN
  UPDATE public.inventory_reservations
  SET status = 'EXPIRED'
  WHERE lower(COALESCE(status, '')) = 'active'
    AND expires_at <= now();
  FOR r IN
    SELECT ir.id, ir.product_id, ir.quantity, ir.color, ir.size
    FROM public.inventory_reservations ir
    WHERE upper(COALESCE(ir.status, '')) IN ('PENDING', 'WHATSAPP_RESERVED')
      AND ir.expires_at <= now()
    ORDER BY ir.product_id, ir.id
    FOR UPDATE SKIP LOCKED
  LOOP
    SELECT * INTO v_product FROM public.products p WHERE p.id = r.product_id FOR UPDATE;
    IF NOT FOUND THEN CONTINUE; END IF;
    v_variants := COALESCE(v_product.variants, '[]'::jsonb);
    v_found := false;
    IF jsonb_typeof(v_variants) = 'array'
       AND jsonb_array_length(v_variants) > 0
       AND (COALESCE(trim(r.color), '') <> '' OR COALESCE(trim(r.size), '') <> '') THEN
      SELECT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_variants) x(value)
        WHERE lower(trim(COALESCE(x.value->>'color', ''))) = lower(trim(COALESCE(r.color, '')))
          AND lower(trim(COALESCE(x.value->>'size', ''))) = lower(trim(COALESCE(r.size, '')))
      ) INTO v_found;
      IF NOT v_found THEN CONTINUE; END IF;
      SELECT COALESCE(jsonb_agg(
        CASE
          WHEN lower(trim(COALESCE(x.value->>'color', ''))) = lower(trim(COALESCE(r.color, '')))
           AND lower(trim(COALESCE(x.value->>'size', ''))) = lower(trim(COALESCE(r.size, '')))
          THEN jsonb_set(x.value, '{stock}', to_jsonb(GREATEST(0, COALESCE((x.value->>'stock')::integer, 0) + r.quantity)), true)
          ELSE x.value
        END ORDER BY x.ordinality), '[]'::jsonb)
      INTO v_new_variants
      FROM jsonb_array_elements(v_variants) WITH ORDINALITY x(value, ordinality);
      SELECT COALESCE(SUM(GREATEST(0, COALESCE((x.value->>'stock')::integer, 0))), 0)::integer
      INTO v_total FROM jsonb_array_elements(v_new_variants) x(value);
      UPDATE public.products SET variants = v_new_variants, quantity = v_total WHERE id = r.product_id;
    ELSE
      UPDATE public.products
      SET quantity = GREATEST(0, COALESCE(quantity, 0)) + GREATEST(0, r.quantity)
      WHERE id = r.product_id;
    END IF;
    UPDATE public.inventory_reservations
    SET status = 'EXPIRED'
    WHERE id = r.id
      AND upper(COALESCE(status, '')) IN ('PENDING', 'WHATSAPP_RESERVED');
  END LOOP;
END;
$function$;
CREATE OR REPLACE FUNCTION public.release_inventory_reservation(p_reference text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  update public.inventory_reservations
     set status = 'RELEASED'
   where reference = p_reference
     and lower(coalesce(status,'')) = 'active';
end;
$function$;
