-- Sandbox-only commercial admin relations. Creates empty, least-privilege tables;
-- it does not backfill, rewrite, or delete existing product/order/inventory rows.
DO $preflight$
BEGIN
  IF to_regclass('public.products') IS NULL
     OR to_regclass('public.web_orders') IS NULL
     OR to_regclass('public.inventory_reservations') IS NULL
     OR to_regprocedure('auth.uid()') IS NULL
     OR to_regprocedure('public.is_store_admin()') IS NULL THEN
    RAISE EXCEPTION 'SANDBOX_ADMIN_CORE_PREFLIGHT_REQUIRED_RELATION_OR_ADMIN_GUARD_MISSING';
  END IF;
  IF to_regclass('public.clients') IS NOT NULL
     OR to_regclass('public.sales') IS NOT NULL
     OR to_regclass('public.inventory_movements') IS NOT NULL THEN
    RAISE EXCEPTION 'SANDBOX_ADMIN_CORE_PREFLIGHT_RELATION_ALREADY_EXISTS_RECONCILE_BEFORE_APPLY';
  END IF;
END;
$preflight$;

CREATE TABLE public.clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  phone text NOT NULL DEFAULT '' CHECK (length(phone) <= 60),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX clients_user_name_idx ON public.clients(user_id, lower(name), id);
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.clients FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.clients TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.clients TO service_role;
CREATE POLICY clients_admin_select ON public.clients FOR SELECT TO authenticated
  USING (public.is_store_admin() AND user_id=auth.uid());
CREATE POLICY clients_admin_insert ON public.clients FOR INSERT TO authenticated
  WITH CHECK (public.is_store_admin() AND user_id=auth.uid());
CREATE POLICY clients_admin_update ON public.clients FOR UPDATE TO authenticated
  USING (public.is_store_admin() AND user_id=auth.uid())
  WITH CHECK (public.is_store_admin() AND user_id=auth.uid());
CREATE POLICY clients_admin_delete ON public.clients FOR DELETE TO authenticated
  USING (public.is_store_admin() AND user_id=auth.uid());

CREATE TABLE public.sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  client_id uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  product_code text NOT NULL CHECK (length(product_code) <= 120),
  product_name text NOT NULL CHECK (length(product_name) BETWEEN 1 AND 240),
  quantity integer NOT NULL CHECK (quantity > 0),
  sale_price numeric(14,2) NOT NULL CHECK (sale_price >= 0),
  cost_price numeric(14,2) NOT NULL CHECK (cost_price >= 0),
  sale_date date NOT NULL DEFAULT current_date,
  color text NOT NULL DEFAULT '' CHECK (length(color) <= 120),
  size text NOT NULL DEFAULT '' CHECK (length(size) <= 120),
  variant_key text NOT NULL DEFAULT '' CHECK (length(variant_key) <= 240),
  operation_key uuid,
  archived_at timestamptz,
  archived_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  archive_batch_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sales_user_operation_key_unique UNIQUE(user_id,operation_key)
);
CREATE INDEX sales_user_created_idx ON public.sales(user_id,created_at DESC,id DESC);
CREATE INDEX sales_user_date_idx ON public.sales(user_id,sale_date DESC,id DESC);
CREATE INDEX sales_active_user_created_idx ON public.sales(user_id,created_at DESC) WHERE archived_at IS NULL;
ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sales FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.sales TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sales TO service_role;
CREATE POLICY sales_admin_read ON public.sales FOR SELECT TO authenticated
  USING (public.is_store_admin() AND user_id=auth.uid());

CREATE TABLE public.inventory_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  related_sale_id uuid REFERENCES public.sales(id) ON DELETE SET NULL,
  product_code text NOT NULL CHECK (length(product_code) <= 120),
  product_name text NOT NULL CHECK (length(product_name) BETWEEN 1 AND 240),
  type text NOT NULL CHECK (type IN ('entrada','salida','ajuste')),
  quantity integer NOT NULL CHECK (quantity > 0),
  stock_after integer NOT NULL CHECK (stock_after >= 0),
  motive text NOT NULL DEFAULT '' CHECK (length(motive) <= 300),
  color text NOT NULL DEFAULT '' CHECK (length(color) <= 120),
  size text NOT NULL DEFAULT '' CHECK (length(size) <= 120),
  operation_key uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT inventory_movements_user_operation_key_unique UNIQUE(user_id,operation_key)
);
CREATE INDEX inventory_movements_user_created_idx ON public.inventory_movements(user_id,created_at DESC,id DESC);
CREATE INDEX inventory_movements_product_created_idx ON public.inventory_movements(product_id,created_at DESC,id DESC);
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.inventory_movements FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.inventory_movements TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.inventory_movements TO service_role;
CREATE POLICY inventory_movements_admin_read ON public.inventory_movements FOR SELECT TO authenticated
  USING (public.is_store_admin() AND user_id=auth.uid());

COMMENT ON TABLE public.clients IS 'Sandbox admin clients; owner-scoped and visible only to the configured store administrator.';
COMMENT ON TABLE public.sales IS 'POS sale snapshots; writes are restricted to authenticated administrator RPCs, with reversible archive fields.';
COMMENT ON TABLE public.inventory_movements IS 'Append-only inventory ledger; browser roles are read-only and stock changes use atomic administrator RPCs.';
NOTIFY pgrst, 'reload schema';
