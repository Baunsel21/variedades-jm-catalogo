-- Validar el esquema de categorías antes de instalar una RPC que lo requiere.
-- Evita dejar una función aparentemente instalada en entornos con un esquema parcial.
DO $category_reorder_preflight$
DECLARE
  v_categories_oid oid := to_regclass('public.categories');
  v_id_type text;
  v_sort_order_type text;
BEGIN
  IF v_categories_oid IS NULL THEN
    RAISE EXCEPTION 'Category reorder prerequisites are missing: public.categories does not exist.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_class
    WHERE oid = v_categories_oid
      AND relkind IN ('r', 'p')
  ) THEN
    RAISE EXCEPTION 'Category reorder prerequisites are incompatible: public.categories must be a table.';
  END IF;

  SELECT format_type(a.atttypid, a.atttypmod)
    INTO v_id_type
    FROM pg_attribute AS a
   WHERE a.attrelid = v_categories_oid
     AND a.attname = 'id'
     AND a.attnum > 0
     AND NOT a.attisdropped;

  IF v_id_type IS NULL OR v_id_type NOT IN ('smallint', 'integer', 'bigint') THEN
    RAISE EXCEPTION 'Category reorder prerequisites are incompatible: public.categories.id must use an integer type (smallint, integer or bigint).';
  END IF;

  SELECT format_type(a.atttypid, a.atttypmod)
    INTO v_sort_order_type
    FROM pg_attribute AS a
   WHERE a.attrelid = v_categories_oid
     AND a.attname = 'sort_order'
     AND a.attnum > 0
     AND NOT a.attisdropped;

  IF v_sort_order_type IS NULL OR v_sort_order_type NOT IN ('smallint', 'integer', 'bigint') THEN
    RAISE EXCEPTION 'Category reorder prerequisites are incompatible: public.categories.sort_order must use an integer type.';
  END IF;
END
$category_reorder_preflight$;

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
