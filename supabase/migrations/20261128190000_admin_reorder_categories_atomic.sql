-- Reordenamiento atómico de categorías. Comparte el advisory lock con alta,
-- renombrado y eliminación para evitar intercalados entre administradores.
CREATE OR REPLACE FUNCTION public.admin_reorder_categories(p_category_ids bigint[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_expected_count integer;
  v_received_count integer;
  v_distinct_count integer;
BEGIN
  IF NOT public.is_store_admin() THEN
    RETURN jsonb_build_object('success', false, 'message', 'No tienes autorización para modificar categorías.');
  END IF;
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'Debes iniciar sesión nuevamente.');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('jm_categories_order_lock'));

  IF p_category_ids IS NULL OR cardinality(p_category_ids) = 0 THEN
    RETURN jsonb_build_object('success', false, 'message', 'La lista de categorías está vacía.');
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_category_ids) AS supplied(id) WHERE supplied.id IS NULL) THEN
    RETURN jsonb_build_object('success', false, 'message', 'La lista contiene identificadores inválidos.');
  END IF;

  SELECT count(*) INTO v_received_count FROM unnest(p_category_ids);
  SELECT count(DISTINCT supplied.id) INTO v_distinct_count FROM unnest(p_category_ids) AS supplied(id);
  IF v_received_count <> v_distinct_count THEN
    RETURN jsonb_build_object('success', false, 'message', 'La lista contiene categorías repetidas.');
  END IF;

  PERFORM 1 FROM public.categories ORDER BY id FOR UPDATE;
  SELECT count(*) INTO v_expected_count FROM public.categories;
  IF v_received_count <> v_expected_count OR EXISTS (
    SELECT 1
      FROM unnest(p_category_ids) AS supplied(id)
      LEFT JOIN public.categories AS c ON c.id = supplied.id
     WHERE c.id IS NULL
  ) THEN
    RETURN jsonb_build_object('success', false, 'message', 'La lista no coincide con todas las categorías actuales. Recarga e inténtalo de nuevo.');
  END IF;

  UPDATE public.categories AS c
     SET sort_order = ordered.ordinality::integer * 100
    FROM unnest(p_category_ids) WITH ORDINALITY AS ordered(id, ordinality)
   WHERE c.id = ordered.id;

  RETURN jsonb_build_object('success', true, 'message', 'Orden de categorías actualizado.', 'categories_updated', v_received_count);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('success', false, 'message', SQLERRM);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_reorder_categories(bigint[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_reorder_categories(bigint[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.admin_reorder_categories(bigint[]) TO authenticated;
