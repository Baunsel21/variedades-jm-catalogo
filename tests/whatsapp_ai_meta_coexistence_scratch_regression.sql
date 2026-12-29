-- Regresión de supabase/migrations/20261229080000_whatsapp_ai_meta_coexistence.sql
\set ON_ERROR_STOP on
DO $$
DECLARE v_ok boolean;
BEGIN
  -- 1. Los dos valores aleatorios propios se generan una sola vez.
  PERFORM 1 FROM vault.decrypted_secrets WHERE name='WHATSAPP_VERIFY_TOKEN' AND length(decrypted_secret)=48;
  IF NOT FOUND THEN RAISE EXCEPTION 'VERIFY_TOKEN no generado (48 hex)'; END IF;
  PERFORM 1 FROM vault.decrypted_secrets WHERE name='WHATSAPP_PSEUDONYM_KEY' AND octet_length(decode(decrypted_secret,'base64'))=32;
  IF NOT FOUND THEN RAISE EXCEPTION 'PSEUDONYM_KEY no generado (32 bytes base64)'; END IF;
  PERFORM 1 FROM vault.decrypted_secrets WHERE name='OTRO_SECRETO_AJENO' AND decrypted_secret='no-tocar';
  IF NOT FOUND THEN RAISE EXCEPTION 'secreto ajeno modificado'; END IF;

  -- 2. Tabla privada sin acceso a roles API.
  IF has_table_privilege('anon','private.whatsapp_ai_meta_connection','select') THEN RAISE EXCEPTION 'anon lee la tabla'; END IF;
  IF has_table_privilege('authenticated','private.whatsapp_ai_meta_connection','select') THEN RAISE EXCEPTION 'authenticated lee la tabla'; END IF;
  IF has_table_privilege('service_role','private.whatsapp_ai_meta_connection','select') THEN RAISE EXCEPTION 'service_role tiene DML directo'; END IF;

  -- 3. RPC de Vault solo para service_role.
  IF has_function_privilege('anon','public.whatsapp_ai_meta_secret(text)','execute') THEN RAISE EXCEPTION 'anon puede leer Vault'; END IF;
  IF has_function_privilege('authenticated','public.whatsapp_ai_meta_secret(text)','execute') THEN RAISE EXCEPTION 'authenticated puede leer Vault'; END IF;
  IF has_function_privilege('authenticated','public.whatsapp_ai_store_meta_secret(text,text)','execute') THEN RAISE EXCEPTION 'authenticated puede escribir Vault'; END IF;
  IF has_function_privilege('service_role','public.whatsapp_ai_meta_secret(text)','execute') IS NOT TRUE THEN RAISE EXCEPTION 'service_role sin lectura'; END IF;

  -- 4. Lectura de las 6 credenciales; lista blanca.
  IF public.whatsapp_ai_meta_secret('WHATSAPP_VERIFY_TOKEN') IS NULL THEN RAISE EXCEPTION 'sin verify token'; END IF;
  IF public.whatsapp_ai_meta_secret('OTRO_SECRETO_AJENO') IS NOT NULL THEN RAISE EXCEPTION 'lista blanca rota'; END IF;
  IF public.whatsapp_ai_meta_secret('WHATSAPP_SENDER_ENABLED') IS NOT NULL THEN RAISE EXCEPTION 'interruptor de envío expuesto'; END IF;

  -- 5. Escritura (upsert) y rechazo de nombres ajenos.
  IF public.whatsapp_ai_store_meta_secret('WHATSAPP_GRAPH_API_VERSION','v27.0') IS NOT TRUE THEN RAISE EXCEPTION 'no guarda'; END IF;
  IF public.whatsapp_ai_meta_secret('WHATSAPP_GRAPH_API_VERSION') <> 'v27.0' THEN RAISE EXCEPTION 'no lee lo guardado'; END IF;
  IF public.whatsapp_ai_store_meta_secret('OTRO_SECRETO_AJENO','x') THEN RAISE EXCEPTION 'escribe secretos ajenos'; END IF;
  IF public.whatsapp_ai_meta_secret('OTRO_SECRETO_AJENO') <> 'no-tocar' THEN RAISE EXCEPTION 'sobreescribió secreto ajeno'; END IF;

  -- 6. Registro de conexión sin tokens.
  PERFORM public.whatsapp_ai_record_meta_connection(jsonb_build_object(
    'waba_id','102290129340398','phone_number_id','106540352242922',
    'display_phone_number','+57 324 368 3383','is_on_biz_app',true,'platform_type','CLOUD_API',
    'graph_api_version','v27.0','onboarding_event','FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
    'access_token_stored',true,'contacts_sync_requested',true,'history_sync_requested',true));
  PERFORM 1 FROM private.whatsapp_ai_meta_connection WHERE id=1 AND is_on_biz_app AND platform_type='CLOUD_API';
  IF NOT FOUND THEN RAISE EXCEPTION 'no registró conexión'; END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='private'
              AND table_name='whatsapp_ai_meta_connection' AND column_name ~ 'token' AND column_name <> 'access_token_updated_at') THEN
    RAISE EXCEPTION 'columna con token';
  END IF;
  BEGIN
    PERFORM public.whatsapp_ai_record_meta_connection('{"phone_number_id":"no-numerico"}');
    RAISE EXCEPTION 'aceptó id inválido';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- 7. Administración: guardas is_store_admin y permisos.
  PERFORM set_config('sirevya.test.is_admin','off',true);
  BEGIN
    PERFORM public.admin_get_whatsapp_meta_status();
    RAISE EXCEPTION 'no-admin leyó estado';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('sirevya.test.is_admin','on',true);
  PERFORM public.admin_save_whatsapp_meta_app('236484624622562','111222333444555');
  IF (public.admin_get_whatsapp_meta_status()->>'app_id') <> '236484624622562' THEN RAISE EXCEPTION 'app_id no guardado'; END IF;
  IF (public.admin_get_whatsapp_meta_status()->'secrets_present')::jsonb ? 'WHATSAPP_SENDER_ENABLED' THEN RAISE EXCEPTION 'estado expone interruptor'; END IF;
  IF (public.admin_get_whatsapp_meta_status())::text ~ ('no-tocar|' || left(public.whatsapp_ai_meta_secret('WHATSAPP_VERIFY_TOKEN'),12)) THEN RAISE EXCEPTION 'estado expone valores'; END IF;
  BEGIN
    PERFORM public.admin_save_whatsapp_meta_app('x;drop','1');
    RAISE EXCEPTION 'app_id inválido aceptado';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM='app_id inválido aceptado' THEN RAISE; END IF;
  END;
  IF has_function_privilege('anon','public.admin_get_whatsapp_meta_status()','execute') THEN RAISE EXCEPTION 'anon ejecuta admin status'; END IF;
  PERFORM set_config('sirevya.test.is_admin','off',true);
END $$;
\echo 'PASS: WhatsApp Meta coexistence migration validated on disposable PostgreSQL 17.'
