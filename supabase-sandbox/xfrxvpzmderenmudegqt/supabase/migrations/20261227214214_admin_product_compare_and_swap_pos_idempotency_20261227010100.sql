-- Protección local propuesta para ediciones concurrentes del catálogo y reintentos POS.
-- Requiere el contrato existente public.products, public.is_store_admin(), auth.uid()
-- y admin_register_inventory_sale_secure(uuid,integer,date,text,text).
-- No modifica checkout, Wompi, reservas, pedidos ni los RPC canónicos de inventario.
-- Instalación atómica: se aplica completa o no se aplica.

BEGIN;

-- Preflight (solo lectura): falla cerrado antes de crear cualquier objeto si el
-- esquema no cumple el contrato que consumen estas funciones.
DO $preflight$
BEGIN
  IF to_regclass('public.products') IS NULL
     OR to_regprocedure('public.is_store_admin()') IS NULL
     OR to_regprocedure('auth.uid()') IS NULL
     OR (to_regprocedure('public.admin_register_inventory_sale_secure(uuid,integer,date,text,text,uuid)') IS NULL
         AND to_regprocedure('public.admin_register_inventory_sale_secure(uuid,integer,date,text,text)') IS NULL) THEN
    RAISE EXCEPTION 'POS idempotente requiere public.products, public.is_store_admin(), auth.uid() y admin_register_inventory_sale_secure (firma de 5 o 6 argumentos); no se aplicaron cambios.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.products'::regclass AND attname='id' AND atttypid='uuid'::regtype AND attnum>0 AND NOT attisdropped) THEN
    RAISE EXCEPTION 'POS idempotente requiere public.products.id uuid; no se aplicaron cambios.';
  END IF;
END
$preflight$;

-- Si sirevya_private ya existe con objetos de otros módulos (por ejemplo R2 en
-- Sandbox) se reutiliza: solo se restringe el acceso de anon/authenticated.
CREATE SCHEMA IF NOT EXISTS sirevya_private;
REVOKE ALL ON SCHEMA sirevya_private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS sirevya_private.admin_pos_sale_requests (
  request_id uuid PRIMARY KEY,
  actor_id uuid NOT NULL,
  product_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  sale_date date NOT NULL,
  color text NOT NULL DEFAULT '',
  size text NOT NULL DEFAULT '',
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE sirevya_private.admin_pos_sale_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE sirevya_private.admin_pos_sale_requests FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_update_product_if_unchanged_secure(
  p_product_id uuid,
  p_expected_snapshot jsonb,
  p_product_patch jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_current public.products%ROWTYPE;
  v_next public.products%ROWTYPE;
  v_updated jsonb;
  v_assignment text;
  v_missing text;
  v_allowed constant text[] := ARRAY[
    'code','name','category','colors','sizes','variants','quantity','cost_price',
    'sale_price','location','description','size_guide','size_guide_image','image_url'
  ];
BEGIN
  IF public.is_store_admin() IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('success',false,'code','FORBIDDEN','message','No tienes autorización para editar productos.');
  END IF;
  IF p_product_id IS NULL
     OR jsonb_typeof(p_expected_snapshot) IS DISTINCT FROM 'object'
     OR p_expected_snapshot->>'id' IS DISTINCT FROM p_product_id::text
     OR jsonb_typeof(p_product_patch) IS DISTINCT FROM 'object'
     OR p_product_patch='{}'::jsonb THEN
    RETURN jsonb_build_object('success',false,'code','INVALID_REQUEST','message','La versión o los cambios del producto no son válidos.');
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_product_patch) AS patch(key)
    WHERE NOT (patch.key=ANY(v_allowed))
  ) THEN
    RETURN jsonb_build_object('success',false,'code','INVALID_PATCH','message','El cambio contiene campos que el editor no puede modificar.');
  END IF;

  SELECT p.* INTO v_current
  FROM public.products AS p
  WHERE p.id=p_product_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success',false,'code','NOT_FOUND','message','El producto ya no existe.');
  END IF;
  IF to_jsonb(v_current) IS DISTINCT FROM p_expected_snapshot THEN
    RETURN jsonb_build_object('success',false,'code','CONFLICT','message','El producto cambió desde que se abrió el formulario.');
  END IF;

  SELECT string_agg(patch.key,', ' ORDER BY patch.key)
  INTO v_missing
  FROM jsonb_object_keys(p_product_patch) AS patch(key)
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute AS a
    WHERE a.attrelid='public.products'::regclass
      AND a.attname=patch.key
      AND a.attnum>0
      AND NOT a.attisdropped
      AND a.attgenerated=''
      AND a.attidentity=''
  );
  IF v_missing IS NOT NULL THEN
    RETURN jsonb_build_object('success',false,'code','SCHEMA_MISMATCH','message','Faltan columnas de producto requeridas por el editor: '||v_missing||'.');
  END IF;

  v_next := jsonb_populate_record(v_current,p_product_patch);
  SELECT string_agg(format('%1$I = ($1).%1$I',patch.key),', ' ORDER BY patch.key)
  INTO v_assignment
  FROM jsonb_object_keys(p_product_patch) AS patch(key);
  EXECUTE format(
    'UPDATE public.products AS p SET %s WHERE p.id=$2 RETURNING to_jsonb(p)',
    v_assignment
  ) INTO v_updated USING v_next,p_product_id;

  RETURN jsonb_build_object('success',true,'product',v_updated);
