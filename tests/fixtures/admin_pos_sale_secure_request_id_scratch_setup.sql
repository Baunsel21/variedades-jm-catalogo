-- Esquema sintético: variante de Sandbox, donde la RPC canónica de venta POS
-- ya recibe p_request_id y es idempotente por operation_key. No toca datos reales.
\set ON_ERROR_STOP on

-- Los roles existen en el clúster, pero son propios de cada base (rol, no login).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS auth;

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

CREATE TABLE public.products (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  category text NOT NULL,
  colors text[] DEFAULT ARRAY[]::text[],
  sizes text[] DEFAULT ARRAY[]::text[],
  variants jsonb,
  quantity integer NOT NULL DEFAULT 0,
  cost_price integer NOT NULL DEFAULT 0,
  sale_price integer NOT NULL DEFAULT 0,
  location text,
  description text,
  size_guide text,
  size_guide_image text,
  image_url text
);

CREATE TABLE public.sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  product_id uuid NOT NULL,
  product_code text,
  product_name text,
  quantity integer NOT NULL,
  sale_price integer,
  cost_price integer,
  sale_date date NOT NULL,
  color text NOT NULL DEFAULT '',
  size text NOT NULL DEFAULT '',
  variant_key text NOT NULL DEFAULT '',
  operation_key uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, operation_key)
);

CREATE FUNCTION public.is_store_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
  SELECT auth.uid() = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid
$$;

-- Réplica de la lógica observable de Sandbox: replay por operation_key,
-- rechazo de reutilización con otro payload y bloqueo por producto.
CREATE FUNCTION public.admin_register_inventory_sale_secure(
  p_product_id uuid,
  p_quantity integer,
  p_sale_date date,
  p_color text DEFAULT '',
  p_size text DEFAULT '',
  p_request_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_request uuid := coalesce(p_request_id, gen_random_uuid());
  v_prior public.sales%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_sale_id uuid;
BEGIN
  IF v_user IS NULL OR public.is_store_admin() IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('success', false, 'code', 'ADMIN_REQUIRED', 'message', 'Se requiere una sesión de administrador.');
  END IF;
  IF p_product_id IS NULL OR p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 100 OR p_sale_date IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'SALE_INPUT_INVALID', 'message', 'Datos de venta inválidos.');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_user::text || ':sale:' || v_request::text, 0));
  SELECT * INTO v_prior FROM public.sales WHERE user_id = v_user AND operation_key = v_request;
  IF FOUND THEN
    IF v_prior.product_id = p_product_id AND v_prior.quantity = p_quantity AND v_prior.sale_date = p_sale_date
       AND v_prior.color = coalesce(p_color, '') AND v_prior.size = coalesce(p_size, '') THEN
      RETURN jsonb_build_object('success', true, 'idempotent_replay', true, 'sale_id', v_prior.id,
        'message', 'La venta ya se registró; no se volvió a descontar inventario.');
    END IF;
    RETURN jsonb_build_object('success', false, 'code', 'SALE_REQUEST_ID_REUSED', 'message', 'El identificador de solicitud ya fue usado para otra venta.');
  END IF;
  SELECT * INTO v_product FROM public.products WHERE id = p_product_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'PRODUCT_NOT_OWNED', 'message', 'El producto no existe.');
  END IF;
  IF v_product.quantity < p_quantity THEN
    RETURN jsonb_build_object('success', false, 'code', 'INSUFFICIENT_UNRESERVED_STOCK', 'message', 'Stock insuficiente.');
  END IF;
  UPDATE public.products SET quantity = quantity - p_quantity WHERE id = p_product_id;
  INSERT INTO public.sales(user_id, product_id, product_code, product_name, quantity, sale_price, cost_price, sale_date, color, size, operation_key)
  VALUES (v_user, p_product_id, v_product.code, v_product.name, p_quantity, v_product.sale_price, v_product.cost_price, p_sale_date, coalesce(p_color, ''), coalesce(p_size, ''), v_request)
  RETURNING id INTO v_sale_id;
  RETURN jsonb_build_object('success', true, 'sale_id', v_sale_id, 'message', 'Venta registrada.');
END
$$;

REVOKE EXECUTE ON FUNCTION public.admin_register_inventory_sale_secure(uuid, integer, date, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.products, public.sales TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_register_inventory_sale_secure(uuid, integer, date, text, text, uuid) TO authenticated;

INSERT INTO public.products(id, user_id, code, name, category, quantity, cost_price, sale_price)
VALUES ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'TEST-101', 'Producto sintético 6 arg', 'Pruebas', 3, 10000, 25000);
