BEGIN;

-- Paginación real del historial de ventas: la base filtra y ordena POS/COD/Wompi,
-- devuelve solo la página solicitada y mantiene opciones/facetas como metadatos.
-- No modifica filas, tablas, políticas, RLS ni inventario.
CREATE OR REPLACE FUNCTION public.admin_list_sales_history(
  p_limit integer DEFAULT 100,
  p_offset integer DEFAULT 0,
  p_search text DEFAULT NULL,
  p_date date DEFAULT NULL,
  p_from_date date DEFAULT NULL,
  p_to_date date DEFAULT NULL,
  p_source text DEFAULT NULL,
  p_status text DEFAULT NULL,
  p_payment text DEFAULT NULL,
  p_product text DEFAULT NULL,
  p_category text DEFAULT NULL,
  p_client text DEFAULT NULL,
  p_reference text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 100);
  v_offset integer := least(greatest(coalesce(p_offset, 0), 0), 1000000);
  v_search text;
  v_source text;
  v_status text;
  v_payment text;
  v_product text;
  v_category text;
  v_client text;
  v_reference text;
  v_result jsonb;
BEGIN
  IF v_user_id IS NULL OR public.is_store_admin() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;

  v_search := btrim(regexp_replace(regexp_replace(normalize(lower(btrim(coalesce(p_search, ''))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g'));
  v_source := lower(btrim(coalesce(p_source, '')));
  v_status := btrim(regexp_replace(regexp_replace(normalize(lower(btrim(coalesce(p_status, ''))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g'));
  v_payment := btrim(regexp_replace(regexp_replace(normalize(lower(btrim(coalesce(p_payment, ''))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g'));
  v_product := btrim(regexp_replace(regexp_replace(normalize(lower(btrim(coalesce(p_product, ''))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g'));
  v_category := btrim(regexp_replace(regexp_replace(normalize(lower(btrim(coalesce(p_category, ''))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g'));
  v_client := btrim(regexp_replace(regexp_replace(normalize(lower(btrim(coalesce(p_client, ''))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g'));
  v_reference := btrim(regexp_replace(regexp_replace(normalize(lower(btrim(coalesce(p_reference, ''))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g'));

  WITH source_records AS (
    SELECT
      'pos'::text AS source,
      s.id::text AS source_id,
      to_jsonb(s) || jsonb_build_object(
        'customer_name', c.name,
        'customer_phone', c.phone,
        'customer_email', NULL,
        'image_url', p.image_url,
        'category', p.category
      ) AS row_data,
      s.created_at,
      s.sale_date,
      coalesce(s.created_at, s.sale_date::timestamp AT TIME ZONE 'America/Bogota') AS sort_at,
      'registered'::text AS status_raw,
      ''::text AS payment_method,
      ''::text AS reference,
      coalesce(s.operation_key::text, '') AS operation_key,
      ''::text AS transaction_id,
      coalesce(s.client_id::text, '') AS customer_id,
      coalesce(c.name, '') AS customer_name,
      coalesce(c.phone, '') AS customer_phone,
      ''::text AS customer_email,
      ''::text AS city,
      ''::text AS address,
      jsonb_build_array(jsonb_build_object(
        'product_id', s.product_id,
        'product_name', s.product_name,
        'product_code', s.product_code,
        'quantity', s.quantity,
        'sale_price', s.sale_price,
        'color', s.color,
        'size', s.size,
        'image_url', p.image_url,
        'category', p.category
      )) AS items
    FROM public.sales AS s
    LEFT JOIN public.clients AS c ON c.id = s.client_id AND c.user_id = s.user_id
    LEFT JOIN public.products AS p ON p.id = s.product_id
    WHERE s.user_id = v_user_id
      AND s.archived_at IS NULL

    UNION ALL

    SELECT
      'cod'::text,
      w.id::text,
      to_jsonb(w),
      w.created_at,
      NULL::date,
      w.created_at,
      coalesce(nullif(w.status, ''), 'unknown'),
      coalesce(w.payment_method, ''),
      coalesce(w.client_reference, w.inventory_reference, ''),
      coalesce(to_jsonb(w)->>'operation_key', ''),
      coalesce(to_jsonb(w)->>'transaction_id', ''),
      coalesce(to_jsonb(w)->>'client_id', ''),
      coalesce(w.customer_name, ''),
      coalesce(w.customer_phone, ''),
      coalesce(w.customer_email, ''),
      coalesce(w.customer_city, ''),
      coalesce(w.customer_address, ''),
      coalesce(w.items, '[]'::jsonb)
    FROM public.web_orders AS w
    WHERE (
        position('contra' IN regexp_replace(normalize(lower(btrim(coalesce(w.payment_method, ''))), NFD), U&'[\0300-\036f]', '', 'g')) > 0
        OR regexp_replace(normalize(lower(btrim(coalesce(w.payment_method, ''))), NFD), U&'[\0300-\036f]', '', 'g') IN ('cod', 'cashondelivery', 'pagoalrecibir')
      )
      AND nullif(to_jsonb(w)->>'archived_at', '') IS NULL
      AND NOT EXISTS (
        SELECT 1
          FROM public.admin_order_archive_entries AS e
         WHERE e.source = 'cod'
           AND e.order_id = w.id
           AND e.restored_at IS NULL
      )

    UNION ALL

    SELECT
      'wompi'::text,
      o.id::text,
      to_jsonb(o),
      o.created_at,
      NULL::date,
      o.created_at,
      coalesce(nullif(o.payment_status, ''), 'unknown'),
      coalesce(o.payment_method, ''),
      coalesce(o.reference, ''),
      coalesce(to_jsonb(o)->>'operation_key', ''),
      coalesce(o.transaction_id, ''),
      coalesce(to_jsonb(o)->>'client_id', ''),
      coalesce(o.customer_name, ''),
      coalesce(o.phone, ''),
      coalesce(to_jsonb(o)->>'customer_email', ''),
      coalesce(o.city, ''),
      coalesce(o.address, ''),
      coalesce(o.items, '[]'::jsonb)
    FROM public.orders AS o
    WHERE lower(coalesce(o.payment_method, '')) = 'wompi'
      AND nullif(to_jsonb(o)->>'archived_at', '') IS NULL
      AND NOT EXISTS (
        SELECT 1
          FROM public.admin_order_archive_entries AS e
         WHERE e.source = 'wompi'
           AND e.order_id = o.id
           AND e.restored_at IS NULL
           AND public._admin_order_archive_wompi_safe(
             o.reference, o.payment_method, o.payment_status, o.transaction_id,
             o.total, o.wompi_reconciliation_required, o.coupon_reconciliation_required
           )
      )
  ),
  normalized_records AS (
    SELECT r.*,
      btrim(regexp_replace(regexp_replace(normalize(lower(btrim(coalesce(r.status_raw, ''))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g')) AS status_norm,
      btrim(regexp_replace(regexp_replace(normalize(lower(btrim(coalesce(r.payment_method, ''))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g')) AS payment_norm,
      btrim(regexp_replace(regexp_replace(normalize(lower(btrim(coalesce(r.reference, ''))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g')) AS reference_norm,
      btrim(regexp_replace(regexp_replace(normalize(lower(btrim(coalesce(r.operation_key, ''))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g')) AS operation_norm,
      btrim(regexp_replace(regexp_replace(normalize(lower(btrim(coalesce(r.transaction_id, ''))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g')) AS transaction_norm,
      CASE WHEN r.source = 'pos' THEN r.sale_date
           ELSE (r.created_at AT TIME ZONE 'America/Bogota')::date END AS date_key
    FROM source_records AS r
  ),
  item_rows AS (
    SELECT r.source, r.source_id,
      coalesce(nullif(i.value->>'product_id', ''), product_match.id, nullif(i.value->>'id', '')) AS product_id,
      coalesce(nullif(i.value->>'code', ''), nullif(i.value->>'product_code', ''), nullif(product_match.code, '')) AS product_code,
      coalesce(nullif(i.value->>'name', ''), nullif(i.value->>'product_name', ''), nullif(product_match.name, ''), 'Producto') AS product_name,
      coalesce(nullif(i.value->>'category', ''), nullif(product_match.category, '')) AS category,
      coalesce(i.value->>'color', '') AS color,
      coalesce(i.value->>'size', '') AS size,
      coalesce(i.value->>'qty', i.value->>'quantity', '') AS quantity,
      CASE
        WHEN i.value IS NULL THEN NULL
        WHEN coalesce(nullif(i.value->>'product_id', ''), product_match.id, nullif(i.value->>'id', '')) IS NOT NULL
          THEN 'id:' || coalesce(nullif(i.value->>'product_id', ''), product_match.id, nullif(i.value->>'id', ''))
        WHEN coalesce(nullif(i.value->>'code', ''), nullif(i.value->>'product_code', ''), nullif(product_match.code, '')) IS NOT NULL
          THEN 'code:' || btrim(regexp_replace(regexp_replace(normalize(lower(btrim(coalesce(i.value->>'code', i.value->>'product_code', product_match.code, ''))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g'))
        ELSE 'name:' || btrim(regexp_replace(regexp_replace(normalize(lower(btrim(coalesce(i.value->>'name', i.value->>'product_name', product_match.name, 'Producto'))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g'))
      END AS product_key,
      CASE WHEN nullif(coalesce(i.value->>'category', product_match.category, ''), '') IS NULL THEN ''
           ELSE btrim(regexp_replace(regexp_replace(normalize(lower(btrim(coalesce(i.value->>'category', product_match.category, ''))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g')) END AS category_key,
      concat_ws(' ', i.value->>'name', i.value->>'product_name', i.value->>'code', i.value->>'product_code',
                i.value->>'color', i.value->>'size', i.value->>'category', i.value->>'qty', i.value->>'quantity',
                product_match.name, product_match.code, product_match.category) AS item_search_raw
    FROM normalized_records AS r
    LEFT JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(r.items) = 'array' THEN r.items ELSE '[]'::jsonb END
    ) AS i(value) ON true
    LEFT JOIN LATERAL (
      SELECT p.id::text AS id, p.code, p.name, p.category
        FROM public.products AS p
       WHERE p.id::text = coalesce(nullif(i.value->>'product_id', ''), nullif(i.value->>'id', ''))
          OR btrim(regexp_replace(regexp_replace(normalize(lower(btrim(coalesce(p.code, ''))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g')) =
             btrim(regexp_replace(regexp_replace(normalize(lower(btrim(coalesce(i.value->>'code', i.value->>'product_code', ''))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g'))
       ORDER BY CASE WHEN p.id::text = coalesce(nullif(i.value->>'product_id', ''), nullif(i.value->>'id', '')) THEN 0 ELSE 1 END, p.id
       LIMIT 1
    ) AS product_match ON true
  ),
  item_summaries AS (
    SELECT i.source, i.source_id,
      btrim(regexp_replace(regexp_replace(normalize(lower(btrim(string_agg(coalesce(i.item_search_raw, ''), ' '))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g')) AS item_search
    FROM item_rows AS i
    GROUP BY i.source, i.source_id
  ),
  searchable_records AS (
    SELECT r.*,
      coalesce(i.item_search, '') AS item_search,
      btrim(regexp_replace(regexp_replace(normalize(lower(btrim(concat_ws(' ',
        CASE r.source WHEN 'pos' THEN 'Venta POS' WHEN 'cod' THEN 'Contraentrega' ELSE 'Pedido Wompi' END,
        r.customer_name, r.customer_phone, r.customer_email, r.customer_id, r.city, r.address,
        r.reference, r.source_id, r.operation_key, r.transaction_id, r.status_raw, r.payment_method,
        i.item_search
      ))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g')) AS searchable_text,
      btrim(regexp_replace(regexp_replace(normalize(lower(btrim(concat_ws(' ', r.customer_name, r.customer_phone, r.customer_email, r.customer_id))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g')) AS client_search_text,
      btrim(regexp_replace(regexp_replace(normalize(lower(btrim(concat_ws(' ', r.reference, r.source_id, r.operation_key, r.transaction_id))), NFD), U&'[\0300-\036f]', '', 'g'), '[[:space:]]+', ' ', 'g')) AS reference_search_text,
      CASE WHEN nullif(r.payment_method, '') IS NULL AND r.source = 'pos' THEN '__not_recorded__'
           WHEN nullif(r.payment_method, '') IS NULL THEN '__not_available__'
           ELSE r.payment_norm END AS payment_key
    FROM normalized_records AS r
    LEFT JOIN item_summaries AS i USING (source, source_id)
  ),
  filtered_records AS (
    SELECT r.*
      FROM searchable_records AS r
     WHERE (v_source = '' OR r.source = v_source)
       AND (v_status = '' OR r.source || ':' || coalesce(nullif(r.status_norm, ''), 'unknown') = v_status)
       AND (v_payment = '' OR r.payment_key = v_payment)
       AND (p_date IS NULL OR r.date_key = p_date)
       AND (p_from_date IS NULL OR (r.date_key IS NOT NULL AND r.date_key >= p_from_date))
       AND (p_to_date IS NULL OR (r.date_key IS NOT NULL AND r.date_key <= p_to_date))
       AND (v_client = '' OR strpos(r.client_search_text, v_client) > 0)
       AND (v_reference = '' OR strpos(r.reference_search_text, v_reference) > 0)
       AND (v_search = '' OR strpos(r.searchable_text, v_search) > 0)
       AND (v_product = '' OR EXISTS (
         SELECT 1 FROM item_rows AS i
          WHERE i.source = r.source AND i.source_id = r.source_id AND i.product_key = v_product
       ))
       AND (v_category = '' OR EXISTS (
         SELECT 1 FROM item_rows AS i
          WHERE i.source = r.source AND i.source_id = r.source_id AND i.category_key = v_category
       ))
  ),
  page_rows AS (
    SELECT r.source, r.source_id, r.row_data, r.sort_at
      FROM filtered_records AS r
     ORDER BY r.sort_at DESC NULLS LAST, r.source ASC, r.source_id ASC
     LIMIT v_limit OFFSET v_offset
  ),
  status_options AS (
    SELECT DISTINCT r.source, coalesce(nullif(r.status_norm, ''), 'unknown') AS status_norm, r.status_raw
      FROM normalized_records AS r
  ),
  payment_options AS (
    SELECT DISTINCT r.source, r.payment_key, r.payment_method
      FROM searchable_records AS r
  ),
  product_options AS (
    SELECT product_key AS value,
           min(CASE WHEN product_code IS NOT NULL AND product_code <> '' THEN product_code || ' — ' || product_name ELSE product_name END) AS label
      FROM item_rows
     WHERE product_key IS NOT NULL AND product_key <> ''
     GROUP BY product_key
  ),
  category_options AS (
    SELECT category_key AS value, min(category) AS label
      FROM item_rows
     WHERE category_key <> '' AND category IS NOT NULL AND category <> ''
     GROUP BY category_key
  )
  SELECT jsonb_build_object(
    'total_count', (SELECT count(*) FROM filtered_records),
    'limit', v_limit,
    'offset', v_offset,
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object('source', p.source, 'row', p.row_data)
                       ORDER BY p.sort_at DESC NULLS LAST, p.source ASC, p.source_id ASC)
        FROM page_rows AS p
    ), '[]'::jsonb),
    'source_counts', jsonb_build_object(
      'pos', (SELECT count(*) FROM normalized_records WHERE source = 'pos'),
      'cod', (SELECT count(*) FROM normalized_records WHERE source = 'cod'),
      'wompi', (SELECT count(*) FROM normalized_records WHERE source = 'wompi')
    ),
    'filter_options', jsonb_build_object(
      'sources', jsonb_build_array(
        jsonb_build_object('value', 'pos', 'label', 'Venta POS'),
        jsonb_build_object('value', 'cod', 'label', 'Contraentrega'),
        jsonb_build_object('value', 'wompi', 'label', 'Pedido Wompi')
      ),
      'statuses', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'value', s.source || ':' || s.status_norm,
          'source', s.source,
          'status', s.status_raw
        ) ORDER BY s.source, s.status_norm, s.status_raw)
          FROM status_options AS s
      ), '[]'::jsonb),
      'payments', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'value', p.payment_key,
          'source', p.source,
          'payment_method', p.payment_method
        ) ORDER BY p.source, p.payment_key, p.payment_method)
          FROM payment_options AS p
      ), '[]'::jsonb),
      'products', coalesce((
        SELECT jsonb_agg(jsonb_build_object('value', p.value, 'label', p.label) ORDER BY p.label, p.value)
          FROM product_options AS p
      ), '[]'::jsonb),
      'categories', coalesce((
        SELECT jsonb_agg(jsonb_build_object('value', c.value, 'label', c.label) ORDER BY c.label, c.value)
          FROM category_options AS c
      ), '[]'::jsonb)
    )
  )
  INTO v_result;

  RETURN coalesce(v_result, jsonb_build_object('total_count', 0, 'limit', v_limit, 'offset', v_offset, 'rows', '[]'::jsonb));
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_sales_history(integer, integer, text, date, date, date, text, text, text, text, text, text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_list_sales_history(integer, integer, text, date, date, date, text, text, text, text, text, text, text) TO authenticated;

COMMIT;