END;
$function$;

COMMENT ON FUNCTION public.admin_update_product_if_unchanged_secure(uuid,jsonb,jsonb) IS
  'Actualiza solo campos permitidos si la fila completa coincide con el snapshot abierto por el admin; no depende de updated_at.';

CREATE OR REPLACE FUNCTION public.admin_register_inventory_sale_idempotent(
  p_request_id uuid,
  p_product_id uuid,
  p_quantity integer,
  p_sale_date date,
  p_color text DEFAULT '',
  p_size text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid;
  v_request sirevya_private.admin_pos_sale_requests%ROWTYPE;
  v_result jsonb;
BEGIN
  IF public.is_store_admin() IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('success',false,'code','FORBIDDEN','message','No tienes autorización para registrar ventas de inventario.');
  END IF;
  v_actor := auth.uid();
  IF v_actor IS NULL OR p_request_id IS NULL OR p_product_id IS NULL OR p_quantity IS NULL OR p_quantity<1 OR p_sale_date IS NULL THEN
    RETURN jsonb_build_object('success',false,'code','INVALID_REQUEST','message','Los datos de la venta POS no son válidos.');
  END IF;

  INSERT INTO sirevya_private.admin_pos_sale_requests
    (request_id,actor_id,product_id,quantity,sale_date,color,size)
  VALUES
    (p_request_id,v_actor,p_product_id,p_quantity,p_sale_date,coalesce(p_color,''),coalesce(p_size,''))
  ON CONFLICT (request_id) DO NOTHING;

  SELECT * INTO v_request
  FROM sirevya_private.admin_pos_sale_requests
  WHERE request_id=p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se pudo reservar el identificador idempotente de la venta POS';
  END IF;
  IF v_request.actor_id IS DISTINCT FROM v_actor
     OR v_request.product_id IS DISTINCT FROM p_product_id
     OR v_request.quantity IS DISTINCT FROM p_quantity
     OR v_request.sale_date IS DISTINCT FROM p_sale_date
     OR v_request.color IS DISTINCT FROM coalesce(p_color,'')
     OR v_request.size IS DISTINCT FROM coalesce(p_size,'') THEN
    RETURN jsonb_build_object('success',false,'code','IDEMPOTENCY_KEY_REUSED','message','El identificador de esta venta ya está ligado a otros datos. Reintenta únicamente la operación original.');
  END IF;
  IF v_request.result IS NOT NULL THEN
    RETURN v_request.result;
  END IF;

  -- Producción y Sandbox no tienen la misma firma canónica de inventario:
  --   * 6 argumentos (...text,text,uuid p_request_id): idempotente por operation_key (Sandbox).
  --   * 5 argumentos (...text,text): sin clave de operación (Producción).
  -- Se elige en tiempo de ejecución para que el mismo archivo sea seguro en ambos entornos.
  IF to_regprocedure('public.admin_register_inventory_sale_secure(uuid,integer,date,text,text,uuid)') IS NOT NULL THEN
    v_result := public.admin_register_inventory_sale_secure(
      p_product_id,p_quantity,p_sale_date,coalesce(p_color,''),coalesce(p_size,''),p_request_id
    );
    IF v_result->>'code'='SALE_REQUEST_ID_REUSED' THEN
      v_result := jsonb_set(v_result,'{code}','"IDEMPOTENCY_KEY_REUSED"');
    END IF;
  ELSIF to_regprocedure('public.admin_register_inventory_sale_secure(uuid,integer,date,text,text)') IS NOT NULL THEN
    v_result := public.admin_register_inventory_sale_secure(
      p_product_id,p_quantity,p_sale_date,coalesce(p_color,''),coalesce(p_size,'')
    );
  ELSE
    v_result := jsonb_build_object('success',false,'code','INVENTORY_RPC_MISSING','message','La RPC canónica de inventario no está instalada en este entorno; no se registró ninguna venta.');
  END IF;
  IF v_result IS NULL THEN
    v_result := jsonb_build_object('success',false,'code','NO_RESULT','message','La RPC canónica de inventario no devolvió una confirmación.');
  END IF;
  -- Un resultado fallido no modificó inventario: se libera la clave para que un
  -- reintento con los mismos datos vuelva a evaluarse en lugar de repetir el error.
  IF v_result->>'success' IS DISTINCT FROM 'true' THEN
    DELETE FROM sirevya_private.admin_pos_sale_requests WHERE request_id=p_request_id;
    RETURN v_result;
  END IF;
  UPDATE sirevya_private.admin_pos_sale_requests
  SET result=v_result
  WHERE request_id=p_request_id;
  RETURN v_result;
END;
$function$;

COMMENT ON FUNCTION public.admin_register_inventory_sale_idempotent(uuid,uuid,integer,date,text,text) IS
  'Serializa reintentos por request_id y delega el único cambio de inventario a la RPC segura canónica (6 argumentos idempotente si existe; si no, 5 argumentos). Los fallos liberan la clave.';

REVOKE EXECUTE ON FUNCTION public.admin_update_product_if_unchanged_secure(uuid,jsonb,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_product_if_unchanged_secure(uuid,jsonb,jsonb) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_register_inventory_sale_idempotent(uuid,uuid,integer,date,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_register_inventory_sale_idempotent(uuid,uuid,integer,date,text,text) TO authenticated;

COMMIT;
