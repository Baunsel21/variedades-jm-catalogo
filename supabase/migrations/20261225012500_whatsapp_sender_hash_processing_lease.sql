-- PREPARACIÓN LOCAL únicamente. No aplicar en Production/Sandbox ni desplegar.
-- Serializa el procesamiento por remitente y retiene el hash hasta 30 días tras liberar/expirar la lease.
BEGIN;

-- Fail closed antes del primer cambio: esta migración modifica grants y reemplaza
-- RPCs existentes; valida que el esquema sea exactamente el contrato esperado.
DO $preflight$
DECLARE
  v_required record;
  v_table text;
  v_oid oid;
  v_actual_type text;
  v_actual_not_null boolean;
  v_actual_default text;
  v_actual_identity text;
  v_constraint_type text;
  v_constraint_definition text;
  v_constraint_validated boolean;
  v_index_definition text;
  v_index_predicate text;
  v_index_valid boolean;
  v_index_ready boolean;
  v_index_unique boolean;
  v_sender_table_exists boolean;
  v_sender_token_exists boolean;
  v_return_oid oid;
  v_all_arg_types oid[];
  v_arg_modes "char"[];
  v_expected_return oid;
  v_argnames text[];
  v_default_count integer;
  v_is_set boolean;
  v_is_security_definer boolean;
  v_language text;
  v_config text[];
  v_privilege text;
