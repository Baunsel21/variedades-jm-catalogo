BEGIN;

-- Índices de navegación respaldados por columnas presentes en los baselines versionados.
-- No se indexan tablas de archivo porque su DDL no está en las migraciones del repositorio.
CREATE INDEX IF NOT EXISTS sales_active_history_cursor_idx
  ON public.sales (user_id, (coalesce(created_at, sale_date::timestamp AT TIME ZONE 'America/Bogota')) DESC NULLS LAST, id ASC)
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS sales_active_history_date_idx
  ON public.sales (user_id, sale_date DESC, id ASC)
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS orders_wompi_history_cursor_idx
  ON public.orders (created_at DESC NULLS LAST, id ASC)
  WHERE lower(coalesce(payment_method,'')) = 'wompi';

CREATE OR REPLACE FUNCTION public._admin_sales_history_norm(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $function$
  SELECT btrim(regexp_replace(
    regexp_replace(normalize(lower(btrim(coalesce(p_value, ''))), NFD), U&'[\0300-\036f]', '', 'g'),
    '[[:space:]]+', ' ', 'g'
  ));
$function$;
REVOKE ALL ON FUNCTION public._admin_sales_history_norm(text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public._admin_sales_history_is_cod(p_payment_method text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog, public
AS $function$
  SELECT position('contra' IN public._admin_sales_history_norm(p_payment_method)) > 0
      OR public._admin_sales_history_norm(p_payment_method) IN ('cod', 'cashondelivery', 'pagoalrecibir');
$function$;
REVOKE ALL ON FUNCTION public._admin_sales_history_is_cod(text) FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS web_orders_cod_history_cursor_idx
  ON public.web_orders (created_at DESC NULLS LAST, id ASC)
  WHERE public._admin_sales_history_is_cod(payment_method);

-- Solo la RPC SECURITY DEFINER invoca este helper después de autorizar al administrador.
-- Cada fuente aporta como máximo p_limit candidatos antes del merge; así el orden global
-- no necesita expandir ni ordenar todo el historial para entregar una página normal.
CREATE OR REPLACE FUNCTION public._admin_sales_history_page_candidates(
  p_user_id uuid,
  p_limit integer,
  p_cursor_present boolean,
  p_cursor_sort_at timestamptz,
  p_cursor_source text,
  p_cursor_id uuid,
  p_source text,
  p_status text,
  p_payment text,
  p_date date,
  p_from_date date,
  p_to_date date,
  p_client text,
  p_reference text
)
RETURNS TABLE (source text, source_id text, sort_at timestamptz)
LANGUAGE sql
STABLE
AS $function$
  WITH pos_candidates AS (
    SELECT 'pos'::text AS source, s.id::text AS source_id,
      coalesce(s.created_at, s.sale_date::timestamp AT TIME ZONE 'America/Bogota') AS sort_at
    FROM public.sales AS s
    LEFT JOIN public.clients AS c ON c.id=s.client_id AND c.user_id=s.user_id
    WHERE s.user_id=p_user_id AND s.archived_at IS NULL
      AND (p_source='' OR p_source='pos')
      AND (p_status='' OR 'pos:registered'=p_status)
      AND (p_payment='' OR '__not_recorded__'=p_payment)
      AND (p_date IS NULL OR s.sale_date=p_date)
      AND (p_from_date IS NULL OR s.sale_date>=p_from_date)
      AND (p_to_date IS NULL OR s.sale_date<=p_to_date)
      AND (p_client='' OR strpos(public._admin_sales_history_norm(concat_ws(' ',c.name,c.phone,s.client_id::text)),p_client)>0)
      AND (p_reference='' OR strpos(public._admin_sales_history_norm(s.id::text),p_reference)>0)
      AND (
        NOT p_cursor_present
        OR (p_cursor_sort_at IS NOT NULL AND (
          coalesce(s.created_at,s.sale_date::timestamp AT TIME ZONE 'America/Bogota') IS NULL
          OR coalesce(s.created_at,s.sale_date::timestamp AT TIME ZONE 'America/Bogota')<p_cursor_sort_at
          OR (coalesce(s.created_at,s.sale_date::timestamp AT TIME ZONE 'America/Bogota')=p_cursor_sort_at
            AND ('pos'>p_cursor_source OR ('pos'=p_cursor_source AND s.id>p_cursor_id)))
        ))
        OR (p_cursor_sort_at IS NULL
          AND coalesce(s.created_at,s.sale_date::timestamp AT TIME ZONE 'America/Bogota') IS NULL
          AND ('pos'>p_cursor_source OR ('pos'=p_cursor_source AND s.id>p_cursor_id)))
      )
    ORDER BY coalesce(s.created_at,s.sale_date::timestamp AT TIME ZONE 'America/Bogota') DESC NULLS LAST,s.id ASC
    LIMIT greatest(coalesce(p_limit,100),1)
  ),
  cod_candidates AS (
    SELECT 'cod'::text AS source,w.id::text AS source_id,w.created_at AS sort_at
    FROM public.web_orders AS w
    WHERE (p_source='' OR p_source='cod')
      AND (p_status='' OR 'cod:'||coalesce(nullif(public._admin_sales_history_norm(w.status),''),'unknown')=p_status)
      AND (p_payment='' OR CASE WHEN nullif(w.payment_method,'') IS NULL THEN '__not_available__' ELSE public._admin_sales_history_norm(w.payment_method) END=p_payment)
      AND public._admin_sales_history_is_cod(w.payment_method)
      AND (p_date IS NULL OR (w.created_at AT TIME ZONE 'America/Bogota')::date=p_date)
      AND (p_from_date IS NULL OR (w.created_at AT TIME ZONE 'America/Bogota')::date>=p_from_date)
      AND (p_to_date IS NULL OR (w.created_at AT TIME ZONE 'America/Bogota')::date<=p_to_date)
      AND (p_client='' OR strpos(public._admin_sales_history_norm(concat_ws(' ',w.customer_name,w.customer_phone,w.customer_email,to_jsonb(w)->>'client_id')),p_client)>0)
      AND (p_reference='' OR strpos(public._admin_sales_history_norm(concat_ws(' ',coalesce(w.client_reference,w.inventory_reference,''),w.id::text,to_jsonb(w)->>'operation_key',to_jsonb(w)->>'transaction_id')),p_reference)>0)
      AND NOT EXISTS (SELECT 1 FROM public.admin_order_archive_entries AS e WHERE e.source='cod' AND e.order_id=w.id AND e.restored_at IS NULL)
      AND (
        NOT p_cursor_present
        OR (p_cursor_sort_at IS NOT NULL AND (
          w.created_at IS NULL OR w.created_at<p_cursor_sort_at
          OR (w.created_at=p_cursor_sort_at AND ('cod'>p_cursor_source OR ('cod'=p_cursor_source AND w.id>p_cursor_id)))
        ))
        OR (p_cursor_sort_at IS NULL AND w.created_at IS NULL
          AND ('cod'>p_cursor_source OR ('cod'=p_cursor_source AND w.id>p_cursor_id)))
      )
    ORDER BY w.created_at DESC NULLS LAST,w.id ASC
    LIMIT greatest(coalesce(p_limit,100),1)
  ),
  wompi_candidates AS (
    SELECT 'wompi'::text AS source,o.id::text AS source_id,o.created_at AS sort_at
    FROM public.orders AS o
    WHERE (p_source='' OR p_source='wompi')
      AND (p_status='' OR 'wompi:'||coalesce(nullif(public._admin_sales_history_norm(o.payment_status),''),'unknown')=p_status)
      AND (p_payment='' OR CASE WHEN nullif(o.payment_method,'') IS NULL THEN '__not_available__' ELSE public._admin_sales_history_norm(o.payment_method) END=p_payment)
      AND lower(coalesce(o.payment_method,''))='wompi'
      AND (p_date IS NULL OR (o.created_at AT TIME ZONE 'America/Bogota')::date=p_date)
      AND (p_from_date IS NULL OR (o.created_at AT TIME ZONE 'America/Bogota')::date>=p_from_date)
      AND (p_to_date IS NULL OR (o.created_at AT TIME ZONE 'America/Bogota')::date<=p_to_date)
      AND (p_client='' OR strpos(public._admin_sales_history_norm(concat_ws(' ',o.customer_name,o.phone,to_jsonb(o)->>'customer_email',to_jsonb(o)->>'client_id')),p_client)>0)
      AND (p_reference='' OR strpos(public._admin_sales_history_norm(concat_ws(' ',o.reference,o.id::text,to_jsonb(o)->>'operation_key',o.transaction_id)),p_reference)>0)
      AND NOT EXISTS (
        SELECT 1 FROM public.admin_order_archive_entries AS e
        WHERE e.source='wompi' AND e.order_id=o.id AND e.restored_at IS NULL
          AND public._admin_order_archive_wompi_safe(o.reference,o.payment_method,o.payment_status,o.transaction_id,o.total,o.wompi_reconciliation_required,o.coupon_reconciliation_required)
      )
      AND (
        NOT p_cursor_present
        OR (p_cursor_sort_at IS NOT NULL AND (
          o.created_at IS NULL OR o.created_at<p_cursor_sort_at
          OR (o.created_at=p_cursor_sort_at AND ('wompi'>p_cursor_source OR ('wompi'=p_cursor_source AND o.id>p_cursor_id)))
        ))
        OR (p_cursor_sort_at IS NULL AND o.created_at IS NULL
          AND ('wompi'>p_cursor_source OR ('wompi'=p_cursor_source AND o.id>p_cursor_id)))
      )
    ORDER BY o.created_at DESC NULLS LAST,o.id ASC
    LIMIT greatest(coalesce(p_limit,100),1)
  )
  SELECT p.source,p.source_id,p.sort_at FROM pos_candidates AS p
  UNION ALL
  SELECT c.source,c.source_id,c.sort_at FROM cod_candidates AS c
  UNION ALL
  SELECT w.source,w.source_id,w.sort_at FROM wompi_candidates AS w;
$function$;
REVOKE ALL ON FUNCTION public._admin_sales_history_page_candidates(uuid,integer,boolean,timestamptz,text,uuid,text,text,text,date,date,date,text,text) FROM PUBLIC, anon, authenticated, service_role;

-- Fuente común, de solo lectura. SQL STABLE y sin SECURITY DEFINER: solo se invoca
-- desde las tres RPC SECURITY DEFINER después de comprobar is_store_admin().
CREATE OR REPLACE FUNCTION public._admin_sales_history_source_records(p_user_id uuid)
RETURNS TABLE (
  source text,
  source_id text,
  created_at timestamptz,
  sale_date date,
  sort_at timestamptz,
  status_raw text,
  payment_method text,
  reference text,
  operation_key text,
  transaction_id text,
  customer_id text,
  customer_name text,
  customer_phone text,
  customer_email text,
  city text,
  address text,
  items jsonb
)
LANGUAGE sql
STABLE
AS $function$
  SELECT
    'pos'::text, s.id::text, s.created_at, s.sale_date,
    coalesce(s.created_at, s.sale_date::timestamp AT TIME ZONE 'America/Bogota'),
    'registered'::text, ''::text, ''::text, ''::text, ''::text,
    coalesce(s.client_id::text, ''), coalesce(c.name, ''), coalesce(c.phone, ''), ''::text, ''::text, ''::text,
    jsonb_build_array(jsonb_build_object(
      'product_id', s.product_id, 'product_name', s.product_name, 'product_code', s.product_code,
      'quantity', s.quantity, 'sale_price', s.sale_price, 'color', s.color, 'size', s.size,
      'image_url', p.image_url, 'category', p.category
    ))
  FROM public.sales AS s
  LEFT JOIN public.clients AS c ON c.id = s.client_id AND c.user_id = s.user_id
  LEFT JOIN public.products AS p ON p.id = s.product_id
  WHERE s.user_id = p_user_id AND s.archived_at IS NULL

  UNION ALL

  SELECT
    'cod'::text, w.id::text, w.created_at, NULL::date, w.created_at,
    coalesce(nullif(w.status, ''), 'unknown'), coalesce(w.payment_method, ''),
    coalesce(w.client_reference, w.inventory_reference, ''),
    coalesce(to_jsonb(w)->>'operation_key', ''), coalesce(to_jsonb(w)->>'transaction_id', ''),
    coalesce(to_jsonb(w)->>'client_id', ''), coalesce(w.customer_name, ''), coalesce(w.customer_phone, ''),
    coalesce(w.customer_email, ''), coalesce(w.customer_city, ''), coalesce(w.customer_address, ''),
    coalesce(w.items, '[]'::jsonb)
  FROM public.web_orders AS w
  WHERE public._admin_sales_history_is_cod(w.payment_method)
    AND NOT EXISTS (
      SELECT 1 FROM public.admin_order_archive_entries AS e
      WHERE e.source = 'cod' AND e.order_id = w.id AND e.restored_at IS NULL
    )

  UNION ALL

  SELECT
    'wompi'::text, o.id::text, o.created_at, NULL::date, o.created_at,
    coalesce(nullif(o.payment_status, ''), 'unknown'), coalesce(o.payment_method, ''),
    coalesce(o.reference, ''), coalesce(to_jsonb(o)->>'operation_key', ''), coalesce(o.transaction_id, ''),
    coalesce(to_jsonb(o)->>'client_id', ''), coalesce(o.customer_name, ''), coalesce(o.phone, ''),
    coalesce(to_jsonb(o)->>'customer_email', ''), coalesce(o.city, ''), coalesce(o.address, ''),
    coalesce(o.items, '[]'::jsonb)
  FROM public.orders AS o
  WHERE lower(coalesce(o.payment_method, '')) = 'wompi'
    AND NOT EXISTS (
      SELECT 1 FROM public.admin_order_archive_entries AS e
      WHERE e.source = 'wompi' AND e.order_id = o.id AND e.restored_at IS NULL
        AND public._admin_order_archive_wompi_safe(
          o.reference, o.payment_method, o.payment_status, o.transaction_id,
          o.total, o.wompi_reconciliation_required, o.coupon_reconciliation_required
        )
    );
$function$;
REVOKE ALL ON FUNCTION public._admin_sales_history_source_records(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_list_sales_history_page(
  p_limit integer DEFAULT 100,
  p_cursor jsonb DEFAULT NULL,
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
  v_search text := public._admin_sales_history_norm(p_search);
  v_source text := lower(btrim(coalesce(p_source, '')));
  v_status text := public._admin_sales_history_norm(p_status);
  v_payment text := public._admin_sales_history_norm(p_payment);
  v_product text := public._admin_sales_history_norm(p_product);
  v_category text := public._admin_sales_history_norm(p_category);
  v_client text := public._admin_sales_history_norm(p_client);
  v_reference text := public._admin_sales_history_norm(p_reference);
  v_cursor_source text;
  v_cursor_id text;
  v_cursor_uuid uuid;
  v_cursor_sort_at timestamptz;
  v_cursor_present boolean := p_cursor IS NOT NULL;
  v_result jsonb;
BEGIN
  IF v_user_id IS NULL OR public.is_store_admin() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;
  IF v_cursor_present THEN
    IF jsonb_typeof(p_cursor) <> 'object'
       OR NOT (p_cursor ? 'sort_at')
       OR coalesce(p_cursor->>'source', '') NOT IN ('pos', 'cod', 'wompi')
       OR coalesce(p_cursor->>'source_id', '') = '' THEN
      RAISE EXCEPTION 'INVALID_SALES_HISTORY_CURSOR' USING ERRCODE = '22023';
    END IF;
    v_cursor_source := p_cursor->>'source';
    v_cursor_id := p_cursor->>'source_id';
    BEGIN
      v_cursor_uuid := v_cursor_id::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'INVALID_SALES_HISTORY_CURSOR' USING ERRCODE = '22023';
    END;
    v_cursor_sort_at := nullif(p_cursor->>'sort_at', '')::timestamptz;
  END IF;

  -- Ruta común: filtra y limita cada fuente con su orden local antes del merge global;
  -- no expande ni normaliza JSON de artículos para resolver una página normal.
  IF v_search = '' AND v_product = '' AND v_category = '' THEN
    WITH source_candidates AS NOT MATERIALIZED (
      SELECT * FROM public._admin_sales_history_page_candidates(
        v_user_id,v_limit+1,v_cursor_present,v_cursor_sort_at,v_cursor_source,v_cursor_uuid,
        v_source,v_status,v_payment,p_date,p_from_date,p_to_date,v_client,v_reference
      )
    ),
    candidate_page AS (
      SELECT r.source,r.source_id,r.sort_at
      FROM source_candidates AS r
      ORDER BY r.sort_at DESC NULLS LAST,r.source ASC,r.source_id ASC
      LIMIT v_limit+1
    ),
    selected_page AS (
      SELECT p.source,p.source_id,p.sort_at
      FROM candidate_page AS p
      ORDER BY p.sort_at DESC NULLS LAST,p.source ASC,p.source_id ASC
      LIMIT v_limit
    )
    SELECT jsonb_build_object(
      'limit',v_limit,
      'has_more',(SELECT count(*)>v_limit FROM candidate_page),
      'next_cursor',CASE WHEN (SELECT count(*)>v_limit FROM candidate_page) THEN (
        SELECT jsonb_build_object('sort_at',p.sort_at,'source',p.source,'source_id',p.source_id)
        FROM selected_page AS p
        ORDER BY p.sort_at ASC NULLS FIRST,p.source DESC,p.source_id DESC
        LIMIT 1
      ) ELSE NULL END,
      'rows',coalesce((
        SELECT jsonb_agg(jsonb_build_object('source',p.source,'row',
          CASE p.source
            WHEN 'pos' THEN to_jsonb(s) || jsonb_build_object(
              'customer_name',c.name,'customer_phone',c.phone,'customer_email',NULL,
              'image_url',pr.image_url,'category',pr.category
            )
            WHEN 'cod' THEN to_jsonb(w)
            ELSE to_jsonb(o)
          END
        ) ORDER BY p.sort_at DESC NULLS LAST,p.source ASC,p.source_id ASC)
        FROM selected_page AS p
        LEFT JOIN public.sales AS s ON p.source='pos' AND s.id=p.source_id::uuid AND s.user_id=v_user_id AND s.archived_at IS NULL
        LEFT JOIN public.clients AS c ON p.source='pos' AND c.id=s.client_id AND c.user_id=v_user_id
        LEFT JOIN public.products AS pr ON p.source='pos' AND pr.id=s.product_id
        LEFT JOIN public.web_orders AS w ON p.source='cod' AND w.id=p.source_id::uuid
        LEFT JOIN public.orders AS o ON p.source='wompi' AND o.id=p.source_id::uuid
      ),'[]'::jsonb)
    ) INTO v_result;
  ELSE
    -- Ruta item-aware: filtros escalares y cursor forman scalar_filtered antes de
    -- jsonb_array_elements, por lo que el JSON de filas excluidas no se expande.
    WITH source_records AS NOT MATERIALIZED (
      SELECT * FROM public._admin_sales_history_source_records(v_user_id)
    ),
    normalized_records AS NOT MATERIALIZED (
      SELECT r.*,
        public._admin_sales_history_norm(r.status_raw) AS status_norm,
        public._admin_sales_history_norm(r.payment_method) AS payment_norm,
        CASE WHEN r.source='pos' THEN r.sale_date
             ELSE (r.created_at AT TIME ZONE 'America/Bogota')::date END AS date_key,
        CASE WHEN nullif(r.payment_method,'') IS NULL AND r.source='pos' THEN '__not_recorded__'
             WHEN nullif(r.payment_method,'') IS NULL THEN '__not_available__'
             ELSE public._admin_sales_history_norm(r.payment_method) END AS payment_key
      FROM source_records AS r
    ),
    scalar_filtered AS MATERIALIZED (
      SELECT r.* FROM normalized_records AS r
      WHERE (v_source='' OR r.source=v_source)
        AND (v_status='' OR r.source||':'||coalesce(nullif(r.status_norm,''),'unknown')=v_status)
        AND (v_payment='' OR r.payment_key=v_payment)
        AND (p_date IS NULL OR r.date_key=p_date)
        AND (p_from_date IS NULL OR (r.date_key IS NOT NULL AND r.date_key>=p_from_date))
        AND (p_to_date IS NULL OR (r.date_key IS NOT NULL AND r.date_key<=p_to_date))
        AND (v_client='' OR strpos(public._admin_sales_history_norm(concat_ws(' ',r.customer_name,r.customer_phone,r.customer_email,r.customer_id)),v_client)>0)
        AND (v_reference='' OR strpos(public._admin_sales_history_norm(concat_ws(' ',r.reference,r.source_id,r.operation_key,r.transaction_id)),v_reference)>0)
        AND (
          NOT v_cursor_present
          OR (v_cursor_sort_at IS NOT NULL AND (
                r.sort_at IS NULL OR r.sort_at<v_cursor_sort_at
                OR (r.sort_at=v_cursor_sort_at AND (r.source,r.source_id)>(v_cursor_source,v_cursor_id))
             ))
          OR (v_cursor_sort_at IS NULL AND r.sort_at IS NULL AND (r.source,r.source_id)>(v_cursor_source,v_cursor_id))
        )
    ),
    item_rows AS MATERIALIZED (
      SELECT r.source,r.source_id,
        CASE
          WHEN i.value IS NULL THEN NULL
          WHEN coalesce(nullif(i.value->>'product_id',''),pm_id.id,pm_code.id,nullif(i.value->>'id','')) IS NOT NULL
            THEN 'id:'||coalesce(nullif(i.value->>'product_id',''),pm_id.id,pm_code.id,nullif(i.value->>'id',''))
          WHEN coalesce(nullif(i.value->>'code',''),nullif(i.value->>'product_code',''),nullif(pm_id.code,''),nullif(pm_code.code,'')) IS NOT NULL
            THEN 'code:'||public._admin_sales_history_norm(coalesce(i.value->>'code',i.value->>'product_code',pm_id.code,pm_code.code,''))
          ELSE 'name:'||public._admin_sales_history_norm(coalesce(i.value->>'name',i.value->>'product_name',pm_id.name,pm_code.name,'Producto'))
        END AS product_key,
        public._admin_sales_history_norm(coalesce(i.value->>'category',pm_id.category,pm_code.category,'')) AS category_key,
        concat_ws(' ',i.value->>'name',i.value->>'product_name',i.value->>'code',i.value->>'product_code',
          i.value->>'color',i.value->>'size',i.value->>'category',i.value->>'qty',i.value->>'quantity',
          coalesce(pm_id.name,pm_code.name),coalesce(pm_id.code,pm_code.code),coalesce(pm_id.category,pm_code.category)) AS item_search_raw
      FROM scalar_filtered AS r
      LEFT JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.items)='array' THEN r.items ELSE '[]'::jsonb END) AS i(value) ON true
      LEFT JOIN LATERAL (
        SELECT p.id::text AS id,p.code,p.name,p.category
        FROM public.products AS p
        WHERE p.id = CASE
          WHEN coalesce(nullif(i.value->>'product_id',''),nullif(i.value->>'id','')) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN coalesce(nullif(i.value->>'product_id',''),nullif(i.value->>'id',''))::uuid
          ELSE NULL::uuid
        END
        LIMIT 1
      ) AS pm_id ON true
      LEFT JOIN LATERAL (
        SELECT p.id::text AS id,p.code,p.name,p.category
        FROM public.products AS p
        WHERE pm_id.id IS NULL
          AND public._admin_sales_history_norm(p.code)=public._admin_sales_history_norm(coalesce(i.value->>'code',i.value->>'product_code',''))
        ORDER BY p.id
        LIMIT 1
      ) AS pm_code ON true
    ),
    item_summaries AS NOT MATERIALIZED (
      SELECT i.source,i.source_id,
        public._admin_sales_history_norm(string_agg(coalesce(i.item_search_raw,''),' ')) AS item_search,
        coalesce(bool_or(i.product_key=v_product),false) AS product_match,
        coalesce(bool_or(i.category_key=v_category),false) AS category_match
      FROM item_rows AS i GROUP BY i.source,i.source_id
    ),
    searchable_records AS NOT MATERIALIZED (
      SELECT r.*,coalesce(i.item_search,'') AS item_search,i.product_match,i.category_match,
        public._admin_sales_history_norm(concat_ws(' ',
          CASE r.source WHEN 'pos' THEN 'Venta POS' WHEN 'cod' THEN 'Contraentrega' ELSE 'Pedido Wompi' END,
          r.customer_name,r.customer_phone,r.customer_email,r.customer_id,r.city,r.address,
          r.reference,r.source_id,r.operation_key,r.transaction_id,r.status_raw,r.payment_method,i.item_search
        )) AS searchable_text
      FROM scalar_filtered AS r LEFT JOIN item_summaries AS i USING(source,source_id)
    ),
    filtered_records AS (
      SELECT r.source,r.source_id,r.sort_at FROM searchable_records AS r
      WHERE (v_search='' OR strpos(r.searchable_text,v_search)>0)
        AND (v_product='' OR r.product_match)
        AND (v_category='' OR r.category_match)
    ),
    candidate_page AS (
      SELECT r.source,r.source_id,r.sort_at FROM filtered_records AS r
      ORDER BY r.sort_at DESC NULLS LAST,r.source ASC,r.source_id ASC
      LIMIT v_limit+1
    ),
    selected_page AS (
      SELECT p.source,p.source_id,p.sort_at FROM candidate_page AS p
      ORDER BY p.sort_at DESC NULLS LAST,p.source ASC,p.source_id ASC
      LIMIT v_limit
    )
    SELECT jsonb_build_object(
      'limit',v_limit,
      'has_more',(SELECT count(*)>v_limit FROM candidate_page),
      'next_cursor',CASE WHEN (SELECT count(*)>v_limit FROM candidate_page) THEN (
        SELECT jsonb_build_object('sort_at',p.sort_at,'source',p.source,'source_id',p.source_id)
        FROM selected_page AS p ORDER BY p.sort_at ASC NULLS FIRST,p.source DESC,p.source_id DESC LIMIT 1
      ) ELSE NULL END,
      'rows',coalesce((
        SELECT jsonb_agg(jsonb_build_object('source',p.source,'row',
          CASE p.source
            WHEN 'pos' THEN to_jsonb(s) || jsonb_build_object('customer_name',c.name,'customer_phone',c.phone,'customer_email',NULL,'image_url',pr.image_url,'category',pr.category)
            WHEN 'cod' THEN to_jsonb(w)
            ELSE to_jsonb(o)
          END
        ) ORDER BY p.sort_at DESC NULLS LAST,p.source ASC,p.source_id ASC)
        FROM selected_page AS p
        LEFT JOIN public.sales AS s ON p.source='pos' AND s.id=p.source_id::uuid AND s.user_id=v_user_id AND s.archived_at IS NULL
        LEFT JOIN public.clients AS c ON p.source='pos' AND c.id=s.client_id AND c.user_id=v_user_id
        LEFT JOIN public.products AS pr ON p.source='pos' AND pr.id=s.product_id
        LEFT JOIN public.web_orders AS w ON p.source='cod' AND w.id=p.source_id::uuid
        LEFT JOIN public.orders AS o ON p.source='wompi' AND o.id=p.source_id::uuid
      ),'[]'::jsonb)
    ) INTO v_result;
  END IF;

  RETURN coalesce(v_result,jsonb_build_object('limit',v_limit,'has_more',false,'next_cursor',NULL,'rows','[]'::jsonb));
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_count_sales_history(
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
  v_search text := public._admin_sales_history_norm(p_search);
  v_source text := lower(btrim(coalesce(p_source,'')));
  v_status text := public._admin_sales_history_norm(p_status);
  v_payment text := public._admin_sales_history_norm(p_payment);
  v_product text := public._admin_sales_history_norm(p_product);
  v_category text := public._admin_sales_history_norm(p_category);
  v_client text := public._admin_sales_history_norm(p_client);
  v_reference text := public._admin_sales_history_norm(p_reference);
  v_total bigint := 0;
BEGIN
  IF v_user_id IS NULL OR public.is_store_admin() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF v_search='' AND v_product='' AND v_category='' THEN
    WITH source_records AS NOT MATERIALIZED (
      SELECT * FROM public._admin_sales_history_source_records(v_user_id)
    ),
    normalized_records AS NOT MATERIALIZED (
      SELECT r.*,public._admin_sales_history_norm(r.status_raw) AS status_norm,
        CASE WHEN r.source='pos' THEN r.sale_date ELSE (r.created_at AT TIME ZONE 'America/Bogota')::date END AS date_key,
        CASE WHEN nullif(r.payment_method,'') IS NULL AND r.source='pos' THEN '__not_recorded__'
             WHEN nullif(r.payment_method,'') IS NULL THEN '__not_available__'
             ELSE public._admin_sales_history_norm(r.payment_method) END AS payment_key
      FROM source_records r
    ),
    scalar_filtered AS NOT MATERIALIZED (
      SELECT r.* FROM normalized_records r
      WHERE (v_source='' OR r.source=v_source)
        AND (v_status='' OR r.source||':'||coalesce(nullif(r.status_norm,''),'unknown')=v_status)
        AND (v_payment='' OR r.payment_key=v_payment)
        AND (p_date IS NULL OR r.date_key=p_date)
        AND (p_from_date IS NULL OR (r.date_key IS NOT NULL AND r.date_key>=p_from_date))
        AND (p_to_date IS NULL OR (r.date_key IS NOT NULL AND r.date_key<=p_to_date))
        AND (v_client='' OR strpos(public._admin_sales_history_norm(concat_ws(' ',r.customer_name,r.customer_phone,r.customer_email,r.customer_id)),v_client)>0)
        AND (v_reference='' OR strpos(public._admin_sales_history_norm(concat_ws(' ',r.reference,r.source_id,r.operation_key,r.transaction_id)),v_reference)>0)
    )
    SELECT count(*) INTO v_total FROM scalar_filtered;
  ELSE
    WITH source_records AS NOT MATERIALIZED (
      SELECT * FROM public._admin_sales_history_source_records(v_user_id)
    ),
    normalized_records AS NOT MATERIALIZED (
      SELECT r.*,public._admin_sales_history_norm(r.status_raw) AS status_norm,
        public._admin_sales_history_norm(r.payment_method) AS payment_norm,
        CASE WHEN r.source='pos' THEN r.sale_date ELSE (r.created_at AT TIME ZONE 'America/Bogota')::date END AS date_key,
        CASE WHEN nullif(r.payment_method,'') IS NULL AND r.source='pos' THEN '__not_recorded__'
             WHEN nullif(r.payment_method,'') IS NULL THEN '__not_available__'
             ELSE public._admin_sales_history_norm(r.payment_method) END AS payment_key
      FROM source_records r
    ),
    scalar_filtered AS MATERIALIZED (
      SELECT r.* FROM normalized_records r
      WHERE (v_source='' OR r.source=v_source)
        AND (v_status='' OR r.source||':'||coalesce(nullif(r.status_norm,''),'unknown')=v_status)
        AND (v_payment='' OR r.payment_key=v_payment)
        AND (p_date IS NULL OR r.date_key=p_date)
        AND (p_from_date IS NULL OR (r.date_key IS NOT NULL AND r.date_key>=p_from_date))
        AND (p_to_date IS NULL OR (r.date_key IS NOT NULL AND r.date_key<=p_to_date))
        AND (v_client='' OR strpos(public._admin_sales_history_norm(concat_ws(' ',r.customer_name,r.customer_phone,r.customer_email,r.customer_id)),v_client)>0)
        AND (v_reference='' OR strpos(public._admin_sales_history_norm(concat_ws(' ',r.reference,r.source_id,r.operation_key,r.transaction_id)),v_reference)>0)
    ),
    item_rows AS MATERIALIZED (
      SELECT r.source,r.source_id,
        CASE WHEN i.value IS NULL THEN NULL
             WHEN coalesce(nullif(i.value->>'product_id',''),pm_id.id,pm_code.id,nullif(i.value->>'id','')) IS NOT NULL
               THEN 'id:'||coalesce(nullif(i.value->>'product_id',''),pm_id.id,pm_code.id,nullif(i.value->>'id',''))
             WHEN coalesce(nullif(i.value->>'code',''),nullif(i.value->>'product_code',''),nullif(pm_id.code,''),nullif(pm_code.code,'')) IS NOT NULL
               THEN 'code:'||public._admin_sales_history_norm(coalesce(i.value->>'code',i.value->>'product_code',pm_id.code,pm_code.code,''))
             ELSE 'name:'||public._admin_sales_history_norm(coalesce(i.value->>'name',i.value->>'product_name',pm_id.name,pm_code.name,'Producto')) END AS product_key,
        public._admin_sales_history_norm(coalesce(i.value->>'category',pm_id.category,pm_code.category,'')) AS category_key,
        concat_ws(' ',i.value->>'name',i.value->>'product_name',i.value->>'code',i.value->>'product_code',
          i.value->>'color',i.value->>'size',i.value->>'category',i.value->>'qty',i.value->>'quantity',
          coalesce(pm_id.name,pm_code.name),coalesce(pm_id.code,pm_code.code),coalesce(pm_id.category,pm_code.category)) AS item_search_raw
      FROM scalar_filtered r
      LEFT JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.items)='array' THEN r.items ELSE '[]'::jsonb END) AS i(value) ON true
      LEFT JOIN LATERAL (
        SELECT p.id::text id,p.code,p.name,p.category FROM public.products p
        WHERE p.id = CASE
          WHEN coalesce(nullif(i.value->>'product_id',''),nullif(i.value->>'id','')) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN coalesce(nullif(i.value->>'product_id',''),nullif(i.value->>'id',''))::uuid
          ELSE NULL::uuid
        END
        LIMIT 1
      ) pm_id ON true
      LEFT JOIN LATERAL (
        SELECT p.id::text id,p.code,p.name,p.category FROM public.products p
        WHERE pm_id.id IS NULL
          AND public._admin_sales_history_norm(p.code)=public._admin_sales_history_norm(coalesce(i.value->>'code',i.value->>'product_code',''))
        ORDER BY p.id LIMIT 1
      ) pm_code ON true
    ),
    item_summaries AS NOT MATERIALIZED (
      SELECT source,source_id,public._admin_sales_history_norm(string_agg(coalesce(item_search_raw,''),' ')) item_search,
        coalesce(bool_or(product_key=v_product),false) AS product_match,
        coalesce(bool_or(category_key=v_category),false) AS category_match
      FROM item_rows GROUP BY source,source_id
    ),
    searchable_records AS NOT MATERIALIZED (
      SELECT r.*,i.product_match,i.category_match,public._admin_sales_history_norm(concat_ws(' ',
        CASE r.source WHEN 'pos' THEN 'Venta POS' WHEN 'cod' THEN 'Contraentrega' ELSE 'Pedido Wompi' END,
        r.customer_name,r.customer_phone,r.customer_email,r.customer_id,r.city,r.address,
        r.reference,r.source_id,r.operation_key,r.transaction_id,r.status_raw,r.payment_method,i.item_search
      )) searchable_text
      FROM scalar_filtered r LEFT JOIN item_summaries i USING(source,source_id)
    )
    SELECT count(*) INTO v_total FROM searchable_records r
    WHERE (v_search='' OR strpos(r.searchable_text,v_search)>0)
      AND (v_product='' OR r.product_match)
      AND (v_category='' OR r.category_match);
  END IF;

  RETURN jsonb_build_object('total_count',v_total);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_get_sales_history_filter_options()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_result jsonb;
BEGIN
  IF v_user_id IS NULL OR public.is_store_admin() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;
  WITH source_records AS MATERIALIZED (
    SELECT source,status_raw,payment_method,items
    FROM public._admin_sales_history_source_records(v_user_id)
  ),
  normalized_records AS MATERIALIZED (
    SELECT r.source,r.status_raw,r.payment_method,
      public._admin_sales_history_norm(r.status_raw) AS status_norm,
      CASE WHEN nullif(r.payment_method,'') IS NULL AND r.source='pos' THEN '__not_recorded__'
           WHEN nullif(r.payment_method,'') IS NULL THEN '__not_available__'
           ELSE public._admin_sales_history_norm(r.payment_method) END AS payment_key
    FROM source_records r
  ),
  item_rows AS MATERIALIZED (
    SELECT
      coalesce(nullif(i.value->>'code',''),nullif(i.value->>'product_code',''),nullif(pm_id.code,''),nullif(pm_code.code,'')) AS product_code,
      coalesce(nullif(i.value->>'name',''),nullif(i.value->>'product_name',''),nullif(pm_id.name,''),nullif(pm_code.name,''),'Producto') AS product_name,
      coalesce(nullif(i.value->>'category',''),nullif(pm_id.category,''),nullif(pm_code.category,'')) AS category,
      CASE WHEN i.value IS NULL THEN NULL
           WHEN coalesce(nullif(i.value->>'product_id',''),pm_id.id,pm_code.id,nullif(i.value->>'id','')) IS NOT NULL
             THEN 'id:'||coalesce(nullif(i.value->>'product_id',''),pm_id.id,pm_code.id,nullif(i.value->>'id',''))
           WHEN coalesce(nullif(i.value->>'code',''),nullif(i.value->>'product_code',''),nullif(pm_id.code,''),nullif(pm_code.code,'')) IS NOT NULL
             THEN 'code:'||public._admin_sales_history_norm(coalesce(i.value->>'code',i.value->>'product_code',pm_id.code,pm_code.code,''))
           ELSE 'name:'||public._admin_sales_history_norm(coalesce(i.value->>'name',i.value->>'product_name',pm_id.name,pm_code.name,'Producto')) END AS product_key,
      public._admin_sales_history_norm(coalesce(i.value->>'category',pm_id.category,pm_code.category,'')) AS category_key
    FROM source_records r
    LEFT JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.items)='array' THEN r.items ELSE '[]'::jsonb END) AS i(value) ON true
    LEFT JOIN LATERAL (
      SELECT p.id::text id,p.code,p.name,p.category FROM public.products p
      WHERE p.id = CASE
        WHEN coalesce(nullif(i.value->>'product_id',''),nullif(i.value->>'id','')) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN coalesce(nullif(i.value->>'product_id',''),nullif(i.value->>'id',''))::uuid
        ELSE NULL::uuid
      END
      LIMIT 1
    ) pm_id ON true
    LEFT JOIN LATERAL (
      SELECT p.id::text id,p.code,p.name,p.category FROM public.products p
      WHERE pm_id.id IS NULL
        AND public._admin_sales_history_norm(p.code)=public._admin_sales_history_norm(coalesce(i.value->>'code',i.value->>'product_code',''))
      ORDER BY p.id LIMIT 1
    ) pm_code ON true
  ),
  status_options AS (
    SELECT DISTINCT source,coalesce(nullif(status_norm,''),'unknown') AS status_norm,status_raw FROM normalized_records
  ),
  payment_options AS (
    SELECT DISTINCT source,payment_key,payment_method FROM normalized_records
  ),
  product_options AS (
    SELECT product_key AS value,
      min(CASE WHEN product_code IS NOT NULL AND product_code<>'' THEN product_code||' — '||product_name ELSE product_name END) AS label
    FROM item_rows WHERE product_key IS NOT NULL AND product_key<>'' GROUP BY product_key
  ),
  category_options AS (
    SELECT category_key AS value,min(category) AS label FROM item_rows
    WHERE category_key<>'' AND category IS NOT NULL AND category<>'' GROUP BY category_key
  )
  SELECT jsonb_build_object(
    'source_counts',jsonb_build_object(
      'pos',(SELECT count(*) FROM source_records WHERE source='pos'),
      'cod',(SELECT count(*) FROM source_records WHERE source='cod'),
      'wompi',(SELECT count(*) FROM source_records WHERE source='wompi')
    ),
    'filter_options',jsonb_build_object(
      'sources',jsonb_build_array(
        jsonb_build_object('value','pos','label','Venta POS'),
        jsonb_build_object('value','cod','label','Contraentrega'),
        jsonb_build_object('value','wompi','label','Pedido Wompi')
      ),
      'statuses',coalesce((SELECT jsonb_agg(jsonb_build_object('value',s.source||':'||s.status_norm,'source',s.source,'status',s.status_raw) ORDER BY s.source,s.status_norm,s.status_raw) FROM status_options s),'[]'::jsonb),
      'payments',coalesce((SELECT jsonb_agg(jsonb_build_object('value',p.payment_key,'source',p.source,'payment_method',p.payment_method) ORDER BY p.source,p.payment_key,p.payment_method) FROM payment_options p),'[]'::jsonb),
      'products',coalesce((SELECT jsonb_agg(jsonb_build_object('value',p.value,'label',p.label) ORDER BY p.label,p.value) FROM product_options p),'[]'::jsonb),
      'categories',coalesce((SELECT jsonb_agg(jsonb_build_object('value',c.value,'label',c.label) ORDER BY c.label,c.value) FROM category_options c),'[]'::jsonb)
    )
  ) INTO v_result;
  RETURN coalesce(v_result,jsonb_build_object('source_counts',jsonb_build_object('pos',0,'cod',0,'wompi',0),'filter_options','{}'::jsonb));
END;
$function$;

-- El RPC antiguo combinaba páginas, conteos y facetas en cada llamada.
DROP FUNCTION IF EXISTS public.admin_list_sales_history(integer,integer,text,date,date,date,text,text,text,text,text,text,text);

REVOKE ALL ON FUNCTION public.admin_list_sales_history_page(integer,jsonb,text,date,date,date,text,text,text,text,text,text,text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_list_sales_history_page(integer,jsonb,text,date,date,date,text,text,text,text,text,text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_count_sales_history(text,date,date,date,text,text,text,text,text,text,text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_count_sales_history(text,date,date,date,text,text,text,text,text,text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_get_sales_history_filter_options() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_get_sales_history_filter_options() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
