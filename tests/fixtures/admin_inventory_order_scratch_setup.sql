\set ON_ERROR_STOP on
CREATE EXTENSION IF NOT EXISTS pgcrypto;
DO $$ BEGIN CREATE ROLE postgres NOLOGIN SUPERUSER; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
INSERT INTO auth.users(id) VALUES
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC;

CREATE TABLE public.store_settings(
 id smallint PRIMARY KEY,
 admin_user_id uuid NOT NULL REFERENCES auth.users(id),
 storefront_coupons_enabled boolean NOT NULL DEFAULT true
);
INSERT INTO public.store_settings(id,admin_user_id,storefront_coupons_enabled)
VALUES(1,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
CREATE TABLE public.orders(id uuid PRIMARY KEY);
CREATE TABLE public.storefront_cod_settings(id smallint PRIMARY KEY);
CREATE TABLE public.storefront_product_combos(id uuid PRIMARY KEY);
CREATE TABLE public.storefront_shipping_rule_destinations(id uuid PRIMARY KEY);
CREATE TABLE public.storefront_shipping_rules(id uuid PRIMARY KEY);
CREATE TABLE public.storefront_shipping_settings(id smallint PRIMARY KEY);
CREATE TABLE public.storefront_wompi_payment_attempts(id uuid PRIMARY KEY);
GRANT ALL PRIVILEGES ON TABLE
 public.orders, public.store_settings, public.storefront_cod_settings,
 public.storefront_product_combos, public.storefront_shipping_rule_destinations,
 public.storefront_shipping_rules, public.storefront_shipping_settings,
 public.storefront_wompi_payment_attempts TO PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.is_store_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,auth,pg_temp
AS $$ SELECT auth.uid() IS NOT NULL AND EXISTS(
 SELECT 1 FROM public.store_settings s WHERE s.id=1 AND s.admin_user_id=auth.uid()
) $$;
GRANT EXECUTE ON FUNCTION public.is_store_admin() TO authenticated;

CREATE TABLE public.products(
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES auth.users(id),
 code text NOT NULL,
 name text NOT NULL,
 quantity integer NOT NULL DEFAULT 0 CHECK (quantity>=0),
 sale_price numeric(14,2) NOT NULL DEFAULT 0 CHECK (sale_price>=0),
 cost_price numeric(14,2) NOT NULL DEFAULT 0 CHECK (cost_price>=0),
 variants jsonb NOT NULL DEFAULT '[]'::jsonb
);
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
CREATE POLICY products_admin_own ON public.products FOR ALL TO authenticated
 USING (public.is_store_admin() AND user_id=auth.uid())
 WITH CHECK (public.is_store_admin() AND user_id=auth.uid());
GRANT SELECT,INSERT,UPDATE,DELETE ON public.products TO authenticated;
CREATE TABLE public.web_orders(
 id uuid PRIMARY KEY,
 status text NOT NULL,
 payment_method text NOT NULL,
 inventory_state text NOT NULL DEFAULT 'legacy',
 inventory_reference text,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.web_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY web_orders_admin_read ON public.web_orders FOR SELECT TO authenticated USING(public.is_store_admin());
GRANT SELECT ON public.web_orders TO authenticated;
CREATE TABLE public.inventory_reservations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 reference text NOT NULL,
 product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
 quantity integer NOT NULL CHECK(quantity>0),
 color text NOT NULL DEFAULT '',
 size text NOT NULL DEFAULT '',
 expires_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'active',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inventory_reservations_reference_idx ON public.inventory_reservations(reference);
ALTER TABLE public.inventory_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.inventory_reservations FROM PUBLIC,anon,authenticated,service_role;

INSERT INTO public.products(id,user_id,code,name,quantity,sale_price,cost_price,variants) VALUES
 ('10000000-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','TEST-STOCK-BASE','Producto TEST sin variantes',10,20000,8000,'[]'),
 ('10000000-0000-4000-8000-000000000002','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','TEST-STOCK-VAR','Producto TEST variantes',7,30000,12000,'[{"color":"Rojo","size":"M","stock":4},{"color":"Azul","size":"S","stock":3}]'),
 ('10000000-0000-4000-8000-000000000003','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','TEST-STOCK-DUPVAR','Producto TEST variante ambigua',5,30000,12000,'[{"color":"Rojo","size":"M","stock":2},{"color":"rojo","size":"m","stock":3}]'),
 ('10000000-0000-4000-8000-000000000004','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','TEST-STOCK-DELETE','Producto TEST para borrado',4,10000,3000,'[]'),
 ('10000000-0000-4000-8000-000000000005','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','TEST-COD-CONVERT','Producto TEST COD confirmar',15,40000,17000,'[]'),
 ('10000000-0000-4000-8000-000000000006','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','TEST-COD-RELEASE','Producto TEST COD rechazar',9,40000,17000,'[]'),
 ('10000000-0000-4000-8000-000000000007','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','TEST-COD-RACE','Producto TEST COD carrera',5,40000,17000,'[]'),
 ('10000000-0000-4000-8000-000000000008','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','TEST-COD-EXPIRED','Producto TEST COD vencido',8,40000,17000,'[]'),
 ('10000000-0000-4000-8000-000000000009','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','TEST-COD-LEDGER','Producto TEST COD ledger drift',6,40000,17000,'[]'),
 ('10000000-0000-4000-8000-000000000010','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','TEST-WOMPI-UNTOUCHED','Producto TEST no COD',5,40000,17000,'[]'),
 ('10000000-0000-4000-8000-000000000011','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','TEST-COD-LEGACY','Producto TEST reserva legacy',5,40000,17000,'[]'),
 ('10000000-0000-4000-8000-000000000012','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','TEST-WHATSAPP-RESERVED','Producto TEST WhatsApp no COD',7,40000,17000,'[]'),
 ('10000000-0000-4000-8000-000000000013','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','TEST-FOREIGN-COST','Producto TEST de otro usuario',4,25000,9000,'[]');

INSERT INTO public.inventory_reservations(id,reference,product_id,quantity,color,size,expires_at,status) VALUES
 ('20000000-0000-4000-8000-000000000001','TEST-MOVEMENT-HOLD','10000000-0000-4000-8000-000000000001',4,'','','infinity'::timestamptz,'active'),
 ('20000000-0000-4000-8000-000000000002','TEST-VARIANT-HOLD','10000000-0000-4000-8000-000000000002',3,'Rojo','M','infinity'::timestamptz,'active'),
 ('20000000-0000-4000-8000-000000000003','TEST-COD-CONVERT','10000000-0000-4000-8000-000000000005',3,'','','infinity'::timestamptz,'active'),
 ('20000000-0000-4000-8000-000000000004','TEST-COD-REJECT','10000000-0000-4000-8000-000000000006',2,'','','infinity'::timestamptz,'active'),
 ('20000000-0000-4000-8000-000000000005','TEST-OTHER-RESERVATION','10000000-0000-4000-8000-000000000006',1,'','','infinity'::timestamptz,'active'),
 ('20000000-0000-4000-8000-000000000006','TEST-COD-RACE','10000000-0000-4000-8000-000000000007',2,'','','infinity'::timestamptz,'active'),
 ('20000000-0000-4000-8000-000000000007','TEST-COD-EXPIRED','10000000-0000-4000-8000-000000000008',1,'','',now()-interval '1 second','active'),
 ('20000000-0000-4000-8000-000000000008','TEST-COD-LEDGER-DRIFT','10000000-0000-4000-8000-000000000009',1,'','','infinity'::timestamptz,'CONVERTED'),
 ('20000000-0000-4000-8000-000000000009','TEST-COD-LEGACY','10000000-0000-4000-8000-000000000011',1,'','','infinity'::timestamptz,'PENDING'),
 ('20000000-0000-4000-8000-000000000010','TEST-WHATSAPP-RESERVED','10000000-0000-4000-8000-000000000012',1,'','','infinity'::timestamptz,'WHATSAPP_RESERVED');

INSERT INTO public.web_orders(id,status,payment_method,inventory_state,inventory_reference) VALUES
 ('30000000-0000-4000-8000-000000000001','pendiente','Contra entrega','reserved','TEST-COD-CONVERT'),
 ('30000000-0000-4000-8000-000000000002','pendiente','Contra entrega','reserved','TEST-COD-REJECT'),
 ('30000000-0000-4000-8000-000000000003','pendiente','Contra entrega','reserved','TEST-COD-RACE'),
 ('30000000-0000-4000-8000-000000000004','pendiente','Contra entrega','reserved','TEST-COD-EXPIRED'),
 ('30000000-0000-4000-8000-000000000005','pendiente','Contra entrega','converted','TEST-COD-LEDGER-DRIFT'),
 ('30000000-0000-4000-8000-000000000006','pendiente','wompi','legacy',NULL),
 ('30000000-0000-4000-8000-000000000007','pendiente','Contra entrega','reserved','TEST-COD-LEGACY'),
 ('30000000-0000-4000-8000-000000000008','pendiente','Contra entrega','reserved','TEST-WHATSAPP-RESERVED');

GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;