BEGIN
  IF to_regrole('anon') IS NULL OR to_regrole('authenticated') IS NULL OR to_regrole('service_role') IS NULL
     OR NOT has_schema_privilege('service_role','public','USAGE') THEN
    RAISE EXCEPTION 'WhatsApp lease preflight requires Supabase roles and service_role schema usage.';
  END IF;
  FOREACH v_table IN ARRAY ARRAY[
    'whatsapp_ai_inbox','whatsapp_ai_conversations','whatsapp_ai_outbox','whatsapp_ai_human_handoff_queue'
  ] LOOP
    IF to_regclass('public.'||v_table) IS NULL THEN
      RAISE EXCEPTION 'WhatsApp lease preflight missing table: public.%',v_table;
    END IF;
  END LOOP;
  IF to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION 'WhatsApp lease preflight missing auth.users required by human handoff assignments.';
  END IF;
  v_sender_table_exists := to_regclass('public.whatsapp_ai_sender_leases') IS NOT NULL;

  -- OIDs reales, nullability, defaults e identidad (no basta la existencia nominal).
  FOR v_required IN
    SELECT * FROM (VALUES
      ('whatsapp_ai_inbox','id','bigint',true,'__NONE__','d'),
      ('whatsapp_ai_inbox','provider_event_id','text',true,'__NONE__',''),
      ('whatsapp_ai_inbox','sender_hash','text',true,'__NONE__',''),
      ('whatsapp_ai_inbox','message_type','text',true,'''unknown''::text',''),
      ('whatsapp_ai_inbox','payload','jsonb',true,'__NONE__',''),
      ('whatsapp_ai_inbox','intent','text',false,'__NONE__',''),
      ('whatsapp_ai_inbox','status','text',true,'''pending''::text',''),
      ('whatsapp_ai_inbox','attempts','integer',true,'0',''),
      ('whatsapp_ai_inbox','available_at','timestamp with time zone',true,'now()',''),
      ('whatsapp_ai_inbox','lease_until','timestamp with time zone',false,'__NONE__',''),
      ('whatsapp_ai_inbox','processed_at','timestamp with time zone',false,'__NONE__',''),
      ('whatsapp_ai_inbox','created_at','timestamp with time zone',true,'now()',''),
      ('whatsapp_ai_conversations','sender_hash','text',true,'__NONE__',''),
      ('whatsapp_ai_conversations','state','jsonb',true,'''{}''::jsonb',''),
      ('whatsapp_ai_conversations','human_handoff','boolean',true,'false',''),
      ('whatsapp_ai_conversations','last_activity_at','timestamp with time zone',true,'now()',''),
      ('whatsapp_ai_conversations','expires_at','timestamp with time zone',true,'__NOW_PLUS_30_DAYS__',''),
      ('whatsapp_ai_conversations','updated_at','timestamp with time zone',true,'now()',''),
      ('whatsapp_ai_outbox','id','bigint',true,'__NONE__','d'),
      ('whatsapp_ai_outbox','inbox_id','bigint',false,'__NONE__',''),
      ('whatsapp_ai_outbox','dedupe_key','text',true,'__NONE__',''),
      ('whatsapp_ai_outbox','recipient_hash','text',true,'__NONE__',''),
      ('whatsapp_ai_outbox','recipient_ciphertext','text',true,'__NONE__',''),
      ('whatsapp_ai_outbox','payload','jsonb',true,'__NONE__',''),
      ('whatsapp_ai_outbox','expires_at','timestamp with time zone',true,'__NONE__',''),
      ('whatsapp_ai_outbox','status','text',true,'''pending''::text',''),
      ('whatsapp_ai_outbox','attempts','integer',true,'0',''),
      ('whatsapp_ai_outbox','available_at','timestamp with time zone',true,'now()',''),
      ('whatsapp_ai_outbox','lease_until','timestamp with time zone',false,'__NONE__',''),
      ('whatsapp_ai_outbox','sent_at','timestamp with time zone',false,'__NONE__',''),
      ('whatsapp_ai_outbox','created_at','timestamp with time zone',true,'now()',''),
      ('whatsapp_ai_outbox','lease_token','uuid',false,'__NONE__',''),
      ('whatsapp_ai_outbox','provider_message_id','text',false,'__NONE__',''),
      ('whatsapp_ai_outbox','provider_status','text',true,'''not_sent''::text',''),
      ('whatsapp_ai_outbox','last_http_status','integer',false,'__NONE__',''),
      ('whatsapp_ai_outbox','last_error_code','text',false,'__NONE__',''),
      ('whatsapp_ai_human_handoff_queue','id','bigint',true,'__NONE__','d'),
      ('whatsapp_ai_human_handoff_queue','inbox_id','bigint',false,'__NONE__',''),
      ('whatsapp_ai_human_handoff_queue','sender_hash','text',true,'__NONE__',''),
      ('whatsapp_ai_human_handoff_queue','recipient_ciphertext','jsonb',false,'__NONE__',''),
      ('whatsapp_ai_human_handoff_queue','message_ciphertext','jsonb',false,'__NONE__',''),
      ('whatsapp_ai_human_handoff_queue','intent','text',true,'''human''::text',''),
      ('whatsapp_ai_human_handoff_queue','reason','text',true,'''requested''::text',''),
      ('whatsapp_ai_human_handoff_queue','status','text',true,'''open''::text',''),
      ('whatsapp_ai_human_handoff_queue','assigned_to','uuid',false,'__NONE__',''),
      ('whatsapp_ai_human_handoff_queue','assigned_at','timestamp with time zone',false,'__NONE__',''),
      ('whatsapp_ai_human_handoff_queue','resolved_at','timestamp with time zone',false,'__NONE__',''),
      ('whatsapp_ai_human_handoff_queue','created_at','timestamp with time zone',true,'now()',''),
      ('whatsapp_ai_human_handoff_queue','updated_at','timestamp with time zone',true,'now()',''),
      ('whatsapp_ai_human_handoff_queue','expires_at','timestamp with time zone',true,'__NOW_PLUS_30_DAYS__','')
    ) AS required(table_name,column_name,type_name,not_null,default_expr,identity_kind)
  LOOP
    SELECT pg_catalog.format_type(a.atttypid,a.atttypmod),a.attnotnull,
           pg_catalog.pg_get_expr(d.adbin,d.adrelid),a.attidentity::text
      INTO v_actual_type,v_actual_not_null,v_actual_default,v_actual_identity
      FROM pg_catalog.pg_attribute AS a
      JOIN pg_catalog.pg_class AS r ON r.oid=a.attrelid
      JOIN pg_catalog.pg_namespace AS n ON n.oid=r.relnamespace
      LEFT JOIN pg_catalog.pg_attrdef AS d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
     WHERE n.nspname='public' AND r.relname=v_required.table_name
       AND a.attname=v_required.column_name AND a.attnum>0 AND NOT a.attisdropped;
    IF NOT FOUND OR v_actual_type IS DISTINCT FROM v_required.type_name
       OR v_actual_not_null IS DISTINCT FROM v_required.not_null
       OR v_actual_identity IS DISTINCT FROM v_required.identity_kind THEN
      RAISE EXCEPTION 'WhatsApp lease preflight mismatched column shape: public.%.%',v_required.table_name,v_required.column_name;
    END IF;
    IF v_required.default_expr='__NONE__' THEN
      IF v_actual_default IS NOT NULL THEN
        RAISE EXCEPTION 'WhatsApp lease preflight unexpected default on public.%.%',v_required.table_name,v_required.column_name;
      END IF;
    ELSIF v_required.default_expr='__NOW_PLUS_30_DAYS__' THEN
      IF v_actual_default IS NULL OR v_actual_default NOT ILIKE '%now()%' OR v_actual_default NOT ILIKE '%30 days%' THEN
        RAISE EXCEPTION 'WhatsApp lease preflight mismatched 30-day default on public.%.%',v_required.table_name,v_required.column_name;
      END IF;
    ELSIF v_actual_default IS DISTINCT FROM v_required.default_expr THEN
      RAISE EXCEPTION 'WhatsApp lease preflight mismatched default on public.%.% (expected %, found %).',
        v_required.table_name,v_required.column_name,v_required.default_expr,v_actual_default;
    END IF;
  END LOOP;

  -- sender_lease_token is added only after verifying any pre-existing shape.
  v_sender_token_exists := EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a
              WHERE a.attrelid='public.whatsapp_ai_inbox'::regclass
                AND a.attname='sender_lease_token' AND a.attnum>0 AND NOT a.attisdropped);
  IF v_sender_token_exists THEN
    SELECT pg_catalog.format_type(a.atttypid,a.atttypmod),a.attnotnull,
           pg_catalog.pg_get_expr(d.adbin,d.adrelid)
      INTO v_actual_type,v_actual_not_null,v_actual_default
      FROM pg_catalog.pg_attribute a
      LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
     WHERE a.attrelid='public.whatsapp_ai_inbox'::regclass AND a.attname='sender_lease_token'
       AND a.attnum>0 AND NOT a.attisdropped;
    IF v_actual_type IS DISTINCT FROM 'uuid' OR v_actual_not_null OR v_actual_default IS NOT NULL THEN
      RAISE EXCEPTION 'WhatsApp lease preflight mismatched inbox sender_lease_token shape.';
    END IF;
  END IF;
  IF v_sender_table_exists IS DISTINCT FROM v_sender_token_exists THEN
    RAISE EXCEPTION 'WhatsApp lease preflight found a partially installed sender lease schema.';
  END IF;

  IF v_sender_table_exists THEN
    FOR v_required IN
      SELECT * FROM (VALUES
        ('whatsapp_ai_sender_leases','sender_hash','text',true,'__NONE__',''),
        ('whatsapp_ai_sender_leases','inbox_id','bigint',false,'__NONE__',''),
        ('whatsapp_ai_sender_leases','lease_token','uuid',false,'__NONE__',''),
        ('whatsapp_ai_sender_leases','lease_until','timestamp with time zone',true,'__NONE__',''),
        ('whatsapp_ai_sender_leases','created_at','timestamp with time zone',true,'now()',''),
        ('whatsapp_ai_sender_leases','updated_at','timestamp with time zone',true,'now()','')
      ) AS required(table_name,column_name,type_name,not_null,default_expr,identity_kind)
    LOOP
      SELECT pg_catalog.format_type(a.atttypid,a.atttypmod),a.attnotnull,
             pg_catalog.pg_get_expr(d.adbin,d.adrelid),a.attidentity::text
        INTO v_actual_type,v_actual_not_null,v_actual_default,v_actual_identity
        FROM pg_catalog.pg_attribute a
        JOIN pg_catalog.pg_class r ON r.oid=a.attrelid
        JOIN pg_catalog.pg_namespace n ON n.oid=r.relnamespace
        LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
       WHERE n.nspname='public' AND r.relname=v_required.table_name
         AND a.attname=v_required.column_name AND a.attnum>0 AND NOT a.attisdropped;
      IF NOT FOUND OR v_actual_type IS DISTINCT FROM v_required.type_name
         OR v_actual_not_null IS DISTINCT FROM v_required.not_null
         OR v_actual_identity IS DISTINCT FROM v_required.identity_kind
         OR v_actual_default IS DISTINCT FROM (CASE WHEN v_required.default_expr='__NONE__' THEN NULL ELSE v_required.default_expr END) THEN
        RAISE EXCEPTION 'WhatsApp lease preflight mismatched existing sender lease column: public.%.%',v_required.table_name,v_required.column_name;
      END IF;
    END LOOP;
    SELECT c.contype::text,pg_catalog.pg_get_constraintdef(c.oid),c.convalidated
      INTO v_constraint_type,v_constraint_definition,v_constraint_validated
      FROM pg_catalog.pg_constraint c
     WHERE c.conrelid='public.whatsapp_ai_sender_leases'::regclass
       AND c.conname='whatsapp_ai_sender_leases_check';
    IF v_constraint_type IS DISTINCT FROM 'c' OR NOT v_constraint_validated
       OR v_constraint_definition NOT ILIKE '%lease_token IS NULL%'
       OR v_constraint_definition NOT ILIKE '%inbox_id IS NULL%' THEN
      RAISE EXCEPTION 'WhatsApp lease preflight missing/mismatched sender lease token/inbox CHECK.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c
      WHERE c.conrelid='public.whatsapp_ai_sender_leases'::regclass AND c.contype='p'
        AND c.conname='whatsapp_ai_sender_leases_pkey' AND c.convalidated
        AND pg_catalog.pg_get_constraintdef(c.oid) ILIKE '%PRIMARY KEY (sender_hash)%') THEN
      RAISE EXCEPTION 'WhatsApp lease preflight missing sender lease primary key.';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c
      WHERE c.conrelid='public.whatsapp_ai_sender_leases'::regclass
        AND c.conname='whatsapp_ai_sender_leases_inbox_id_fkey'
        AND (c.contype<>'f' OR c.confrelid<>'public.whatsapp_ai_inbox'::regclass OR c.confdeltype<>'r' OR NOT c.convalidated
          OR c.conkey IS DISTINCT FROM ARRAY[(SELECT a.attnum FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.conrelid AND a.attname='inbox_id')]::smallint[]
          OR c.confkey IS DISTINCT FROM ARRAY[(SELECT a.attnum FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.confrelid AND a.attname='id')]::smallint[])) THEN
      RAISE EXCEPTION 'WhatsApp lease preflight found an unexpected sender lease inbox FK.';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c
      WHERE c.conrelid='public.whatsapp_ai_sender_leases'::regclass AND c.contype='f'
        AND c.conname<>'whatsapp_ai_sender_leases_inbox_id_fkey') THEN
      RAISE EXCEPTION 'WhatsApp lease preflight found an unexpected extra sender lease FK.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.whatsapp_ai_sender_leases lease
        WHERE lease.inbox_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_inbox i WHERE i.id=lease.inbox_id)) THEN
      RAISE EXCEPTION 'WhatsApp lease preflight found orphan sender lease inbox references.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_index i
      WHERE i.indexrelid='public.whatsapp_ai_sender_leases_pkey'::regclass
        AND i.indisprimary AND i.indisvalid AND i.indisready AND i.indisunique) THEN
      RAISE EXCEPTION 'WhatsApp lease preflight missing/invalid sender lease primary-key index.';
    END IF;
    IF NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid='public.whatsapp_ai_sender_leases'::regclass)
       OR NOT has_table_privilege('service_role','public.whatsapp_ai_sender_leases','SELECT')
       OR has_table_privilege('service_role','public.whatsapp_ai_sender_leases','INSERT')
       OR has_table_privilege('service_role','public.whatsapp_ai_sender_leases','UPDATE')
       OR has_table_privilege('service_role','public.whatsapp_ai_sender_leases','DELETE') THEN
      RAISE EXCEPTION 'WhatsApp lease preflight found unexpected sender lease RLS/service_role grants.';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_class c
      CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) acl
      WHERE c.oid='public.whatsapp_ai_sender_leases'::regclass AND acl.grantee=0
        AND acl.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE')) THEN
      RAISE EXCEPTION 'WhatsApp lease preflight found direct PUBLIC access to sender lease table.';
    END IF;
    FOREACH v_table IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_table_privilege(v_table,'public.whatsapp_ai_sender_leases','SELECT')
         OR has_table_privilege(v_table,'public.whatsapp_ai_sender_leases','INSERT')
         OR has_table_privilege(v_table,'public.whatsapp_ai_sender_leases','UPDATE')
         OR has_table_privilege(v_table,'public.whatsapp_ai_sender_leases','DELETE') THEN
        RAISE EXCEPTION 'WhatsApp lease preflight found browser access to sender lease table.';
      END IF;
    END LOOP;
  END IF;

  -- Constraints must be validated and retain the exact business invariants.
  FOR v_required IN
    SELECT * FROM (VALUES
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_pkey','p','PRIMARY KEY (id)'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_provider_event_id_key','u','UNIQUE (provider_event_id)'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_status_check','c','pending'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_status_check','c','processing'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_status_check','c','processed'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_status_check','c','retryable'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_status_check','c','quarantined'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_attempts_check','c','attempts >= 0'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_payload_check','c','ciphertext'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_payload_check','c','iv'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_payload_check','c','jsonb_typeof'),
      ('whatsapp_ai_conversations','whatsapp_ai_conversations_pkey','p','PRIMARY KEY (sender_hash)'),
      ('whatsapp_ai_conversations','whatsapp_ai_conversations_state_check','c','humanHandoff'),
      ('whatsapp_ai_conversations','whatsapp_ai_conversations_state_check','c','turnCount'),
      ('whatsapp_ai_conversations','whatsapp_ai_conversations_state_check','c','lastProductId'),
      ('whatsapp_ai_conversations','whatsapp_ai_conversations_state_check','c','lastIntent'),
      ('whatsapp_ai_conversations','whatsapp_ai_conversations_state_check','c','lastActivityAt'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_pkey','p','PRIMARY KEY (id)'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_dedupe_key_key','u','UNIQUE (dedupe_key)'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_inbox_id_fkey','f','FOREIGN KEY (inbox_id)'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_status_check','c','pending'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_status_check','c','processing'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_status_check','c','sent'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_status_check','c','retryable'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_status_check','c','quarantined'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_provider_status_check','c','not_sent'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_provider_status_check','c','sending'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_provider_status_check','c','accepted'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_provider_status_check','c','delivered'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_provider_status_check','c','read'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_provider_status_check','c','failed'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_provider_status_check','c','unknown'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_attempts_check','c','attempts >= 0'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_payload_check','c','ciphertext'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_payload_check','c','iv'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_payload_check','c','jsonb_typeof'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_pkey','p','PRIMARY KEY (id)'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_inbox_id_key','u','UNIQUE (inbox_id)'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_inbox_id_fkey','f','FOREIGN KEY (inbox_id)'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_assigned_to_fkey','f','FOREIGN KEY (assigned_to)'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_status_check','c','open'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_status_check','c','assigned'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_status_check','c','resolved'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_status_check','c','expired'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_intent_check','c','40'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_reason_check','c','80'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_recipient_ciphertext_check','c','ciphertext'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_recipient_ciphertext_check','c','iv'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_recipient_ciphertext_check','c','jsonb_typeof'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_message_ciphertext_check','c','ciphertext'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_message_ciphertext_check','c','iv'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_message_ciphertext_check','c','jsonb_typeof')
    ) AS required(table_name,constraint_name,constraint_type,definition_fragment)
  LOOP
    SELECT c.contype::text,pg_catalog.pg_get_constraintdef(c.oid),c.convalidated
      INTO v_constraint_type,v_constraint_definition,v_constraint_validated
      FROM pg_catalog.pg_constraint c
     WHERE c.conrelid=to_regclass('public.'||v_required.table_name)
       AND c.conname=v_required.constraint_name;
    IF NOT FOUND OR v_constraint_type IS DISTINCT FROM v_required.constraint_type
       OR NOT v_constraint_validated OR v_constraint_definition NOT ILIKE '%'||v_required.definition_fragment||'%' THEN
      RAISE EXCEPTION 'WhatsApp lease preflight missing/mismatched constraint public.%.%',v_required.table_name,v_required.constraint_name;
    END IF;
    IF v_required.constraint_name IN ('whatsapp_ai_outbox_inbox_id_fkey','whatsapp_ai_human_handoff_queue_inbox_id_fkey')
       AND (SELECT confdeltype FROM pg_catalog.pg_constraint c
             WHERE c.conrelid=to_regclass('public.'||v_required.table_name) AND c.conname=v_required.constraint_name)<>'n' THEN
      RAISE EXCEPTION 'WhatsApp lease preflight unexpected ON DELETE action for public.%.%',v_required.table_name,v_required.constraint_name;
    END IF;
    IF v_required.constraint_name IN ('whatsapp_ai_outbox_inbox_id_fkey','whatsapp_ai_human_handoff_queue_inbox_id_fkey')
       AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c
         WHERE c.conrelid=to_regclass('public.'||v_required.table_name) AND c.conname=v_required.constraint_name
           AND c.confrelid='public.whatsapp_ai_inbox'::regclass
           AND c.conkey=ARRAY[(SELECT a.attnum FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.conrelid AND a.attname='inbox_id')]::smallint[]
           AND c.confkey=ARRAY[(SELECT a.attnum FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.confrelid AND a.attname='id')]::smallint[]) THEN
      RAISE EXCEPTION 'WhatsApp lease preflight mismatched inbox FK target/columns: public.%.%',v_required.table_name,v_required.constraint_name;
    END IF;
    IF v_required.constraint_name='whatsapp_ai_human_handoff_queue_assigned_to_fkey'
       AND (SELECT confdeltype FROM pg_catalog.pg_constraint c
             WHERE c.conrelid=to_regclass('public.'||v_required.table_name) AND c.conname=v_required.constraint_name)<>'n' THEN
      RAISE EXCEPTION 'WhatsApp lease preflight unexpected assigned_to FK action.';
    END IF;
    IF v_required.constraint_name='whatsapp_ai_human_handoff_queue_assigned_to_fkey'
       AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c
         WHERE c.conrelid='public.whatsapp_ai_human_handoff_queue'::regclass AND c.conname=v_required.constraint_name
           AND c.confrelid='auth.users'::regclass
           AND c.conkey=ARRAY[(SELECT a.attnum FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.conrelid AND a.attname='assigned_to')]::smallint[]
           AND c.confkey=ARRAY[(SELECT a.attnum FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.confrelid AND a.attname='id')]::smallint[]) THEN
      RAISE EXCEPTION 'WhatsApp lease preflight mismatched assigned_to FK target/columns.';
    END IF;
  END LOOP;

  -- Index shape, validity, readiness, uniqueness and partial predicates.
  FOR v_required IN
    SELECT * FROM (VALUES
      ('public.whatsapp_ai_inbox_pkey','(id)',true,NULL),
      ('public.whatsapp_ai_inbox_dispatch_idx','(status, available_at, created_at)',false,NULL),
      ('public.whatsapp_ai_inbox_retention_idx','(created_at, id)',false,NULL),
      ('public.whatsapp_ai_conversations_pkey','(sender_hash)',true,NULL),
      ('public.whatsapp_ai_conversations_expiry_idx','(expires_at)',false,NULL),
      ('public.whatsapp_ai_outbox_pkey','(id)',true,NULL),
      ('public.whatsapp_ai_outbox_dispatch_idx','(status, available_at, created_at)',false,NULL),
      ('public.whatsapp_ai_outbox_expiry_idx','(expires_at, id)',false,NULL),
      ('public.whatsapp_ai_outbox_provider_message_id_uq','(provider_message_id)',true,'__NOT_NULL__'),
      ('public.whatsapp_ai_human_handoff_queue_pkey','(id)',true,NULL),
      ('public.whatsapp_ai_human_handoff_queue_active_idx','(status, created_at, id)',false,'__HANDOFF_ACTIVE__'),
      ('public.whatsapp_ai_human_handoff_queue_expiry_idx','(expires_at, id)',false,NULL)
    ) AS required(index_name,definition_fragment,expected_unique,predicate_kind)
  LOOP
    SELECT pg_catalog.pg_get_indexdef(i.indexrelid),pg_catalog.pg_get_expr(i.indpred,i.indrelid),
           i.indisvalid,i.indisready,i.indisunique
      INTO v_index_definition,v_index_predicate,v_index_valid,v_index_ready,v_index_unique
      FROM pg_catalog.pg_index i WHERE i.indexrelid=to_regclass(v_required.index_name);
    IF NOT FOUND OR NOT v_index_valid OR NOT v_index_ready
       OR v_index_unique IS DISTINCT FROM v_required.expected_unique
       OR v_index_definition NOT ILIKE '%'||v_required.definition_fragment||'%' THEN
      RAISE EXCEPTION 'WhatsApp lease preflight missing/invalid/mismatched index: %',v_required.index_name;
    END IF;
    IF v_required.predicate_kind IS NULL AND v_index_predicate IS NOT NULL THEN
      RAISE EXCEPTION 'WhatsApp lease preflight unexpected partial predicate on index: %',v_required.index_name;
    ELSIF v_required.predicate_kind='__NOT_NULL__' AND (v_index_predicate IS NULL OR v_index_predicate NOT ILIKE '%IS NOT NULL%') THEN
      RAISE EXCEPTION 'WhatsApp lease preflight mismatched provider-message partial index.';
    ELSIF v_required.predicate_kind='__HANDOFF_ACTIVE__' AND (v_index_predicate IS NULL OR v_index_predicate NOT ILIKE '%open%' OR v_index_predicate NOT ILIKE '%assigned%') THEN
      RAISE EXCEPTION 'WhatsApp lease preflight mismatched active-handoff partial index.';
    END IF;
  END LOOP;

  IF (SELECT count(*) FROM pg_catalog.pg_class c
       WHERE c.oid IN ('public.whatsapp_ai_inbox'::regclass,'public.whatsapp_ai_conversations'::regclass,
                       'public.whatsapp_ai_outbox'::regclass,'public.whatsapp_ai_human_handoff_queue'::regclass)
         AND c.relrowsecurity)<>4 THEN
    RAISE EXCEPTION 'WhatsApp lease preflight requires RLS on all four existing queue tables.';
  END IF;
  FOREACH v_table IN ARRAY ARRAY['whatsapp_ai_inbox','whatsapp_ai_conversations','whatsapp_ai_outbox','whatsapp_ai_human_handoff_queue'] LOOP
  FOREACH v_privilege IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE'] LOOP
      IF NOT has_table_privilege('service_role','public.'||v_table,v_privilege) THEN
        RAISE EXCEPTION 'WhatsApp lease preflight missing service_role table privilege: public.% %',v_table,v_privilege;
      END IF;
      IF has_table_privilege('anon','public.'||v_table,v_privilege)
         OR has_table_privilege('authenticated','public.'||v_table,v_privilege) THEN
        RAISE EXCEPTION 'WhatsApp lease preflight unexpected browser table privilege: public.% %',v_table,v_privilege;
      END IF;
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_class c
        CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) acl
        WHERE c.oid=to_regclass('public.'||v_table) AND acl.grantee=0 AND acl.privilege_type=v_privilege) THEN
        RAISE EXCEPTION 'WhatsApp lease preflight unexpected PUBLIC table privilege: public.% %',v_table,v_privilege;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH v_table IN ARRAY ARRAY['public.whatsapp_ai_inbox_id_seq','public.whatsapp_ai_outbox_id_seq','public.whatsapp_ai_human_handoff_queue_id_seq'] LOOP
    IF to_regclass(v_table) IS NULL OR NOT has_sequence_privilege('service_role',v_table,'USAGE')
       OR NOT has_sequence_privilege('service_role',v_table,'SELECT')
       OR has_sequence_privilege('anon',v_table,'USAGE') OR has_sequence_privilege('anon',v_table,'SELECT')
       OR has_sequence_privilege('authenticated',v_table,'USAGE') OR has_sequence_privilege('authenticated',v_table,'SELECT')
       OR EXISTS (SELECT 1 FROM pg_catalog.pg_class c
         CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('S',c.relowner))) acl
         WHERE c.oid=to_regclass(v_table) AND acl.grantee=0 AND acl.privilege_type IN ('USAGE','SELECT')) THEN
      RAISE EXCEPTION 'WhatsApp lease preflight missing service_role sequence privileges: %',v_table;
    END IF;
  END LOOP;

  -- Exact signatures, result shape, PL/pgSQL SECURITY DEFINER and fixed search_path
  -- are checked before CREATE OR REPLACE can alter an existing RPC.
  FOR v_required IN
    SELECT * FROM (VALUES
      ('public.whatsapp_ai_claim_inbox(integer,integer)','public.whatsapp_ai_inbox',true,ARRAY['p_limit','p_lease_seconds']::text[],2),
      ('public.whatsapp_ai_finish_inbox(bigint,text)','boolean',false,ARRAY['p_id','p_intent']::text[],0),
      ('public.whatsapp_ai_retry_inbox(bigint,integer,boolean)','boolean',false,ARRAY['p_id','p_delay_seconds','p_quarantine']::text[],2),
      ('public.whatsapp_ai_purge_expired(integer)','record',true,ARRAY['p_batch','inbox_deleted','outbox_deleted','conversations_deleted']::text[],1)
    ) AS required(function_signature,return_type,returns_set,arg_names,default_count)
  LOOP
    v_oid:=to_regprocedure(v_required.function_signature);
    IF v_oid IS NULL THEN RAISE EXCEPTION 'WhatsApp lease preflight missing function signature: %',v_required.function_signature; END IF;
    v_expected_return:=to_regtype(v_required.return_type);
    SELECT p.prorettype,p.proargnames,p.proretset,p.prosecdef,l.lanname,p.proconfig,
           p.proallargtypes,p.proargmodes,p.pronargdefaults
      INTO v_return_oid,v_argnames,v_is_set,v_is_security_definer,v_language,v_config,
           v_all_arg_types,v_arg_modes,v_default_count
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid=p.prolang
     WHERE p.oid=v_oid AND p.prokind='f';
    IF NOT FOUND OR v_return_oid IS DISTINCT FROM v_expected_return OR v_argnames IS DISTINCT FROM v_required.arg_names
       OR v_is_set IS DISTINCT FROM v_required.returns_set OR NOT v_is_security_definer
       OR v_language IS DISTINCT FROM 'plpgsql'
       OR v_default_count IS DISTINCT FROM v_required.default_count
       OR NOT coalesce(v_config @> ARRAY['search_path=pg_catalog, public, pg_temp'],false) THEN
      RAISE EXCEPTION 'WhatsApp lease preflight mismatched function result/security contract: %',v_required.function_signature;
    END IF;
    IF v_required.function_signature='public.whatsapp_ai_purge_expired(integer)'
       AND (v_all_arg_types IS DISTINCT FROM ARRAY[
              'integer'::regtype::oid,'integer'::regtype::oid,'integer'::regtype::oid,'integer'::regtype::oid
            ]::oid[]
            OR v_arg_modes IS DISTINCT FROM ARRAY['i'::"char",'t'::"char",'t'::"char",'t'::"char"]::"char"[]) THEN
      RAISE EXCEPTION 'WhatsApp lease preflight mismatched purge_expired output column types/modes.';
    END IF;
    IF NOT has_function_privilege('service_role',v_oid,'EXECUTE')
       OR has_function_privilege('anon',v_oid,'EXECUTE') OR has_function_privilege('authenticated',v_oid,'EXECUTE')
       OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc p CROSS JOIN LATERAL
                    aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
                   WHERE p.oid=v_oid AND acl.grantee=0 AND acl.privilege_type='EXECUTE') THEN
      RAISE EXCEPTION 'WhatsApp lease preflight mismatched function EXECUTE privileges: %',v_required.function_signature;
    END IF;
  END LOOP;
  IF to_regprocedure('pg_catalog.gen_random_uuid()') IS NULL THEN
    RAISE EXCEPTION 'WhatsApp lease preflight requires pg_catalog.gen_random_uuid().';
  END IF;
  FOR v_required IN
    SELECT * FROM (VALUES
      ('public.whatsapp_ai_purge_sender_leases(integer)','record',true,ARRAY['p_batch','expired_leases_released','sender_hashes_deleted']::text[],1),
      ('public.whatsapp_ai_renew_sender_lease(text,uuid,integer)','boolean',false,ARRAY['p_sender_hash','p_lease_token','p_lease_seconds']::text[],1),
      ('public.whatsapp_ai_release_sender_lease(text,uuid)','boolean',false,ARRAY['p_sender_hash','p_lease_token']::text[],0)
    ) AS required(function_signature,return_type,returns_set,arg_names,default_count)
  LOOP
    v_oid:=to_regprocedure(v_required.function_signature);
    IF NOT v_sender_table_exists THEN
      IF v_oid IS NOT NULL THEN
        RAISE EXCEPTION 'WhatsApp lease preflight found an RPC without its sender lease table: %',v_required.function_signature;
      END IF;
      CONTINUE;
    END IF;
    IF v_oid IS NULL THEN RAISE EXCEPTION 'WhatsApp lease preflight missing installed sender RPC: %',v_required.function_signature; END IF;
    v_expected_return:=to_regtype(v_required.return_type);
    SELECT p.prorettype,p.proargnames,p.proretset,p.prosecdef,l.lanname,p.proconfig,
           p.proallargtypes,p.proargmodes,p.pronargdefaults
      INTO v_return_oid,v_argnames,v_is_set,v_is_security_definer,v_language,v_config,
           v_all_arg_types,v_arg_modes,v_default_count
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid=p.prolang
     WHERE p.oid=v_oid AND p.prokind='f';
    IF NOT FOUND OR v_return_oid IS DISTINCT FROM v_expected_return OR v_argnames IS DISTINCT FROM v_required.arg_names
       OR v_is_set IS DISTINCT FROM v_required.returns_set OR NOT v_is_security_definer
       OR v_language IS DISTINCT FROM 'plpgsql' OR v_default_count IS DISTINCT FROM v_required.default_count
       OR NOT coalesce(v_config @> ARRAY['search_path=pg_catalog, public, pg_temp'],false) THEN
      RAISE EXCEPTION 'WhatsApp lease preflight mismatched installed sender RPC contract: %',v_required.function_signature;
    END IF;
    IF v_required.function_signature='public.whatsapp_ai_purge_sender_leases(integer)'
       AND (v_all_arg_types IS DISTINCT FROM ARRAY['integer'::regtype::oid,'integer'::regtype::oid,'integer'::regtype::oid]::oid[]
            OR v_arg_modes IS DISTINCT FROM ARRAY['i'::"char",'t'::"char",'t'::"char"]::"char"[]) THEN
      RAISE EXCEPTION 'WhatsApp lease preflight mismatched purge_sender_leases TABLE output types/modes.';
    END IF;
    IF NOT has_function_privilege('service_role',v_oid,'EXECUTE')
       OR has_function_privilege('anon',v_oid,'EXECUTE') OR has_function_privilege('authenticated',v_oid,'EXECUTE')
       OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc p CROSS JOIN LATERAL
                    aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
                   WHERE p.oid=v_oid AND acl.grantee=0 AND acl.privilege_type='EXECUTE') THEN
      RAISE EXCEPTION 'WhatsApp lease preflight mismatched installed sender RPC privileges: %',v_required.function_signature;
    END IF;
  END LOOP;
