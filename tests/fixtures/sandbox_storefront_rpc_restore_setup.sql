DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'CREATE ROLE anon NOLOGIN'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'CREATE ROLE authenticated NOLOGIN'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN EXECUTE 'CREATE ROLE service_role NOLOGIN'; END IF;
END;
$roles$;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;

CREATE TABLE public.store_settings(
  id smallint PRIMARY KEY CHECK(id=1),
  admin_user_id uuid NOT NULL,
  storefront_coupons_enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE public.products(
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  name text NOT NULL,
  category text NOT NULL,
  quantity integer NOT NULL DEFAULT 0,
  sale_price numeric NOT NULL DEFAULT 0,
  variants jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE TABLE public.storefront_cod_settings(
  id smallint PRIMARY KEY CHECK(id=1),
  enabled boolean NOT NULL DEFAULT true,
  allowed_cities text[] NOT NULL DEFAULT ARRAY['Cali']::text[],
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
CREATE TABLE public.storefront_product_combos(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_type text NOT NULL DEFAULT 'product_pair',
  product_a_id uuid REFERENCES public.products(id) ON DELETE CASCADE,
  product_b_id uuid REFERENCES public.products(id) ON DELETE CASCADE,
  category_a text,
  category_b text,
  title varchar(90) NOT NULL DEFAULT 'Completa el look',
  message varchar(240) NOT NULL DEFAULT 'Combina estos productos para completar tu estilo.',
  button_label varchar(32) NOT NULL DEFAULT 'Ver combinación',
  enabled boolean NOT NULL DEFAULT false,
  start_at timestamptz,
  end_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  discount_type text NOT NULL DEFAULT 'none',
  discount_value numeric(12,2) NOT NULL DEFAULT 0,
  combo_price numeric(12,2),
  display_location text NOT NULL DEFAULT 'home',
  display_category text,
  priority integer NOT NULL DEFAULT 0,
  time_zone text NOT NULL DEFAULT 'America/Bogota',
  CHECK(rule_type IN ('product_pair','category_pair')),
  CHECK(product_a_id IS DISTINCT FROM product_b_id OR rule_type='category_pair'),
  CHECK(discount_type IN ('none','percent','fixed_amount','combo_price')),
  CHECK(display_location IN ('home','category','both')),
  CHECK(priority BETWEEN 0 AND 1000),
  CHECK(time_zone='America/Bogota')
);
CREATE FUNCTION public.sirevya_normalize_combo_category(p_value text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(regexp_replace(btrim(coalesce(p_value,'')),'\\s+',' ','g'))
$$;
CREATE FUNCTION public.get_public_catalog()
RETURNS TABLE(id uuid,category text,quantity integer,variants jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public','pg_temp' AS $$
  SELECT p.id,p.category,p.quantity,p.variants FROM public.products p
  WHERE p.user_id=(SELECT s.admin_user_id FROM public.store_settings s WHERE s.id=1)
$$;

-- Implementación mínima de fixture que conserva el defecto pre-normalización:
-- sirve para probar que el wrapper valida el destino antes de delegar.
CREATE FUNCTION public.normalize_storefront_delivery_city(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'pg_catalog'
AS $function$
  SELECT btrim(regexp_replace(
    regexp_replace(normalize(lower(btrim(coalesce(p_value,''))),NFD),U&'[\0300-\036f]','','g'),
    '[[:space:],.]+',' ','g'
  ));
$function$;
REVOKE ALL ON FUNCTION public.normalize_storefront_delivery_city(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.get_storefront_cart_quote(p_items jsonb,p_city text DEFAULT ''::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
DECLARE
  v_city text:=btrim(coalesce(p_city,''));
  v_normalized_city text;
BEGIN
  IF v_city='' THEN
    RETURN jsonb_build_object('success',false,'message','Selecciona tu ciudad para calcular el envío correctamente.');
  END IF;
  v_normalized_city:=public.normalize_storefront_delivery_city(v_city);
  IF v_normalized_city IN ('cali','santiago de cali','cali valle del cauca') THEN
    RETURN jsonb_build_object('success',true,'city',v_normalized_city,'shipping',0,
                              'destination_status','cali_free','fixture_implementation','city-aware-quote');
  END IF;
  RETURN jsonb_build_object('success',true,'city',v_normalized_city,'shipping',15000,
                            'destination_status','fallback','fixture_implementation','city-aware-quote');
END;
$function$;
REVOKE ALL ON FUNCTION public.get_storefront_cart_quote(jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote(jsonb,text) TO anon,authenticated,service_role;

CREATE FUNCTION public.get_storefront_cart_quote_with_coupon(
  p_items jsonb,p_city text,p_coupon_code text,p_customer_email text,p_customer_phone text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog','public','pg_temp'
AS $function$
DECLARE
  v_quote jsonb;
BEGIN
  v_quote:=public.get_storefront_cart_quote(p_items,p_city);
  IF coalesce((v_quote->>'success')::boolean,false) IS DISTINCT FROM true THEN
    RETURN v_quote||jsonb_build_object('code','QUOTE_INVALID');
  END IF;
  RETURN v_quote||jsonb_build_object('coupon_id',NULL,'coupon_code',NULL,'coupon_discount_total',0);
END;
$function$;
REVOKE ALL ON FUNCTION public.get_storefront_cart_quote_with_coupon(jsonb,text,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_storefront_cart_quote_with_coupon(jsonb,text,text,text,text)
  TO anon,authenticated,service_role;

INSERT INTO auth.users(id) VALUES
 ('00000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-000000000002');
INSERT INTO public.store_settings(id,admin_user_id) VALUES
 (1,'00000000-0000-4000-8000-000000000001');
INSERT INTO public.storefront_cod_settings(id,enabled,allowed_cities) VALUES
 (1,true,ARRAY['*']::text[]);
INSERT INTO public.products(id,user_id,name,category,quantity,sale_price,variants) VALUES
 ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001','Prueba A','Vestuario',4,2000,'[{"color":"Negro","size":"M","stock":4}]'::jsonb),
 ('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000001','Prueba B','Accesorios',2,3000,'[]'::jsonb);
