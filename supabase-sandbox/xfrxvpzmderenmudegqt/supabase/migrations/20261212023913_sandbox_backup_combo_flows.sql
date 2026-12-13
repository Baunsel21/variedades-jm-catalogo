-- Sandbox catalog archive compatibility for configurable combos
CREATE OR REPLACE FUNCTION public.admin_catalog_restore_v1(p_catalog jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
  IF EXISTS (SELECT 1 FROM public.products p WHERE p.user_id = v_user_id)
     OR EXISTS (SELECT 1 FROM public.storefront_product_combos) THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'ADMIN_CATALOG_RESTORE_REQUIRES_EMPTY_CATALOG';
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
$function$

