-- Reassert the owner-scoped catalog clear implementation in the migration history.
-- Disable the obsolete count-only v1 endpoint, whose historical body cleared shared combo rows globally.
BEGIN;

REVOKE ALL ON FUNCTION public.admin_catalog_clear_v1(integer) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_catalog_clear_v2(
  p_expected_count integer,
  p_expected_catalog jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_product_ids uuid[];
  v_expected integer;
  v_deleted integer := 0;
  v_deleted_profiles integer := 0;
  v_image_rows integer := 0;
  v_current_catalog jsonb;
BEGIN
  IF v_user_id IS NULL OR public.is_store_admin() IS DISTINCT FROM true THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'ADMIN_CATALOG_AUTH_REQUIRED';
  END IF;
  IF p_expected_count IS NULL OR p_expected_count < 0 OR p_expected_count > 10000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'ADMIN_CATALOG_INVALID_EXPECTED_COUNT';
  END IF;
  IF p_expected_catalog IS NULL
     OR jsonb_typeof(p_expected_catalog) IS DISTINCT FROM 'object'
     OR p_expected_catalog->>'format' IS DISTINCT FROM 'sirevya-catalog-backup'
     OR (p_expected_catalog->>'version')::integer IS DISTINCT FROM 1
     OR p_expected_catalog->>'owner_id' IS DISTINCT FROM v_user_id::text
     OR jsonb_typeof(p_expected_catalog->'tables'->'products') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_expected_catalog->'tables'->'products') <> p_expected_count THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'ADMIN_CATALOG_EXPECTED_SNAPSHOT_INVALID';
  END IF;
  IF pg_column_size(p_expected_catalog) > 8 * 1024 * 1024 THEN
    RAISE EXCEPTION USING ERRCODE = '54000', MESSAGE = 'ADMIN_CATALOG_BACKUP_DATA_TOO_LARGE';
  END IF;

  -- Match the checkout lock order: combo rules first, then product and related catalog/history tables.
  -- This freezes the database snapshot between verification and deletion without changing any data.
  LOCK TABLE public.storefront_product_combos IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.products, public.product_images, public.categories,
             public.product_cost_profiles, public.product_cost_history,
             public.sales, public.inventory_reservations
    IN SHARE ROW EXCLUSIVE MODE;

  v_current_catalog := public.admin_catalog_export_v1();
  IF (v_current_catalog - 'exported_at') IS DISTINCT FROM (p_expected_catalog - 'exported_at') THEN
    RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'ADMIN_CATALOG_BACKUP_STALE';
  END IF;

  SELECT coalesce(array_agg(p.id ORDER BY p.id), ARRAY[]::uuid[])
    INTO v_product_ids
    FROM public.products p
   WHERE p.user_id = v_user_id;

  v_expected := coalesce(cardinality(v_product_ids), 0);
  IF v_expected <> p_expected_count THEN
    RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'ADMIN_CATALOG_COUNT_CHANGED';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.inventory_reservations r
     WHERE r.product_id = ANY(v_product_ids)
       AND r.expires_at > now()
       AND r.status NOT IN ('CONVERTED', 'EXPIRED', 'RELEASED')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'ADMIN_CATALOG_ACTIVE_RESERVATIONS';
  END IF;

  SELECT count(*)::integer INTO v_image_rows
    FROM public.product_images i
   WHERE i.product_id = ANY(v_product_ids);

  DELETE FROM public.product_cost_profiles cp
   WHERE cp.user_id = v_user_id
     AND cp.product_id = ANY(v_product_ids);
  GET DIAGNOSTICS v_deleted_profiles = ROW_COUNT;

  -- Product-specific combo rows and product galleries are removed only by their product FK CASCADE.
  -- Shared category-pair rules, sales, reservations and product-cost history remain intact.
  DELETE FROM public.products p
   WHERE p.user_id = v_user_id
     AND p.id = ANY(v_product_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  IF v_deleted <> v_expected THEN
    RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'ADMIN_CATALOG_DELETE_COUNT_MISMATCH';
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'deleted_products', v_deleted,
    'deleted_gallery_rows', v_image_rows,
    'deleted_cost_profiles', v_deleted_profiles,
    'product_ids', to_jsonb(v_product_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_catalog_clear_v2(integer, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_catalog_clear_v2(integer, jsonb) TO authenticated;

COMMIT;