END;
$preflight$;

ALTER TABLE public.whatsapp_ai_inbox
  ADD COLUMN IF NOT EXISTS sender_lease_token uuid;

CREATE TABLE IF NOT EXISTS public.whatsapp_ai_sender_leases (
  sender_hash text PRIMARY KEY,
  inbox_id bigint,
  lease_token uuid,
  lease_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((lease_token IS NULL AND inbox_id IS NULL) OR (lease_token IS NOT NULL AND inbox_id IS NOT NULL))
);

-- RESTRICT evita que ON DELETE SET NULL borre inbox_id y deje un lease_token
-- no nulo que viole el CHECK. Los caminos de purga liberan ambos campos primero.
ALTER TABLE public.whatsapp_ai_sender_leases
  DROP CONSTRAINT IF EXISTS whatsapp_ai_sender_leases_inbox_id_fkey;
ALTER TABLE public.whatsapp_ai_sender_leases
  ADD CONSTRAINT whatsapp_ai_sender_leases_inbox_id_fkey
  FOREIGN KEY (inbox_id) REFERENCES public.whatsapp_ai_inbox(id) ON DELETE RESTRICT;

ALTER TABLE public.whatsapp_ai_sender_leases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_ai_sender_leases FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.whatsapp_ai_sender_leases TO service_role;
REVOKE INSERT, UPDATE, DELETE ON public.whatsapp_ai_sender_leases FROM service_role;

