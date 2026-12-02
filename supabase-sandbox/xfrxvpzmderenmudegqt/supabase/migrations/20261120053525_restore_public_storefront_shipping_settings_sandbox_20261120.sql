CREATE OR REPLACE FUNCTION public.get_public_storefront_shipping_settings()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
DECLARE
  v_row public.storefront_shipping_settings%ROWTYPE;
  v_rules jsonb;
  v_free_shipping_in_cali boolean;
BEGIN
  SELECT * INTO v_row FROM public.storefront_shipping_settings WHERE id=1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'message','La configuración de envíos no está disponible.');
  END IF;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id',active_rules.id,
      'scope',active_rules.scope,
      'name',active_rules.name,
      'priority',active_rules.priority,
      'shipping_cost',active_rules.shipping_cost,
      'free_shipping_threshold',active_rules.free_shipping_threshold,
      'destinations',active_rules.destinations
    ) ORDER BY CASE WHEN active_rules.scope='city' THEN 0 ELSE 1 END,
                     active_rules.priority DESC,active_rules.id
  ),'[]'::jsonb)
  INTO v_rules
  FROM (
    SELECT r.id,r.scope,r.name,r.priority,r.shipping_cost,r.free_shipping_threshold,
           coalesce(array_agg(d.destination ORDER BY d.destination_key),ARRAY[]::text[]) AS destinations
      FROM public.storefront_shipping_rules AS r
      LEFT JOIN public.storefront_shipping_rule_destinations AS d ON d.rule_id=r.id
     WHERE r.enabled=true
     GROUP BY r.id,r.scope,r.name,r.priority,r.shipping_cost,r.free_shipping_threshold
     ORDER BY CASE WHEN r.scope='city' THEN 0 ELSE 1 END,r.priority DESC,r.id
     LIMIT 500
  ) AS active_rules;

  SELECT coalesce((
    SELECT r.shipping_cost=0
      FROM public.storefront_shipping_rule_destinations AS d
      JOIN public.storefront_shipping_rules AS r ON r.id=d.rule_id
     WHERE r.enabled IS TRUE AND r.scope='city' AND d.destination_key='cali'
     ORDER BY r.priority DESC,r.id
     LIMIT 1
  ),true)
  INTO v_free_shipping_in_cali;

  RETURN jsonb_build_object(
    'success',true,
    'national_shipping_cost',v_row.national_shipping_cost,
    'free_shipping_threshold',v_row.free_shipping_threshold,
    'free_shipping_in_cali',v_free_shipping_in_cali,
    'destination_rules',v_rules,
    'updated_at',v_row.updated_at
  );
END
$function$;
REVOKE ALL ON FUNCTION public.get_public_storefront_shipping_settings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_storefront_shipping_settings() TO anon,authenticated,service_role;