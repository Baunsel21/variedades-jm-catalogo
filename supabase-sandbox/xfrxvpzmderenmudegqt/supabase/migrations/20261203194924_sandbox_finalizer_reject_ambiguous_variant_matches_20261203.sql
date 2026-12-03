-- Sandbox-only correction for xfrxvpzmderenmudegqt.
-- Preserve the current remote finalizer semantics; do not invoke reservation cleanup here.
CREATE OR REPLACE FUNCTION public.finalize_inventory_reservation(p_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record;
  v_product public.products%ROWTYPE;
  v_variants jsonb;
  v_new_variants jsonb;
  v_total integer;
  v_stock integer;
  v_variant jsonb;
  v_variant_ordinal bigint;
  v_match_count bigint;
  v_legacy boolean;
  v_count integer := 0;
BEGIN
  IF COALESCE(trim(p_reference), '') = '' THEN
    RETURN jsonb_build_object('success', false, 'message', 'Referencia vacía');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('sirevya-ref:' || p_reference));
  FOR r IN
    SELECT ir.*
    FROM public.inventory_reservations ir
    WHERE ir.reference = p_reference
      AND ((ir.status = 'active' AND ir.expires_at > now())
        OR (ir.status = 'PENDING' AND ir.expires_at > now())
        OR ir.status = 'WHATSAPP_CONFIRMED')
    ORDER BY ir.product_id, COALESCE(ir.color, ''), COALESCE(ir.size, '')
    FOR UPDATE
  LOOP
    SELECT * INTO v_product
    FROM public.products p
    WHERE p.id = r.product_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'No existe el producto de la reserva %', r.id;
    END IF;
    v_legacy := upper(COALESCE(r.status, '')) IN ('PENDING', 'WHATSAPP_CONFIRMED');
    v_variants := COALESCE(v_product.variants, '[]'::jsonb);
    IF jsonb_typeof(v_variants) = 'array' AND jsonb_array_length(v_variants) > 0 THEN
      IF v_legacy THEN
        NULL;
      ELSE
        v_variant := NULL;
        v_variant_ordinal := NULL;
        SELECT count(*), min(x.ordinality)
        INTO v_match_count, v_variant_ordinal
        FROM jsonb_array_elements(v_variants) WITH ORDINALITY AS x(value, ordinality)
        WHERE lower(trim(COALESCE(x.value->>'color', ''))) = lower(trim(COALESCE(r.color, '')))
          AND lower(trim(COALESCE(x.value->>'size', ''))) = lower(trim(COALESCE(r.size, '')));
        IF v_match_count = 0 THEN
          RAISE EXCEPTION 'No se encontró la variante de color/talla del producto %', v_product.code;
        ELSIF v_match_count <> 1 THEN
          RAISE EXCEPTION 'Coincidencia color/talla ambigua para el producto %: % variantes', v_product.code, v_match_count;
        END IF;
        SELECT GREATEST(0, COALESCE((x.value->>'stock')::integer, 0)), x.value
        INTO v_stock, v_variant
        FROM jsonb_array_elements(v_variants) WITH ORDINALITY AS x(value, ordinality)
        WHERE x.ordinality = v_variant_ordinal;
        IF v_variant IS NULL THEN
          RAISE EXCEPTION 'No se encontró la variante de color/talla del producto %', v_product.code;
        END IF;
        IF v_stock < r.quantity THEN
          RAISE EXCEPTION 'Stock insuficiente para finalizar %: disponibles %, solicitadas %', v_product.code, v_stock, r.quantity;
        END IF;
        SELECT COALESCE(jsonb_agg(
          CASE
            WHEN x.ordinality = v_variant_ordinal
            THEN jsonb_set(x.value, '{stock}', to_jsonb(GREATEST(0, COALESCE((x.value->>'stock')::integer, 0) - r.quantity)), true)
            ELSE x.value
          END ORDER BY x.ordinality), '[]'::jsonb)
        INTO v_new_variants
        FROM jsonb_array_elements(v_variants) WITH ORDINALITY AS x(value, ordinality);
        SELECT COALESCE(SUM(GREATEST(0, COALESCE((x.value->>'stock')::integer, 0))), 0)::integer
        INTO v_total
        FROM jsonb_array_elements(v_new_variants) AS x(value);
        UPDATE public.products
        SET variants = v_new_variants, quantity = v_total
        WHERE id = r.product_id;
      END IF;
    ELSIF NOT v_legacy THEN
      IF COALESCE(v_product.quantity, 0) < r.quantity THEN
        RAISE EXCEPTION 'Stock insuficiente para finalizar %', v_product.code;
      END IF;
      UPDATE public.products
      SET quantity = GREATEST(0, COALESCE(quantity, 0) - r.quantity)
      WHERE id = r.product_id;
    END IF;
    UPDATE public.inventory_reservations
    SET status = 'CONVERTED'
    WHERE id = r.id;
    v_count := v_count + 1;
  END LOOP;
  IF v_count = 0 THEN
    IF EXISTS (SELECT 1 FROM public.inventory_reservations WHERE reference = p_reference AND status = 'CONVERTED') THEN
      RETURN jsonb_build_object('success', true, 'already_finalized', true, 'reference', p_reference);
    END IF;
    RETURN jsonb_build_object('success', false, 'reference', p_reference, 'message', 'No hay una reserva vigente para finalizar; puede haber vencido o haberse liberado.');
  END IF;
  RETURN jsonb_build_object('success', true, 'reference', p_reference, 'items_finalized', v_count);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('success', false, 'reference', p_reference, 'message', SQLERRM);
END;
$function$;