CREATE OR REPLACE FUNCTION public.whatsapp_ai_purge_sender_leases(p_batch integer DEFAULT 200)
RETURNS TABLE(expired_leases_released integer,sender_hashes_deleted integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_limit integer;
  v_released integer := 0;
  v_deleted integer := 0;
  v_expired record;
  v_orphan record;
  v_old record;
  v_rows integer;
BEGIN
  v_limit := least(greatest(coalesce(p_batch,200),1),2000);

  -- Si venció el fencing del remitente, hace retry/quarantine de la fila inbox
  -- y limpia token + FK juntos antes de permitir que otro worker la reclame.
  FOR v_expired IN
    SELECT lease.sender_hash,lease.inbox_id,lease.lease_token,i.attempts
      FROM public.whatsapp_ai_sender_leases AS lease
      JOIN public.whatsapp_ai_inbox AS i ON i.id=lease.inbox_id
     WHERE lease.inbox_id IS NOT NULL
       AND lease.lease_token IS NOT NULL
       AND lease.lease_until<=clock_timestamp()
       AND i.status='processing'
       AND i.sender_lease_token=lease.lease_token
     ORDER BY lease.lease_until,lease.sender_hash
     LIMIT v_limit
     FOR UPDATE OF i,lease SKIP LOCKED
  LOOP
    UPDATE public.whatsapp_ai_inbox
       SET status=CASE WHEN attempts>=8 THEN 'quarantined' ELSE 'retryable' END,
           available_at=clock_timestamp(),lease_until=NULL,sender_lease_token=NULL,
           payload=CASE WHEN attempts>=8 THEN '{}'::jsonb ELSE payload END
     WHERE id=v_expired.inbox_id AND status='processing'
       AND sender_lease_token=v_expired.lease_token;
    GET DIAGNOSTICS v_rows=ROW_COUNT;
    IF v_rows=1 THEN
      UPDATE public.whatsapp_ai_sender_leases
         SET inbox_id=NULL,lease_token=NULL,lease_until=clock_timestamp(),updated_at=clock_timestamp()
       WHERE sender_hash=v_expired.sender_hash AND inbox_id=v_expired.inbox_id
         AND lease_token=v_expired.lease_token AND lease_until<=clock_timestamp();
      GET DIAGNOSTICS v_rows=ROW_COUNT;
      IF v_rows=1 THEN v_released:=v_released+1; END IF;
    END IF;
  END LOOP;

  -- También recoge leases caducadas cuyo inbox ya no refleja el token (p. ej.
  -- una terminación anterior interrumpida); ambos miembros del CHECK se limpian.
  FOR v_orphan IN
    SELECT lease.sender_hash,lease.inbox_id,lease.lease_token
      FROM public.whatsapp_ai_sender_leases AS lease
      JOIN public.whatsapp_ai_inbox AS i ON i.id=lease.inbox_id
     WHERE lease.inbox_id IS NOT NULL
       AND lease.lease_token IS NOT NULL
       AND lease.lease_until<=clock_timestamp()
       AND NOT EXISTS (
         SELECT 1 FROM public.whatsapp_ai_inbox AS i
          WHERE i.id=lease.inbox_id AND i.status='processing'
            AND i.sender_lease_token=lease.lease_token
       )
     ORDER BY lease.lease_until,lease.sender_hash
     LIMIT v_limit
     FOR UPDATE OF i,lease SKIP LOCKED
  LOOP
    UPDATE public.whatsapp_ai_inbox
       SET sender_lease_token=NULL
     WHERE id=v_orphan.inbox_id AND sender_lease_token=v_orphan.lease_token;
    UPDATE public.whatsapp_ai_sender_leases
       SET inbox_id=NULL,lease_token=NULL,lease_until=clock_timestamp(),updated_at=clock_timestamp()
     WHERE sender_hash=v_orphan.sender_hash AND inbox_id=v_orphan.inbox_id
       AND lease_token=v_orphan.lease_token AND lease_until<=clock_timestamp();
    GET DIAGNOSTICS v_rows=ROW_COUNT;
    IF v_rows=1 THEN v_released:=v_released+1; END IF;
  END LOOP;

  -- Un sender_hash se conserva 30 días desde la última actividad de lease.
  -- Solo se elimina la tombstone inactiva, nunca una fila con FK/token activo.
  FOR v_old IN
    SELECT sender_hash
      FROM public.whatsapp_ai_sender_leases
     WHERE inbox_id IS NULL AND lease_token IS NULL
       AND lease_until<=clock_timestamp()
       AND updated_at<=clock_timestamp()-interval '30 days'
     ORDER BY updated_at,sender_hash
     LIMIT v_limit
     FOR UPDATE SKIP LOCKED
  LOOP
    DELETE FROM public.whatsapp_ai_sender_leases
     WHERE sender_hash=v_old.sender_hash AND inbox_id IS NULL AND lease_token IS NULL
       AND updated_at<=clock_timestamp()-interval '30 days';
    GET DIAGNOSTICS v_rows=ROW_COUNT;
    v_deleted:=v_deleted+v_rows;
  END LOOP;

  RETURN QUERY SELECT v_released,v_deleted;
END;
$function$;

CREATE OR REPLACE FUNCTION public.whatsapp_ai_claim_inbox(p_limit integer DEFAULT 10,p_lease_seconds integer DEFAULT 60)
RETURNS SETOF public.whatsapp_ai_inbox
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_candidate public.whatsapp_ai_inbox%ROWTYPE;
  v_claimed public.whatsapp_ai_inbox%ROWTYPE;
  v_token uuid;
  v_acquired_token uuid;
  v_row_lease_seconds integer;
  v_sender_lease_seconds integer;
  v_claim_limit integer;
  v_scan_limit integer;
  v_claimed_count integer := 0;
  v_rows integer;
  v_considered_senders text[] := ARRAY[]::text[];
  v_row_is_valid boolean;
BEGIN
  v_claim_limit := least(greatest(coalesce(p_limit,10),1),50);
  v_scan_limit := v_claim_limit * 8;
  v_row_lease_seconds := least(greatest(coalesce(p_lease_seconds,60),15),300);
  -- El lock por sender dura más que el claim corto de la fila.
  v_sender_lease_seconds := least(greatest(coalesce(p_lease_seconds,1800),120),1800);

  PERFORM public.whatsapp_ai_purge_sender_leases(v_claim_limit);

  FOR v_candidate IN
    SELECT i.*
      FROM public.whatsapp_ai_inbox AS i
     WHERE i.available_at <= clock_timestamp()
       AND (i.status IN ('pending','retryable') OR (i.status='processing' AND (i.lease_until IS NULL OR i.lease_until < clock_timestamp())))
       AND NOT EXISTS (
         SELECT 1
           FROM public.whatsapp_ai_sender_leases AS active_lease
          WHERE active_lease.sender_hash=i.sender_hash
            AND active_lease.lease_until > clock_timestamp()
       )
     ORDER BY i.created_at,i.id
     LIMIT v_scan_limit
     FOR UPDATE OF i SKIP LOCKED
  LOOP
    EXIT WHEN v_claimed_count >= v_claim_limit;
    -- No crear un sender lease ni poner processing una fila que el worker no
    -- puede descifrar/identificar o cuyo estado de lease previo sea incoherente.
    v_row_is_valid := v_candidate.id IS NOT NULL AND v_candidate.id>0
      AND nullif(btrim(v_candidate.provider_event_id),'') IS NOT NULL
      AND nullif(btrim(v_candidate.sender_hash),'') IS NOT NULL
      AND nullif(btrim(v_candidate.message_type),'') IS NOT NULL
      AND v_candidate.payload IS NOT NULL
      AND jsonb_typeof(v_candidate.payload)='object'
      AND jsonb_typeof(v_candidate.payload->'iv') IS NOT DISTINCT FROM 'string'
      AND nullif(btrim(v_candidate.payload->>'iv'),'') IS NOT NULL
      AND jsonb_typeof(v_candidate.payload->'ciphertext') IS NOT DISTINCT FROM 'string'
      AND nullif(btrim(v_candidate.payload->>'ciphertext'),'') IS NOT NULL
      AND v_candidate.attempts IS NOT NULL AND v_candidate.attempts BETWEEN 0 AND 7
      AND v_candidate.available_at IS NOT NULL AND v_candidate.created_at IS NOT NULL
      AND v_candidate.processed_at IS NULL
      AND v_candidate.status IN ('pending','retryable','processing')
      AND CASE
        WHEN v_candidate.status IN ('pending','retryable')
          THEN v_candidate.lease_until IS NULL AND v_candidate.sender_lease_token IS NULL
        WHEN v_candidate.status='processing'
          THEN v_candidate.lease_until IS NOT NULL AND v_candidate.sender_lease_token IS NOT NULL
        ELSE false
      END;
    IF NOT coalesce(v_row_is_valid,false) THEN
      UPDATE public.whatsapp_ai_inbox
         SET status='quarantined',available_at=clock_timestamp(),lease_until=NULL,
             sender_lease_token=NULL,payload='{}'::jsonb
       WHERE id=v_candidate.id AND status=v_candidate.status;
      GET DIAGNOSTICS v_rows=ROW_COUNT;
      IF v_rows=1 THEN
        -- Libera cualquier asociación previa, incluso si el hash/token del inbox
        -- estaban corruptos o discordaban. Ambos miembros del CHECK se limpian.
        UPDATE public.whatsapp_ai_sender_leases
           SET inbox_id=NULL,lease_token=NULL,lease_until=clock_timestamp(),updated_at=clock_timestamp()
         WHERE inbox_id=v_candidate.id;
      END IF;
      CONTINUE;
    END IF;
    IF v_candidate.sender_hash = ANY(v_considered_senders) THEN CONTINUE; END IF;
    v_considered_senders := array_append(v_considered_senders,v_candidate.sender_hash);

    v_token := gen_random_uuid();
    INSERT INTO public.whatsapp_ai_sender_leases AS current_lease
      (sender_hash,inbox_id,lease_token,lease_until,created_at,updated_at)
    VALUES
      (v_candidate.sender_hash,v_candidate.id,v_token,
       clock_timestamp()+make_interval(secs => v_sender_lease_seconds),clock_timestamp(),clock_timestamp())
    ON CONFLICT (sender_hash) DO UPDATE
      SET inbox_id=EXCLUDED.inbox_id,
          lease_token=EXCLUDED.lease_token,
          lease_until=EXCLUDED.lease_until,
          updated_at=EXCLUDED.updated_at
      WHERE current_lease.lease_until <= clock_timestamp()
    RETURNING lease_token INTO v_acquired_token;
    GET DIAGNOSTICS v_rows=ROW_COUNT;
    IF v_rows<>1 THEN CONTINUE; END IF;

    UPDATE public.whatsapp_ai_inbox AS i
       SET status='processing',attempts=i.attempts+1,
           lease_until=clock_timestamp()+make_interval(secs => v_row_lease_seconds),
           sender_lease_token=v_acquired_token
     WHERE i.id=v_candidate.id
    RETURNING i.* INTO v_claimed;
    IF FOUND THEN
      v_claimed_count:=v_claimed_count+1;
      RETURN NEXT v_claimed;
    ELSE
      UPDATE public.whatsapp_ai_sender_leases
         SET inbox_id=NULL,lease_token=NULL,lease_until=clock_timestamp(),updated_at=clock_timestamp()
       WHERE sender_hash=v_candidate.sender_hash AND lease_token=v_acquired_token;
    END IF;
  END LOOP;
  RETURN;
END;
$function$;

CREATE OR REPLACE FUNCTION public.whatsapp_ai_renew_sender_lease(
  p_sender_hash text,p_lease_token uuid,p_lease_seconds integer DEFAULT 1800
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_inbox_id bigint;
  v_sender_lease_seconds integer;
  v_row_lease_seconds integer;
BEGIN
  IF p_sender_hash IS NULL OR p_sender_hash='' OR p_lease_token IS NULL THEN RETURN false; END IF;
  v_sender_lease_seconds := least(greatest(coalesce(p_lease_seconds,1800),120),1800);
  v_row_lease_seconds := least(greatest(coalesce(p_lease_seconds,1800),15),300);

  UPDATE public.whatsapp_ai_sender_leases AS lease
     SET lease_until=clock_timestamp()+make_interval(secs => v_sender_lease_seconds),
         updated_at=clock_timestamp()
   WHERE lease.sender_hash=p_sender_hash AND lease.lease_token=p_lease_token
     AND lease.lease_until>clock_timestamp()
     AND EXISTS (
       SELECT 1 FROM public.whatsapp_ai_inbox AS i
        WHERE i.id=lease.inbox_id AND i.status='processing'
          AND i.sender_lease_token=p_lease_token
     )
  RETURNING lease.inbox_id INTO v_inbox_id;
  IF NOT FOUND OR v_inbox_id IS NULL THEN RETURN false; END IF;

  UPDATE public.whatsapp_ai_inbox
     SET lease_until=clock_timestamp()+make_interval(secs => v_row_lease_seconds)
   WHERE id=v_inbox_id AND status='processing' AND sender_lease_token=p_lease_token;
  RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION public.whatsapp_ai_release_sender_lease(p_sender_hash text,p_lease_token uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_inbox_id bigint;
  v_rows integer;
BEGIN
  IF p_sender_hash IS NULL OR p_sender_hash='' OR p_lease_token IS NULL THEN RETURN false; END IF;
  SELECT lease.inbox_id INTO v_inbox_id
    FROM public.whatsapp_ai_sender_leases AS lease
    JOIN public.whatsapp_ai_inbox AS i ON i.id=lease.inbox_id
   WHERE lease.sender_hash=p_sender_hash AND lease.lease_token=p_lease_token
   FOR UPDATE OF i,lease;
  IF NOT FOUND THEN RETURN false; END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id=NULL,lease_token=NULL,lease_until=clock_timestamp(),updated_at=clock_timestamp()
   WHERE sender_hash=p_sender_hash AND lease_token=p_lease_token;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows=1 AND v_inbox_id IS NOT NULL THEN
    UPDATE public.whatsapp_ai_inbox
       SET sender_lease_token=NULL
     WHERE id=v_inbox_id AND sender_lease_token=p_lease_token;
  END IF;
  RETURN v_rows=1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.whatsapp_ai_purge_expired(p_batch integer DEFAULT 500)
RETURNS TABLE(inbox_deleted integer,outbox_deleted integer,conversations_deleted integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_inbox integer := 0;
  v_outbox integer := 0;
  v_conversations integer := 0;
  v_limit integer;
  v_row record;
  v_rows integer;
BEGIN
  v_limit := least(greatest(coalesce(p_batch,500),1),5000);
  PERFORM public.whatsapp_ai_purge_sender_leases(v_limit);

  FOR v_row IN
    SELECT i.id
      FROM public.whatsapp_ai_inbox AS i
     WHERE i.created_at<clock_timestamp()-interval '7 days'
       AND NOT EXISTS (
         SELECT 1 FROM public.whatsapp_ai_sender_leases AS lease
          WHERE lease.inbox_id=i.id AND lease.lease_until>clock_timestamp()
       )
     ORDER BY i.created_at,i.id
     LIMIT v_limit
     FOR UPDATE OF i SKIP LOCKED
  LOOP
    -- Desactiva los dos campos sujetos al CHECK antes de borrar la fila padre.
    UPDATE public.whatsapp_ai_sender_leases
       SET inbox_id=NULL,lease_token=NULL,lease_until=clock_timestamp(),updated_at=clock_timestamp()
     WHERE inbox_id=v_row.id;
    DELETE FROM public.whatsapp_ai_inbox WHERE id=v_row.id;
    GET DIAGNOSTICS v_rows=ROW_COUNT;
    v_inbox:=v_inbox+v_rows;
  END LOOP;

  WITH victims AS (
    SELECT id FROM public.whatsapp_ai_outbox
     WHERE expires_at<=clock_timestamp()
       AND (status<>'processing' OR lease_until IS NULL OR lease_until<=clock_timestamp())
     ORDER BY expires_at,id LIMIT v_limit
     FOR UPDATE SKIP LOCKED
  )
  DELETE FROM public.whatsapp_ai_outbox o USING victims v WHERE o.id=v.id;
  GET DIAGNOSTICS v_outbox=ROW_COUNT;

  WITH victims AS (
    SELECT sender_hash FROM public.whatsapp_ai_conversations
     WHERE expires_at<clock_timestamp() ORDER BY expires_at LIMIT v_limit
     FOR UPDATE SKIP LOCKED
  )
  DELETE FROM public.whatsapp_ai_conversations c USING victims v WHERE c.sender_hash=v.sender_hash;
  GET DIAGNOSTICS v_conversations=ROW_COUNT;
  RETURN QUERY SELECT v_inbox,v_outbox,v_conversations;
END;
$function$;

REVOKE ALL ON FUNCTION public.whatsapp_ai_claim_inbox(integer,integer),
  public.whatsapp_ai_purge_sender_leases(integer),
  public.whatsapp_ai_renew_sender_lease(text,uuid,integer),
  public.whatsapp_ai_release_sender_lease(text,uuid),
  public.whatsapp_ai_purge_expired(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_claim_inbox(integer,integer),
  public.whatsapp_ai_purge_sender_leases(integer),
  public.whatsapp_ai_renew_sender_lease(text,uuid,integer),
  public.whatsapp_ai_release_sender_lease(text,uuid),
  public.whatsapp_ai_purge_expired(integer)
  TO service_role;

COMMENT ON TABLE public.whatsapp_ai_sender_leases IS
  'Exclusión por sender_hash; inbox_id y lease_token se liberan en conjunto y la tombstone de hash se retiene 30 días desde updated_at.';
COMMENT ON COLUMN public.whatsapp_ai_inbox.sender_lease_token IS
  'Token efímero que liga el claim de inbox con la lease atómica persistente del remitente.';

COMMIT;
