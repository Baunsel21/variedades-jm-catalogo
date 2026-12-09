BEGIN;

DO $preflight$
DECLARE
  v_definition text;
BEGIN
  IF to_regclass('public.store_settings') IS NULL
     OR to_regclass('public.categories') IS NULL
     OR to_regclass('public.products') IS NULL
     OR to_regprocedure('public.admin_delete_category(text)') IS NULL THEN
    RAISE EXCEPTION 'Sandbox homepage category cleanup prerequisites are missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
     WHERE attrelid='public.store_settings'::regclass
       AND attname='homepage_config' AND attnum>0 AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION 'Sandbox homepage category cleanup requires store_settings.homepage_config';
  END IF;
  v_definition:=pg_get_functiondef('public.admin_delete_category(text)'::regprocedure);
  IF v_definition NOT LIKE '%public.is_store_admin()%'
     OR v_definition NOT LIKE '%public.products%'
     OR v_definition NOT LIKE '%DELETE FROM public.categories%' THEN
    RAISE EXCEPTION 'Existing admin_delete_category(text) does not match the expected Sandbox contract';
  END IF;
END
$preflight$;

CREATE OR REPLACE FUNCTION public.admin_delete_category(p_name text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_category_id public.categories.id%TYPE;
  v_config jsonb;
  v_categories jsonb;
  v_banners jsonb;
BEGIN
  IF NOT public.is_store_admin() THEN
    RETURN jsonb_build_object('success', false, 'message', 'No tienes autorización para modificar categorías.');
  END IF;
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'Debes iniciar sesión nuevamente.');
  END IF;
  IF coalesce(trim(p_name), '') = '' THEN
    RETURN jsonb_build_object('success', false, 'message', 'Falta el nombre de la categoría.');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('jm_categories_order_lock'));
  SELECT c.id INTO v_category_id FROM public.categories AS c WHERE c.name = p_name FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'No se encontró la categoría.');
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.products AS p
     WHERE lower(trim(coalesce(p.category, ''))) = lower(trim(p_name))
  ) THEN
    RETURN jsonb_build_object('success', false, 'message', 'No puedes eliminar esta categoría porque todavía tiene productos. Primero cambia esos productos de categoría.');
  END IF;

  SELECT s.homepage_config INTO v_config
    FROM public.store_settings AS s
   WHERE s.id=1
   FOR UPDATE;
  IF v_config IS NOT NULL THEN
    IF jsonb_typeof(v_config->'categories')='array' THEN
      SELECT coalesce(jsonb_agg(e.value ORDER BY e.ordinality),'[]'::jsonb)
        INTO v_categories
        FROM jsonb_array_elements(v_config->'categories') WITH ORDINALITY AS e(value,ordinality)
       WHERE e.value->>'category_id' IS DISTINCT FROM v_category_id::text;
    ELSE
      v_categories:=coalesce(v_config->'categories','[]'::jsonb);
    END IF;

    IF jsonb_typeof(v_config->'banners')='array' THEN
      SELECT coalesce(jsonb_agg(
               CASE WHEN e.value->>'link_category_id'=v_category_id::text THEN
                 jsonb_set(
                   jsonb_set(e.value,'{link_type}',to_jsonb('none'::text),true),
                   '{link_category_id}','null'::jsonb,true
                 )
               ELSE e.value END
               ORDER BY e.ordinality
             ),'[]'::jsonb)
        INTO v_banners
        FROM jsonb_array_elements(v_config->'banners') WITH ORDINALITY AS e(value,ordinality);
    ELSE
      v_banners:=coalesce(v_config->'banners','[]'::jsonb);
    END IF;

    UPDATE public.store_settings AS s
       SET homepage_config=jsonb_set(
             jsonb_set(v_config,'{categories}',v_categories,true),
             '{banners}',v_banners,true
           ),
           updated_at=now(),
           updated_by=v_user_id
     WHERE s.id=1;
  END IF;

  DELETE FROM public.categories WHERE id=v_category_id;
  RETURN jsonb_build_object('success', true, 'message', 'Categoría eliminada.');
END;
$function$;

COMMIT;
