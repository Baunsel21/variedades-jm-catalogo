DO $preflight$
DECLARE
  messages_oid oid := to_regclass('realtime.messages');
  topic_oid oid := to_regprocedure('realtime.topic()');
  admin_oid oid := to_regprocedure('public.is_store_admin()');
  messages_rls boolean;
  admin_owner text;
  admin_is_definer boolean;
  admin_returns_boolean boolean;
  admin_config text[];
BEGIN
  IF messages_oid IS NULL THEN
    RAISE EXCEPTION 'Realtime preflight failed: realtime.messages does not exist';
  END IF;

  SELECT c.relrowsecurity
    INTO messages_rls
    FROM pg_class AS c
   WHERE c.oid = messages_oid;

  IF messages_rls IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Realtime preflight failed: RLS must already be enabled on realtime.messages';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_attribute AS a
     WHERE a.attrelid = messages_oid
       AND a.attname = 'topic'
       AND a.atttypid = 'text'::regtype
       AND a.attnotnull
       AND NOT a.attisdropped
  ) THEN
    RAISE EXCEPTION 'Realtime preflight failed: realtime.messages.topic must be a NOT NULL text column';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    RAISE EXCEPTION 'Realtime preflight failed: expected Supabase roles are missing';
  END IF;

  IF NOT has_table_privilege('anon', messages_oid, 'SELECT')
     OR NOT has_table_privilege('authenticated', messages_oid, 'SELECT')
     OR NOT has_table_privilege('authenticated', messages_oid, 'INSERT') THEN
    RAISE EXCEPTION 'Realtime preflight failed: existing minimal table grants are not present';
  END IF;

  IF topic_oid IS NULL
     OR NOT has_function_privilege('anon', topic_oid, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', topic_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'Realtime preflight failed: realtime.topic() or its existing grants are missing';
  END IF;

  IF admin_oid IS NULL THEN
    RAISE EXCEPTION 'Realtime preflight failed: public.is_store_admin() does not exist';
  END IF;

  SELECT r.rolname, p.prosecdef, p.prorettype = 'boolean'::regtype, p.proconfig
    INTO admin_owner, admin_is_definer, admin_returns_boolean, admin_config
    FROM pg_proc AS p
    JOIN pg_roles AS r ON r.oid = p.proowner
   WHERE p.oid = admin_oid
     AND p.pronargs = 0;

  IF admin_owner IS DISTINCT FROM 'postgres'
     OR admin_is_definer IS DISTINCT FROM true
     OR admin_returns_boolean IS DISTINCT FROM true
     OR NOT has_function_privilege('authenticated', admin_oid, 'EXECUTE')
     OR NOT ('search_path=public, pg_temp' = ANY(COALESCE(admin_config, ARRAY[]::text[]))) THEN
    RAISE EXCEPTION 'Realtime preflight failed: public.is_store_admin() does not match its verified SECURITY DEFINER contract';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_policies AS p
     WHERE p.schemaname = 'realtime'
       AND p.tablename = 'messages'
       AND p.cmd IN ('ALL', 'SELECT', 'INSERT')
       AND p.policyname NOT IN (
         'sirevya_public_catalog_read',
         'sirevya_public_catalog_admin_insert'
       )
  ) THEN
    RAISE EXCEPTION 'Realtime preflight failed: another SELECT/INSERT policy exists; refusing to broaden access';
  END IF;
END
$preflight$;

DROP POLICY IF EXISTS sirevya_public_catalog_read ON realtime.messages;
CREATE POLICY sirevya_public_catalog_read
  ON realtime.messages
  FOR SELECT
  TO anon, authenticated
  USING (
    topic = 'sirevya-public-catalog'
    AND realtime.topic() = 'sirevya-public-catalog'
  );

DROP POLICY IF EXISTS sirevya_public_catalog_admin_insert ON realtime.messages;
CREATE POLICY sirevya_public_catalog_admin_insert
  ON realtime.messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    topic = 'sirevya-public-catalog'
    AND realtime.topic() = 'sirevya-public-catalog'
    AND public.is_store_admin()
  );