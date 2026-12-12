-- Include multi-step combo configuration in the local catalog archive and atomic clear/restore.
CREATE OR REPLACE FUNCTION public.admin_catalog_export_v1()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_products jsonb;
  v_product_images jsonb;
  v_categories jsonb;
  v_cost_profiles jsonb;
  v_cost_history_links jsonb;
  v_combos jsonb;
  v_sales_links jsonb;
  v_reservation_links jsonb;
BEGIN
  IF v_user_id IS NULL OR public.is_store_admin() IS DISTINCT FROM true THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'ADMIN_CATALOG_AUTH_REQUIRED';
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.id), '[]'::jsonb)
    INTO v_products
    FROM public.products p
   WHERE p.user_id = v_user_id;

  SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.product_id, i.sort_order, i.id), '[]'::jsonb)
    INTO v_product_images
    FROM public.product_images i
    JOIN public.products p ON p.id = i.product_id
   WHERE p.user_id = v_user_id;

  SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.sort_order, c.id), '[]'::jsonb)
    INTO v_categories
    FROM public.categories c;

  SELECT coalesce(jsonb_agg(to_jsonb(cp) ORDER BY cp.product_id, cp.variant_key, cp.id), '[]'::jsonb)
    INTO v_cost_profiles
    FROM public.product_cost_profiles cp
   WHERE cp.user_id = v_user_id
     AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = cp.product_id AND p.user_id = v_user_id);

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'product_id', h.product_id)), '[]'::jsonb)
    INTO v_cost_history_links
    FROM public.product_cost_history h
   WHERE h.user_id = v_user_id
     AND h.product_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = h.product_id AND p.user_id = v_user_id);

  -- Only product-pair rules belonging entirely to this administrator's catalog
  -- are part of this archive. Shared category-pair rules are never exported/deleted.
  SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.priority, c.created_at, c.id), '[]'::jsonb)
    INTO v_combos
    FROM public.storefront_product_combos c
   WHERE (
       (c.rule_type = 'product_pair'
        AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = c.product_a_id AND p.user_id = v_user_id)
        AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = c.product_b_id AND p.user_id = v_user_id))
       OR
       (c.rule_type = 'flow_steps'
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(coalesce(c.steps,'[]'::jsonb)) step(value)
           WHERE step.value->>'selection_type'='product'
             AND NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id=(step.value->>'product_id')::uuid AND p.user_id=v_user_id)
        ))
     );

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'product_id', s.product_id) ORDER BY s.id), '[]'::jsonb)
    INTO v_sales_links
    FROM public.sales s
   WHERE s.user_id = v_user_id
     AND s.product_id IN (SELECT p.id FROM public.products p WHERE p.user_id = v_user_id);

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'product_id', r.product_id) ORDER BY r.id), '[]'::jsonb)
    INTO v_reservation_links
    FROM public.inventory_reservations r
   WHERE r.product_id IN (SELECT p.id FROM public.products p WHERE p.user_id = v_user_id);

  RETURN jsonb_build_object(
    'format', 'sirevya-catalog-backup',
    'version', 1,
    'exported_at', now(),
    'owner_id', v_user_id,
    'tables', jsonb_build_object(
      'products', v_products,
      'product_images', v_product_images,
      'categories', v_categories,
      'product_cost_profiles', v_cost_profiles,
      'product_cost_history_links', v_cost_history_links,
      'storefront_product_combos', v_combos,
      'sales_product_links', v_sales_links,
      'inventory_reservation_links', v_reservation_links
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_catalog_clear_v1(p_expected_count integer)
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
BEGIN
  IF v_user_id IS NULL OR public.is_store_admin() IS DISTINCT FROM true THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'ADMIN_CATALOG_AUTH_REQUIRED';
  END IF;
  IF p_expected_count IS NULL OR p_expected_count < 0 OR p_expected_count > 10000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'ADMIN_CATALOG_INVALID_EXPECTED_COUNT';
  END IF;

  LOCK TABLE public.products IN SHARE ROW EXCLUSIVE MODE;

  SELECT coalesce(array_agg(p.id ORDER BY p.id), ARRAY[]::uuid[])
    INTO v_product_ids
    FROM public.products p
   WHERE p.user_id = v_user_id;

  v_expected := coalesce(cardinality(v_product_ids), 0);
  IF v_expected <> p_expected_count THEN
    RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'ADMIN_CATALOG_COUNT_CHANGED';
  END IF;
  -- Never clear a product while an unexpired non-terminal reservation still exists.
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

  -- Flow rules have no product FK and must be cleared with the catalog they belong to.
  DELETE FROM public.storefront_product_combos WHERE rule_type='flow_steps';

  -- Product-specific combo rows are removed only by their existing product FK
  -- ON DELETE CASCADE. Shared category-pair rules remain untouched.
  -- Sales and reservation rows are preserved by ON DELETE SET NULL.
  -- Product-cost history is preserved by ON DELETE SET NULL.
  -- Product images are removed by their existing CASCADE constraint.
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

CREATE OR REPLACE FUNCTION public.admin_catalog_restore_v1(p_catalog jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_products integer := 0;
  v_images integer := 0;
  v_profiles integer := 0;
  v_combos integer := 0;
  v_sales_links integer := 0;
  v_reservation_links integer := 0;
  v_history_links integer := 0;
  v_products_json jsonb;
  v_images_json jsonb;
  v_profiles_json jsonb;
  v_combos_json jsonb;
BEGIN
  IF v_user_id IS NULL OR public.is_store_admin() IS DISTINCT FROM true THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'ADMIN_CATALOG_AUTH_REQUIRED';
  END IF;
  IF p_catalog IS NULL
     OR jsonb_typeof(p_catalog) IS DISTINCT FROM 'object'
     OR p_catalog->>'format' IS DISTINCT FROM 'sirevya-catalog-backup'
     OR (p_catalog->>'version')::integer IS DISTINCT FROM 1
     OR p_catalog->>'owner_id' IS DISTINCT FROM v_user_id::text
     OR jsonb_typeof(p_catalog->'tables') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'ADMIN_CATALOG_BACKUP_FORMAT_INVALID';
  END IF;
  IF pg_column_size(p_catalog) > 8 * 1024 * 1024 THEN
    RAISE EXCEPTION USING ERRCODE = '54000', MESSAGE = 'ADMIN_CATALOG_BACKUP_DATA_TOO_LARGE';
  END IF;

  v_products_json := coalesce(p_catalog->'tables'->'products', '[]'::jsonb);
  v_images_json := coalesce(p_catalog->'tables'->'product_images', '[]'::jsonb);
  v_profiles_json := coalesce(p_catalog->'tables'->'product_cost_profiles', '[]'::jsonb);
  v_combos_json := coalesce(p_catalog->'tables'->'storefront_product_combos', '[]'::jsonb);

  IF jsonb_typeof(v_products_json) IS DISTINCT FROM 'array'
     OR jsonb_typeof(v_images_json) IS DISTINCT FROM 'array'
     OR jsonb_typeof(v_profiles_json) IS DISTINCT FROM 'array'
     OR jsonb_typeof(v_combos_json) IS DISTINCT FROM 'array'
     OR jsonb_typeof(coalesce(p_catalog->'tables'->'categories', '[]'::jsonb)) IS DISTINCT FROM 'array'
     OR jsonb_typeof(coalesce(p_catalog->'tables'->'sales_product_links', '[]'::jsonb)) IS DISTINCT FROM 'array'
     OR jsonb_typeof(coalesce(p_catalog->'tables'->'inventory_reservation_links', '[]'::jsonb)) IS DISTINCT FROM 'array'
     OR jsonb_typeof(coalesce(p_catalog->'tables'->'product_cost_history_links', '[]'::jsonb)) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'ADMIN_CATALOG_BACKUP_ARRAY_INVALID';
  END IF;

  v_products := jsonb_array_length(v_products_json);
  IF v_products < 1 OR v_products > 10000
     OR jsonb_array_length(v_images_json) > 50000
     OR jsonb_array_length(v_profiles_json) > 50000
     OR jsonb_array_length(v_combos_json) > 5000 THEN
    RAISE EXCEPTION USING ERRCODE = '54000', MESSAGE = 'ADMIN_CATALOG_BACKUP_ROW_LIMIT_EXCEEDED';
  END IF;

  -- Reject forged cross-owner references before a SECURITY DEFINER restore writes any row.
  IF EXISTS (
       SELECT 1 FROM jsonb_to_recordset(v_images_json) AS i(product_id uuid)
        WHERE NOT EXISTS (
          SELECT 1 FROM jsonb_to_recordset(v_products_json) AS p(id uuid) WHERE p.id = i.product_id
        )
     )
     OR EXISTS (
       SELECT 1 FROM jsonb_to_recordset(v_profiles_json) AS cp(product_id uuid)
        WHERE NOT EXISTS (
          SELECT 1 FROM jsonb_to_recordset(v_products_json) AS p(id uuid) WHERE p.id = cp.product_id
        )
     )
     OR EXISTS (
       SELECT 1
         FROM jsonb_to_recordset(v_combos_json) AS c(product_a_id uuid, product_b_id uuid, steps jsonb)
        WHERE (c.product_a_id IS NOT NULL AND NOT EXISTS (
                 SELECT 1 FROM jsonb_to_recordset(v_products_json) AS p(id uuid) WHERE p.id = c.product_a_id
               ))
           OR (c.product_b_id IS NOT NULL AND NOT EXISTS (
                 SELECT 1 FROM jsonb_to_recordset(v_products_json) AS p(id uuid) WHERE p.id = c.product_b_id
               ))
           OR EXISTS (
              SELECT 1 FROM jsonb_array_elements(coalesce(c.steps,'[]'::jsonb)) step(value)
               WHERE step.value->>'selection_type'='product'
                 AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset(v_products_json) AS p(id uuid)
                                  WHERE p.id::text=step.value->>'product_id')
           )
     ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'ADMIN_CATALOG_BACKUP_FOREIGN_REFERENCE_INVALID';
  END IF;

  LOCK TABLE public.products IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM public.products p WHERE p.user_id = v_user_id) THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'ADMIN_CATALOG_RESTORE_REQUIRES_EMPTY_CATALOG';
  END IF;
  -- Category-pair rules are shared configuration and intentionally survive a clear.
  -- Reject only ID collisions with product-pair rules included in this backup.
  IF EXISTS (
    SELECT 1 FROM public.storefront_product_combos existing
    JOIN jsonb_to_recordset(v_combos_json) AS archived(id uuid) ON archived.id = existing.id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'ADMIN_CATALOG_RESTORE_COMBO_ID_CONFLICT';
  END IF;

  -- Restore category labels/order without deleting categories created after the backup.
  INSERT INTO public.categories (name, sort_order)
  SELECT c.name, coalesce(c.sort_order, 0)
    FROM jsonb_to_recordset(coalesce(p_catalog->'tables'->'categories', '[]'::jsonb))
      AS c(name text, sort_order integer)
   WHERE nullif(btrim(c.name), '') IS NOT NULL
  ON CONFLICT (name) DO UPDATE SET sort_order = EXCLUDED.sort_order;

  INSERT INTO public.products (
    id, user_id, code, name, category, quantity, cost_price, sale_price, location,
    image_url, created_at, colors, sizes, variants, description, size_guide, size_guide_image
  )
  SELECT p.id, v_user_id, p.code, p.name, p.category, p.quantity, p.cost_price, p.sale_price, p.location,
         p.image_url, coalesce(p.created_at, now()), coalesce(p.colors, ARRAY[]::text[]),
         coalesce(p.sizes, ARRAY[]::text[]), coalesce(p.variants, '[]'::jsonb),
         coalesce(p.description, ''), coalesce(p.size_guide, ''), coalesce(p.size_guide_image, '')
    FROM jsonb_to_recordset(v_products_json) AS p(
      id uuid, code text, name text, category text, quantity integer, cost_price numeric, sale_price numeric,
      location text, image_url text, created_at timestamptz, colors text[], sizes text[], variants jsonb,
      description text, size_guide text, size_guide_image text
    );
  GET DIAGNOSTICS v_products = ROW_COUNT;

  INSERT INTO public.product_images (id, product_id, user_id, image_path, sort_order, created_at)
  SELECT coalesce(i.id, gen_random_uuid()), i.product_id, v_user_id, i.image_path,
         coalesce(i.sort_order, 0), coalesce(i.created_at, now())
    FROM jsonb_to_recordset(v_images_json) AS i(
      id uuid, product_id uuid, image_path text, sort_order integer, created_at timestamptz
    );
  GET DIAGNOSTICS v_images = ROW_COUNT;

  INSERT INTO public.product_cost_profiles (
    id, user_id, product_id, variant_key, purchase_cost, import_cost, other_cost, effective_from, created_at, updated_at
  )
  SELECT coalesce(cp.id, gen_random_uuid()), v_user_id, cp.product_id, coalesce(cp.variant_key, ''),
         cp.purchase_cost, cp.import_cost, cp.other_cost, cp.effective_from,
         coalesce(cp.created_at, now()), coalesce(cp.updated_at, now())
    FROM jsonb_to_recordset(v_profiles_json) AS cp(
      id uuid, product_id uuid, variant_key text, purchase_cost numeric, import_cost numeric,
      other_cost numeric, effective_from date, created_at timestamptz, updated_at timestamptz
    );
  GET DIAGNOSTICS v_profiles = ROW_COUNT;

  -- Reattach the preserved sales, reservation and cost-history records to the restored product IDs.
  UPDATE public.sales s
     SET product_id = l.product_id
    FROM jsonb_to_recordset(coalesce(p_catalog->'tables'->'sales_product_links', '[]'::jsonb))
      AS l(id uuid, product_id uuid)
   WHERE s.id = l.id
     AND s.user_id = v_user_id
     AND s.product_id IS NULL
     AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = l.product_id AND p.user_id = v_user_id);
  GET DIAGNOSTICS v_sales_links = ROW_COUNT;

  UPDATE public.inventory_reservations r
     SET product_id = l.product_id
    FROM jsonb_to_recordset(coalesce(p_catalog->'tables'->'inventory_reservation_links', '[]'::jsonb))
      AS l(id uuid, product_id uuid)
   WHERE r.id = l.id
     AND r.product_id IS NULL
     AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = l.product_id AND p.user_id = v_user_id);
  GET DIAGNOSTICS v_reservation_links = ROW_COUNT;

  UPDATE public.product_cost_history h
     SET product_id = l.product_id
    FROM jsonb_to_recordset(coalesce(p_catalog->'tables'->'product_cost_history_links', '[]'::jsonb))
      AS l(id uuid, product_id uuid)
   WHERE h.id = l.id
     AND h.user_id = v_user_id
     AND h.product_id IS NULL
     AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = l.product_id AND p.user_id = v_user_id);
  GET DIAGNOSTICS v_history_links = ROW_COUNT;

  INSERT INTO public.storefront_product_combos (
    id, rule_type, product_a_id, product_b_id, title, message, button_label, enabled,
    start_at, end_at, created_at, updated_at, updated_by, category_a, category_b,
    discount_type, discount_value, combo_price, display_location, display_category, priority, time_zone, steps
  )
  SELECT coalesce(c.id, gen_random_uuid()), coalesce(c.rule_type, 'product_pair'), c.product_a_id, c.product_b_id,
         coalesce(c.title, 'Completa el look'), coalesce(c.message, ''),
         coalesce(c.button_label, 'Ver combinación'), coalesce(c.enabled, false),
         c.start_at, c.end_at, coalesce(c.created_at, now()), coalesce(c.updated_at, now()), v_user_id,
         c.category_a, c.category_b, coalesce(c.discount_type, 'none'), coalesce(c.discount_value, 0),
         c.combo_price, coalesce(c.display_location, 'home'), c.display_category,
         coalesce(c.priority, 0), coalesce(c.time_zone, 'America/Bogota'),coalesce(c.steps,'[]'::jsonb)
    FROM jsonb_to_recordset(v_combos_json) AS c(
      id uuid, rule_type text, product_a_id uuid, product_b_id uuid, title varchar, message varchar,
      button_label varchar, enabled boolean, start_at timestamptz, end_at timestamptz, created_at timestamptz,
      updated_at timestamptz, category_a text, category_b text, discount_type text, discount_value numeric,
      combo_price numeric, display_location text, display_category text, priority integer, time_zone text,steps jsonb
    );
  GET DIAGNOSTICS v_combos = ROW_COUNT;

  -- Keep the categories identity sequence ahead of any newly restored labels.
  PERFORM setval(
    pg_get_serial_sequence('public.categories', 'id'),
    greatest(coalesce((SELECT max(id) FROM public.categories), 1), 1),
    true
  );

  RETURN jsonb_build_object(
    'success', true,
    'restored_products', v_products,
    'restored_gallery_rows', v_images,
    'restored_cost_profiles', v_profiles,
    'restored_combos', v_combos,
    'reattached_sales', v_sales_links,
    'reattached_reservations', v_reservation_links,
    'reattached_cost_history', v_history_links
  );
END;
$$;
COMMENT ON FUNCTION public.admin_catalog_export_v1() IS
  'Admin-only catalog snapshot for local ZIP backup. Includes product rows, image references, all store categories and reversible historical links; no persistent cloud copy is created.';
COMMENT ON FUNCTION public.admin_catalog_clear_v1(integer) IS
  'Admin-only catalog clear after local backup. Preserves sales, reservations and product-cost history; removes only product-specific combo rules via product FK cascade.';
COMMENT ON FUNCTION public.admin_catalog_restore_v1(jsonb) IS
  'Admin-only restore of a previously exported catalog snapshot after image files have been restored to R2. Requires an empty catalog and preserves shared category-pair rules.';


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

  -- Configurable flows are catalog-specific; remove them as part of the exact backed-up clear.
  DELETE FROM public.storefront_product_combos WHERE rule_type='flow_steps';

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

COMMENT ON FUNCTION public.admin_catalog_clear_v2(integer, jsonb) IS
  'Admin-only atomic catalog clear. Requires an exact current catalog snapshot from a verified local ZIP; locks catalog/history tables, preserves shared category rules and historical rows, and rejects stale backups.';

