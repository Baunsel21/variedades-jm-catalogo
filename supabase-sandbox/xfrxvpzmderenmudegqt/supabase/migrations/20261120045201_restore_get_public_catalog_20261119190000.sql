CREATE OR REPLACE FUNCTION public.get_public_catalog()
 RETURNS TABLE(id uuid, code text, name text, category text, quantity integer, sale_price numeric, image_url text, colors text[], sizes text[], variants jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.cleanup_inventory_reservations();

  RETURN QUERY
  SELECT
    p.id,
    p.code,
    p.name,
    p.category,
    CASE
      WHEN CASE WHEN jsonb_typeof(COALESCE(p.variants, '[]'::jsonb)) = 'array'
                    THEN jsonb_array_length(COALESCE(p.variants, '[]'::jsonb)) > 0 ELSE false END
      THEN COALESCE((
        SELECT SUM(GREATEST(0, COALESCE((variant_item.value->>'stock')::integer, 0)))::integer
          FROM jsonb_array_elements(COALESCE(variant_result.available_variants, '[]'::jsonb)) AS variant_item(value)
      ), 0)
      ELSE GREATEST(0, COALESCE(p.quantity, 0) - COALESCE(total_reserved.reserved_qty, 0))::integer
    END AS quantity,
    p.sale_price,
    p.image_url,
    COALESCE(p.colors, '{}'::text[]),
    COALESCE(p.sizes, '{}'::text[]),
    CASE
      WHEN CASE WHEN jsonb_typeof(COALESCE(p.variants, '[]'::jsonb)) = 'array'
                    THEN jsonb_array_length(COALESCE(p.variants, '[]'::jsonb)) > 0 ELSE false END
      THEN COALESCE(variant_result.available_variants, '[]'::jsonb)
      ELSE COALESCE(p.variants, '[]'::jsonb)
    END AS variants
  FROM public.products AS p
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(ir.quantity), 0)::integer AS reserved_qty
      FROM public.inventory_reservations AS ir
     WHERE ir.product_id = p.id
       AND (ir.expires_at > now() AND (lower(COALESCE(ir.status, '')) = 'active' OR upper(COALESCE(ir.status, '')) IN ('PENDING','WHATSAPP_RESERVED','WHATSAPP_CONFIRMED')))
  ) AS total_reserved ON true
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(
      jsonb_set(stock_rows.variant, '{stock}', to_jsonb(stock_rows.available_stock), true)
      ORDER BY stock_rows.ordinality
    ) AS available_variants
    FROM (
      SELECT
        base.variant,
        base.ordinality,
        GREATEST(0, base.stock_after_specific - LEAST(
          base.stock_after_specific,
          GREATEST(0, COALESCE(generic_reserved.reserved_qty, 0) -
            COALESCE(SUM(base.stock_after_specific) OVER (
              ORDER BY base.ordinality
              ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
            ), 0))
        ))::integer AS available_stock
      FROM (
        SELECT
          v.value AS variant,
          v.ordinality,
          GREATEST(0,
            COALESCE((v.value->>'stock')::integer, 0) - COALESCE(specific_reserved.reserved_qty, 0)
          )::integer AS stock_after_specific
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(COALESCE(p.variants, '[]'::jsonb)) = 'array' THEN COALESCE(p.variants, '[]'::jsonb) ELSE '[]'::jsonb END) WITH ORDINALITY AS v(value, ordinality)
        LEFT JOIN LATERAL (
          SELECT COALESCE(SUM(ir.quantity), 0)::integer AS reserved_qty
            FROM public.inventory_reservations AS ir
           WHERE ir.product_id = p.id
             AND (ir.expires_at > now() AND (lower(COALESCE(ir.status, '')) = 'active' OR upper(COALESCE(ir.status, '')) IN ('PENDING','WHATSAPP_RESERVED','WHATSAPP_CONFIRMED')))
             AND NOT (COALESCE(trim(ir.color), '') = '' AND COALESCE(trim(ir.size), '') = '')
             AND (CASE WHEN lower(trim(COALESCE(ir.color, ''))) IN ('', 'sin color') THEN '' ELSE lower(trim(ir.color)) END) =
                 (CASE WHEN lower(trim(COALESCE(v.value->>'color', ''))) IN ('', 'sin color') THEN '' ELSE lower(trim(v.value->>'color')) END)
             AND (CASE WHEN lower(trim(COALESCE(ir.size, ''))) IN ('', 'unica', 'Ãºnica') THEN '' ELSE lower(trim(ir.size)) END) =
                 (CASE WHEN lower(trim(COALESCE(v.value->>'size', ''))) IN ('', 'unica', 'Ãºnica') THEN '' ELSE lower(trim(v.value->>'size')) END)
        ) AS specific_reserved ON true
      ) AS base
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(ir.quantity), 0)::integer AS reserved_qty
          FROM public.inventory_reservations AS ir
         WHERE ir.product_id = p.id
           AND (ir.expires_at > now() AND (lower(COALESCE(ir.status, '')) = 'active' OR upper(COALESCE(ir.status, '')) IN ('PENDING','WHATSAPP_RESERVED','WHATSAPP_CONFIRMED')))
           AND COALESCE(trim(ir.color), '') = ''
           AND COALESCE(trim(ir.size), '') = ''
      ) AS generic_reserved
    ) AS stock_rows
  ) AS variant_result ON true
  ORDER BY p.category ASC, p.name ASC;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_public_catalog() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_catalog() TO anon, authenticated, service_role;