-- Respect the administrator's exhausted state in the public catalog.
-- Existing rows can have quantity = 0 while old variant JSON still has stock > 0.
-- Do not modify products or reservations; normalize only the read-only public RPC.
-- Read-only public catalog endpoint for static SEO generation.
-- This function intentionally has no cleanup or write operations.
CREATE OR REPLACE FUNCTION public.get_public_catalog_readonly()
RETURNS TABLE(id uuid, code text, name text, category text, quantity integer, sale_price numeric, image_url text, colors text[], sizes text[], variants jsonb)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RETURN QUERY
  SELECT
    p.id, p.code, p.name, p.category,
    CASE
      -- The administrator's aggregate quantity is the authoritative
      -- exhausted/available switch. Old product rows can retain positive
      -- variant JSON after the general quantity has been set to zero.
      WHEN GREATEST(0, COALESCE(p.quantity, 0)) = 0 THEN 0
      WHEN jsonb_typeof(COALESCE(p.variants, '[]'::jsonb)) = 'array'
           AND jsonb_array_length(COALESCE(p.variants, '[]'::jsonb)) > 0
      THEN COALESCE((
        SELECT SUM(GREATEST(0, COALESCE((v.value->>'stock')::integer, 0)))::integer
        FROM jsonb_array_elements(COALESCE(vr.available_variants, '[]'::jsonb)) AS v(value)
      ), 0)
      ELSE GREATEST(0, COALESCE(p.quantity, 0) - COALESCE(tr.reserved_qty, 0))::integer
    END,
    p.sale_price, p.image_url, COALESCE(p.colors, '{}'::text[]), COALESCE(p.sizes, '{}'::text[]),
    CASE
      WHEN GREATEST(0, COALESCE(p.quantity, 0)) = 0
           AND jsonb_typeof(COALESCE(p.variants, '[]'::jsonb)) = 'array'
           AND jsonb_array_length(COALESCE(p.variants, '[]'::jsonb)) > 0
      THEN COALESCE((
        SELECT jsonb_agg(jsonb_set(v.value, '{stock}', '0'::jsonb, true) ORDER BY v.ordinality)
        FROM jsonb_array_elements(COALESCE(p.variants, '[]'::jsonb)) WITH ORDINALITY AS v(value, ordinality)
      ), '[]'::jsonb)
      WHEN jsonb_typeof(COALESCE(p.variants, '[]'::jsonb)) = 'array'
           AND jsonb_array_length(COALESCE(p.variants, '[]'::jsonb)) > 0
      THEN COALESCE(vr.available_variants, '[]'::jsonb)
      ELSE COALESCE(p.variants, '[]'::jsonb)
    END
  FROM public.products p
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(ir.quantity), 0)::integer reserved_qty
    FROM public.inventory_reservations ir
    WHERE ir.product_id = p.id AND ir.expires_at > now()
      AND (lower(COALESCE(ir.status, '')) = 'active'
        OR upper(COALESCE(ir.status, '')) IN ('PENDING','WHATSAPP_RESERVED','WHATSAPP_CONFIRMED'))
  ) tr ON true
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_set(sr.variant, '{stock}', to_jsonb(sr.available_stock), true) ORDER BY sr.ordinality) available_variants
    FROM (
      SELECT b.variant, b.ordinality,
        GREATEST(0, b.stock_after_specific - LEAST(
          b.stock_after_specific,
          GREATEST(0, COALESCE(gr.reserved_qty, 0) -
            COALESCE(SUM(b.stock_after_specific) OVER (
              ORDER BY b.ordinality ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
            ), 0))
        ))::integer available_stock
      FROM (
        SELECT v.value variant, v.ordinality,
          GREATEST(0, COALESCE((v.value->>'stock')::integer, 0) - COALESCE(sr.reserved_qty, 0))::integer stock_after_specific
        FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(COALESCE(p.variants, '[]'::jsonb)) = 'array'
            THEN COALESCE(p.variants, '[]'::jsonb) ELSE '[]'::jsonb END
        ) WITH ORDINALITY v(value, ordinality)
        LEFT JOIN LATERAL (
          SELECT COALESCE(SUM(ir.quantity), 0)::integer reserved_qty
          FROM public.inventory_reservations ir
          WHERE ir.product_id = p.id AND ir.expires_at > now()
            AND (lower(COALESCE(ir.status, '')) = 'active'
              OR upper(COALESCE(ir.status, '')) IN ('PENDING','WHATSAPP_RESERVED','WHATSAPP_CONFIRMED'))
            AND NOT (COALESCE(trim(ir.color), '') = '' AND COALESCE(trim(ir.size), '') = '')
            AND (CASE WHEN lower(trim(COALESCE(ir.color, ''))) IN ('', 'sin color') THEN '' ELSE lower(trim(ir.color)) END) =
                (CASE WHEN lower(trim(COALESCE(v.value->>'color', ''))) IN ('', 'sin color') THEN '' ELSE lower(trim(v.value->>'color')) END)
            AND (CASE WHEN lower(trim(COALESCE(ir.size, ''))) IN ('', 'unica', 'única') THEN '' ELSE lower(trim(ir.size)) END) =
                (CASE WHEN lower(trim(COALESCE(v.value->>'size', ''))) IN ('', 'unica', 'única') THEN '' ELSE lower(trim(v.value->>'size')) END)
        ) sr ON true
      ) b
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(ir.quantity), 0)::integer reserved_qty
        FROM public.inventory_reservations ir
        WHERE ir.product_id = p.id AND ir.expires_at > now()
          AND (lower(COALESCE(ir.status, '')) = 'active'
            OR upper(COALESCE(ir.status, '')) IN ('PENDING','WHATSAPP_RESERVED','WHATSAPP_CONFIRMED'))
          AND COALESCE(trim(ir.color), '') = '' AND COALESCE(trim(ir.size), '') = ''
      ) gr
    ) sr
  ) vr ON true
  ORDER BY p.category ASC, p.name ASC;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_public_catalog_readonly() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_catalog_readonly() TO anon, authenticated;

