-- PREPARACIÓN LOCAL únicamente. No aplicar en Production/Sandbox ni desplegar.
-- Fencing por sender lease para todas las escrituras del worker inbox.
-- Conversación, handoff, outbox y finish se confirman en una sola transacción.
BEGIN;

DO $preflight$
DECLARE
  v_required record;
  v_function text;
  v_index text;
  v_index_definition text;
  v_index_valid boolean;
  v_index_unique boolean;
  v_constraint_definition text;
  v_constraint_validated boolean;
  v_table text;
  v_privilege text;
  v_actual_type text;
  v_actual_not_null boolean;
  v_actual_default text;
  v_actual_identity text;
  v_index_ready boolean;
  v_index_predicate text;
  v_index_method text;
  v_index_primary boolean;
  v_oid oid;
  v_function_return oid;
  v_function_names text[];
  v_function_set boolean;
  v_function_defaults integer;
  v_all_arg_types oid[];
  v_arg_modes "char"[];
  v_is_security_definer boolean;
  v_language text;
  v_config text[];
  v_expected_return oid;
BEGIN
  IF to_regrole('anon') IS NULL OR to_regrole('authenticated') IS NULL OR to_regrole('service_role') IS NULL
     OR NOT has_schema_privilege('service_role','public','USAGE') THEN
    RAISE EXCEPTION 'WhatsApp fencing preflight requires Supabase roles and service_role schema usage.';
  END IF;
  FOREACH v_table IN ARRAY ARRAY[
    'whatsapp_ai_inbox','whatsapp_ai_conversations','whatsapp_ai_outbox',
    'whatsapp_ai_human_handoff_queue','whatsapp_ai_sender_leases'
  ] LOOP
    IF to_regclass('public.'||v_table) IS NULL THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight missing table: public.%',v_table;
    END IF;
  END LOOP;

  -- Every column read, written or materialized by the worker/admin RPCs is part
  -- of the deployment contract; a partially matching table cannot pass preflight.
  FOR v_required IN
    SELECT * FROM (VALUES
      ('whatsapp_ai_inbox','id'),('whatsapp_ai_inbox','provider_event_id'),('whatsapp_ai_inbox','sender_hash'),
      ('whatsapp_ai_inbox','message_type'),('whatsapp_ai_inbox','payload'),('whatsapp_ai_inbox','intent'),
      ('whatsapp_ai_inbox','status'),('whatsapp_ai_inbox','attempts'),('whatsapp_ai_inbox','available_at'),
      ('whatsapp_ai_inbox','lease_until'),('whatsapp_ai_inbox','processed_at'),('whatsapp_ai_inbox','created_at'),
      ('whatsapp_ai_inbox','sender_lease_token'),
      ('whatsapp_ai_conversations','sender_hash'),('whatsapp_ai_conversations','state'),
      ('whatsapp_ai_conversations','human_handoff'),('whatsapp_ai_conversations','last_activity_at'),
      ('whatsapp_ai_conversations','expires_at'),('whatsapp_ai_conversations','updated_at'),
      ('whatsapp_ai_outbox','id'),('whatsapp_ai_outbox','inbox_id'),('whatsapp_ai_outbox','dedupe_key'),
      ('whatsapp_ai_outbox','recipient_hash'),('whatsapp_ai_outbox','recipient_ciphertext'),
      ('whatsapp_ai_outbox','payload'),('whatsapp_ai_outbox','expires_at'),('whatsapp_ai_outbox','status'),
      ('whatsapp_ai_outbox','attempts'),('whatsapp_ai_outbox','available_at'),('whatsapp_ai_outbox','lease_until'),
      ('whatsapp_ai_outbox','sent_at'),('whatsapp_ai_outbox','created_at'),('whatsapp_ai_outbox','lease_token'),
      ('whatsapp_ai_outbox','provider_message_id'),('whatsapp_ai_outbox','provider_status'),
      ('whatsapp_ai_outbox','last_http_status'),('whatsapp_ai_outbox','last_error_code'),
      ('whatsapp_ai_human_handoff_queue','id'),('whatsapp_ai_human_handoff_queue','inbox_id'),
      ('whatsapp_ai_human_handoff_queue','sender_hash'),('whatsapp_ai_human_handoff_queue','recipient_ciphertext'),
      ('whatsapp_ai_human_handoff_queue','message_ciphertext'),('whatsapp_ai_human_handoff_queue','intent'),
      ('whatsapp_ai_human_handoff_queue','reason'),('whatsapp_ai_human_handoff_queue','status'),
      ('whatsapp_ai_human_handoff_queue','assigned_to'),('whatsapp_ai_human_handoff_queue','assigned_at'),
      ('whatsapp_ai_human_handoff_queue','resolved_at'),('whatsapp_ai_human_handoff_queue','created_at'),
      ('whatsapp_ai_human_handoff_queue','updated_at'),('whatsapp_ai_human_handoff_queue','expires_at'),
      ('whatsapp_ai_sender_leases','sender_hash'),('whatsapp_ai_sender_leases','inbox_id'),
      ('whatsapp_ai_sender_leases','lease_token'),('whatsapp_ai_sender_leases','lease_until'),
      ('whatsapp_ai_sender_leases','created_at'),('whatsapp_ai_sender_leases','updated_at')
    ) AS required(table_name,column_name)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns AS c
       WHERE c.table_schema='public' AND c.table_name=v_required.table_name
         AND c.column_name=v_required.column_name
    ) THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight missing column: public.%.%',v_required.table_name,v_required.column_name;
    END IF;
  END LOOP;

  -- Validate catalog shape as well as names: a nullable/wrongly typed column or
  -- altered default is an incompatible schema and must fail before the DROP below.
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
      ('whatsapp_ai_inbox','sender_lease_token','uuid',false,'__NONE__',''),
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
      ('whatsapp_ai_human_handoff_queue','expires_at','timestamp with time zone',true,'__NOW_PLUS_30_DAYS__',''),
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
       OR v_actual_identity IS DISTINCT FROM v_required.identity_kind THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight mismatched column shape: public.%.%',v_required.table_name,v_required.column_name;
    END IF;
    IF v_required.default_expr='__NONE__' THEN
      IF v_actual_default IS NOT NULL THEN
        RAISE EXCEPTION 'WhatsApp fencing preflight unexpected default on public.%.%',v_required.table_name,v_required.column_name;
      END IF;
    ELSIF v_required.default_expr='__NOW_PLUS_30_DAYS__' THEN
      IF v_actual_default IS NULL OR v_actual_default NOT ILIKE '%now()%' OR v_actual_default NOT ILIKE '%30 days%' THEN
        RAISE EXCEPTION 'WhatsApp fencing preflight mismatched 30-day default on public.%.%',v_required.table_name,v_required.column_name;
      END IF;
    ELSIF v_actual_default IS DISTINCT FROM v_required.default_expr THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight mismatched default on public.%.% (expected %, found %).',
        v_required.table_name,v_required.column_name,v_required.default_expr,v_actual_default;
    END IF;
  END LOOP;

  -- Require all predecessor/dispatcher RPC signatures that this migration drops,
  -- redefines, revokes, or depends upon. This also catches overload drift.
  FOREACH v_function IN ARRAY ARRAY[
    'public.whatsapp_ai_claim_inbox(integer,integer)',
    'public.whatsapp_ai_finish_inbox(bigint,text)',
    'public.whatsapp_ai_retry_inbox(bigint,integer,boolean)',
    'public.whatsapp_ai_purge_sender_leases(integer)',
    'public.whatsapp_ai_release_sender_lease(text,uuid)',
    'public.whatsapp_ai_purge_expired(integer)',
    'public.whatsapp_ai_claim_outbox_fenced(integer,integer)',
    'public.whatsapp_ai_claim_outbox(integer,integer)',
    'public.whatsapp_ai_renew_outbox(bigint,uuid,integer)',
    'public.whatsapp_ai_begin_outbox_send(bigint,uuid)',
    'public.whatsapp_ai_accept_outbox(bigint,uuid,text,integer)',
    'public.whatsapp_ai_retry_outbox(bigint,uuid,integer,boolean,text,integer,text)',
    'public.whatsapp_ai_finish_outbox(bigint)',
    'public.whatsapp_ai_retry_outbox(bigint,integer,boolean)',
    'public.whatsapp_ai_accept_outbox(bigint,text,integer)',
    'public.whatsapp_ai_purge_handoff_queue(integer)'
  ] LOOP
    IF to_regprocedure(v_function) IS NULL THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight missing function signature: %',v_function;
    END IF;
  END LOOP;

  -- Core status/shape/attempt and lease invariants must exist with their expected
  -- semantics, not merely with a matching constraint name.
  FOR v_required IN
    SELECT * FROM (VALUES
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_status_check','pending'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_status_check','processing'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_status_check','processed'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_status_check','retryable'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_status_check','quarantined'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_attempts_check','attempts >= 0'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_payload_check','ciphertext'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_payload_check','iv'),
      ('whatsapp_ai_inbox','whatsapp_ai_inbox_payload_check','jsonb_typeof'),
      ('whatsapp_ai_conversations','whatsapp_ai_conversations_state_check','humanHandoff'),
      ('whatsapp_ai_conversations','whatsapp_ai_conversations_state_check','turnCount'),
      ('whatsapp_ai_conversations','whatsapp_ai_conversations_state_check','lastProductId'),
      ('whatsapp_ai_conversations','whatsapp_ai_conversations_state_check','lastIntent'),
      ('whatsapp_ai_conversations','whatsapp_ai_conversations_state_check','lastActivityAt'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_status_check','pending'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_status_check','processing'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_status_check','sent'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_status_check','retryable'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_status_check','quarantined'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_provider_status_check','not_sent'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_provider_status_check','sending'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_provider_status_check','accepted'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_provider_status_check','delivered'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_provider_status_check','read'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_provider_status_check','failed'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_provider_status_check','unknown'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_attempts_check','attempts >= 0'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_payload_check','ciphertext'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_payload_check','iv'),
      ('whatsapp_ai_outbox','whatsapp_ai_outbox_payload_check','jsonb_typeof'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_status_check','open'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_status_check','assigned'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_status_check','resolved'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_status_check','expired'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_intent_check','40'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_reason_check','80'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_recipient_ciphertext_check','ciphertext'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_recipient_ciphertext_check','iv'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_recipient_ciphertext_check','jsonb_typeof'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_message_ciphertext_check','ciphertext'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_message_ciphertext_check','iv'),
      ('whatsapp_ai_human_handoff_queue','whatsapp_ai_human_handoff_queue_message_ciphertext_check','jsonb_typeof'),
      ('whatsapp_ai_sender_leases','whatsapp_ai_sender_leases_check','lease_token IS NULL'),
      ('whatsapp_ai_sender_leases','whatsapp_ai_sender_leases_check','inbox_id IS NULL')
    ) AS required(table_name,constraint_name,definition_fragment)
  LOOP
    SELECT pg_catalog.pg_get_constraintdef(c.oid),c.convalidated INTO v_constraint_definition,v_constraint_validated
      FROM pg_catalog.pg_constraint AS c
     WHERE c.conrelid=to_regclass('public.'||v_required.table_name)
       AND c.conname=v_required.constraint_name AND c.contype='c';
    IF v_constraint_definition IS NULL OR NOT v_constraint_validated
       OR v_constraint_definition NOT ILIKE '%'||v_required.definition_fragment||'%' THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight missing/mismatched constraint %.% (%).',v_required.table_name,v_required.constraint_name,v_required.definition_fragment;
    END IF;
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint AS c
     WHERE c.conrelid='public.whatsapp_ai_inbox'::regclass AND c.contype='u'
       AND c.conname='whatsapp_ai_inbox_provider_event_id_key' AND c.convalidated
       AND pg_catalog.pg_get_constraintdef(c.oid) ILIKE '%UNIQUE (provider_event_id)%'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint AS c
     WHERE c.conrelid='public.whatsapp_ai_outbox'::regclass AND c.contype='u'
       AND c.conname='whatsapp_ai_outbox_dedupe_key_key' AND c.convalidated
       AND pg_catalog.pg_get_constraintdef(c.oid) ILIKE '%UNIQUE (dedupe_key)%'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint AS c
     WHERE c.conrelid='public.whatsapp_ai_human_handoff_queue'::regclass AND c.contype='u'
       AND c.conname='whatsapp_ai_human_handoff_queue_inbox_id_key' AND c.convalidated
       AND pg_catalog.pg_get_constraintdef(c.oid) ILIKE '%UNIQUE (inbox_id)%'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint AS c
     WHERE c.conrelid='public.whatsapp_ai_outbox'::regclass AND c.contype='f'
       AND c.conname='whatsapp_ai_outbox_inbox_id_fkey' AND c.confdeltype='n' AND c.convalidated
       AND c.confrelid='public.whatsapp_ai_inbox'::regclass
       AND c.conkey=ARRAY[(SELECT a.attnum FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.conrelid AND a.attname='inbox_id')]::smallint[]
       AND c.confkey=ARRAY[(SELECT a.attnum FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.confrelid AND a.attname='id')]::smallint[]
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint AS c
     WHERE c.conrelid='public.whatsapp_ai_sender_leases'::regclass AND c.contype='f'
       AND c.conname='whatsapp_ai_sender_leases_inbox_id_fkey' AND c.confdeltype='r' AND c.convalidated
       AND c.confrelid='public.whatsapp_ai_inbox'::regclass
       AND c.conkey=ARRAY[(SELECT a.attnum FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.conrelid AND a.attname='inbox_id')]::smallint[]
       AND c.confkey=ARRAY[(SELECT a.attnum FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.confrelid AND a.attname='id')]::smallint[]
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint AS c
     WHERE c.conrelid='public.whatsapp_ai_human_handoff_queue'::regclass AND c.contype='f'
       AND c.conname='whatsapp_ai_human_handoff_queue_inbox_id_fkey' AND c.confdeltype='n' AND c.convalidated
       AND c.confrelid='public.whatsapp_ai_inbox'::regclass
       AND c.conkey=ARRAY[(SELECT a.attnum FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.conrelid AND a.attname='inbox_id')]::smallint[]
       AND c.confkey=ARRAY[(SELECT a.attnum FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.confrelid AND a.attname='id')]::smallint[]
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint AS c
     WHERE c.conrelid='public.whatsapp_ai_human_handoff_queue'::regclass AND c.contype='f'
       AND c.conname='whatsapp_ai_human_handoff_queue_assigned_to_fkey' AND c.confdeltype='n' AND c.convalidated
       AND c.confrelid='auth.users'::regclass
       AND c.conkey=ARRAY[(SELECT a.attnum FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.conrelid AND a.attname='assigned_to')]::smallint[]
       AND c.confkey=ARRAY[(SELECT a.attnum FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.confrelid AND a.attname='id')]::smallint[]
  ) THEN
    RAISE EXCEPTION 'WhatsApp fencing preflight missing unique/dedupe/handoff/FK constraint or expected delete action.';
  END IF;

  FOREACH v_index IN ARRAY ARRAY[
    'public.whatsapp_ai_inbox_pkey','public.whatsapp_ai_inbox_dispatch_idx','public.whatsapp_ai_inbox_retention_idx',
    'public.whatsapp_ai_conversations_pkey','public.whatsapp_ai_conversations_expiry_idx',
    'public.whatsapp_ai_outbox_pkey','public.whatsapp_ai_outbox_dispatch_idx','public.whatsapp_ai_outbox_expiry_idx',
    'public.whatsapp_ai_outbox_provider_message_id_uq','public.whatsapp_ai_human_handoff_queue_pkey',
    'public.whatsapp_ai_human_handoff_queue_active_idx','public.whatsapp_ai_human_handoff_queue_expiry_idx',
    'public.whatsapp_ai_sender_leases_pkey'
  ] LOOP
    IF to_regclass(v_index) IS NULL OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_index AS i WHERE i.indexrelid=to_regclass(v_index) AND i.indisvalid
    ) THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight missing/invalid index: %',v_index;
    END IF;
  END LOOP;
  FOR v_required IN
    SELECT * FROM (VALUES
      ('public.whatsapp_ai_inbox_pkey','(id)',true,true,NULL),
      ('public.whatsapp_ai_inbox_dispatch_idx','(status, available_at, created_at)',false,false,NULL),
      ('public.whatsapp_ai_inbox_retention_idx','(created_at, id)',false,false,NULL),
      ('public.whatsapp_ai_conversations_pkey','(sender_hash)',true,true,NULL),
      ('public.whatsapp_ai_conversations_expiry_idx','(expires_at)',false,false,NULL),
      ('public.whatsapp_ai_outbox_pkey','(id)',true,true,NULL),
      ('public.whatsapp_ai_outbox_dispatch_idx','(status, available_at, created_at)',false,false,NULL),
      ('public.whatsapp_ai_outbox_expiry_idx','(expires_at, id)',false,false,NULL),
      ('public.whatsapp_ai_outbox_provider_message_id_uq','(provider_message_id)',true,false,'__NOT_NULL__'),
      ('public.whatsapp_ai_human_handoff_queue_pkey','(id)',true,true,NULL),
      ('public.whatsapp_ai_human_handoff_queue_active_idx','(status, created_at, id)',false,false,'__HANDOFF_ACTIVE__'),
      ('public.whatsapp_ai_human_handoff_queue_expiry_idx','(expires_at, id)',false,false,NULL),
      ('public.whatsapp_ai_sender_leases_pkey','(sender_hash)',true,true,NULL)
    ) AS required(index_name,definition_fragment,expected_unique,expected_primary,predicate_kind)
  LOOP
    SELECT pg_catalog.pg_get_indexdef(i.indexrelid),pg_catalog.pg_get_expr(i.indpred,i.indrelid),
           i.indisvalid,i.indisready,i.indisunique,i.indisprimary,am.amname
      INTO v_index_definition,v_index_predicate,v_index_valid,v_index_ready,v_index_unique,v_index_primary,v_index_method
      FROM pg_catalog.pg_index AS i
      JOIN pg_catalog.pg_class AS ic ON ic.oid=i.indexrelid
      JOIN pg_catalog.pg_am AS am ON am.oid=ic.relam
     WHERE i.indexrelid=to_regclass(v_required.index_name);
    IF v_index_definition IS NULL OR NOT coalesce(v_index_valid,false) OR NOT coalesce(v_index_ready,false)
       OR v_index_unique IS DISTINCT FROM v_required.expected_unique
       OR v_index_primary IS DISTINCT FROM v_required.expected_primary OR v_index_method IS DISTINCT FROM 'btree'
       OR v_index_definition NOT ILIKE '%'||v_required.definition_fragment||'%' THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight mismatched index definition: %',v_required.index_name;
    END IF;
    IF v_required.predicate_kind IS NULL AND v_index_predicate IS NOT NULL THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight unexpected partial predicate on index: %',v_required.index_name;
    ELSIF v_required.predicate_kind='__NOT_NULL__' AND (v_index_predicate IS NULL OR v_index_predicate NOT ILIKE '%IS NOT NULL%') THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight mismatched provider-message partial index.';
    ELSIF v_required.predicate_kind='__HANDOFF_ACTIVE__' AND (v_index_predicate IS NULL OR v_index_predicate NOT ILIKE '%open%' OR v_index_predicate NOT ILIKE '%assigned%') THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight mismatched active-handoff partial index.';
    END IF;
  END LOOP;

  IF (SELECT count(*) FROM pg_catalog.pg_class AS c
       WHERE c.oid IN (
         'public.whatsapp_ai_inbox'::regclass,'public.whatsapp_ai_conversations'::regclass,
         'public.whatsapp_ai_outbox'::regclass,'public.whatsapp_ai_human_handoff_queue'::regclass,
         'public.whatsapp_ai_sender_leases'::regclass
       ) AND c.relrowsecurity)<>5 THEN
    RAISE EXCEPTION 'WhatsApp fencing preflight requires RLS on all five queue/conversation tables.';
  END IF;

  -- Verify the complete pre-migration grant set before the subsequent REVOKEs.
  -- service_role currently has direct DML on inbox/business tables; this migration
  -- removes bypass paths, while sender lease rows are already RPC-only.
  FOR v_required IN
    SELECT * FROM (VALUES
      ('whatsapp_ai_inbox','SELECT',true),('whatsapp_ai_inbox','INSERT',true),('whatsapp_ai_inbox','UPDATE',true),('whatsapp_ai_inbox','DELETE',true),
      ('whatsapp_ai_conversations','SELECT',true),('whatsapp_ai_conversations','INSERT',true),('whatsapp_ai_conversations','UPDATE',true),('whatsapp_ai_conversations','DELETE',true),
      ('whatsapp_ai_outbox','SELECT',true),('whatsapp_ai_outbox','INSERT',true),('whatsapp_ai_outbox','UPDATE',true),('whatsapp_ai_outbox','DELETE',true),
      ('whatsapp_ai_human_handoff_queue','SELECT',true),('whatsapp_ai_human_handoff_queue','INSERT',true),
      ('whatsapp_ai_human_handoff_queue','UPDATE',true),('whatsapp_ai_human_handoff_queue','DELETE',true),
      ('whatsapp_ai_sender_leases','SELECT',true),
      ('whatsapp_ai_sender_leases','INSERT',false),('whatsapp_ai_sender_leases','UPDATE',false),
      ('whatsapp_ai_sender_leases','DELETE',false)
    ) AS required(table_name,privilege_name,expected)
  LOOP
    IF has_table_privilege('service_role','public.'||v_required.table_name,v_required.privilege_name) IS DISTINCT FROM v_required.expected THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight unexpected service_role table grant: %.% %',v_required.table_name,v_required.privilege_name,v_required.expected;
    END IF;
  END LOOP;
  FOREACH v_table IN ARRAY ARRAY['public.whatsapp_ai_inbox_id_seq','public.whatsapp_ai_outbox_id_seq','public.whatsapp_ai_human_handoff_queue_id_seq'] LOOP
    IF to_regclass(v_table) IS NULL
       OR NOT has_sequence_privilege('service_role',v_table,'USAGE')
       OR NOT has_sequence_privilege('service_role',v_table,'SELECT')
       OR has_sequence_privilege('anon',v_table,'USAGE') OR has_sequence_privilege('anon',v_table,'SELECT')
       OR has_sequence_privilege('authenticated',v_table,'USAGE') OR has_sequence_privilege('authenticated',v_table,'SELECT')
       OR EXISTS (SELECT 1 FROM pg_catalog.pg_class c
         CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('S',c.relowner))) acl
         WHERE c.oid=to_regclass(v_table) AND acl.grantee=0 AND acl.privilege_type IN ('USAGE','SELECT')) THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight mismatched identity-sequence privileges: %',v_table;
    END IF;
  END LOOP;
  FOREACH v_table IN ARRAY ARRAY[
    'whatsapp_ai_inbox','whatsapp_ai_conversations','whatsapp_ai_outbox',
    'whatsapp_ai_human_handoff_queue','whatsapp_ai_sender_leases'
  ] LOOP
    FOREACH v_privilege IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE'] LOOP
      IF has_table_privilege('anon','public.'||v_table,v_privilege)
         OR has_table_privilege('authenticated','public.'||v_table,v_privilege) THEN
        RAISE EXCEPTION 'WhatsApp fencing preflight browser role has direct table privilege: public.% %',v_table,v_privilege;
      END IF;
      IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) acl
        WHERE c.oid=to_regclass('public.'||v_table) AND acl.grantee=0
          AND acl.privilege_type=v_privilege
      ) THEN
        RAISE EXCEPTION 'WhatsApp fencing preflight PUBLIC has direct table privilege: public.% %',v_table,v_privilege;
      END IF;
    END LOOP;
  END LOOP;

  FOR v_required IN
    SELECT * FROM (VALUES
      ('public.whatsapp_ai_claim_inbox(integer,integer)','public.whatsapp_ai_inbox',true,ARRAY['p_limit','p_lease_seconds']::text[],2,true),
      ('public.whatsapp_ai_finish_inbox(bigint,text)','boolean',false,ARRAY['p_id','p_intent']::text[],0,true),
      ('public.whatsapp_ai_retry_inbox(bigint,integer,boolean)','boolean',false,ARRAY['p_id','p_delay_seconds','p_quarantine']::text[],2,true),
      ('public.whatsapp_ai_purge_sender_leases(integer)','record',true,ARRAY['p_batch','expired_leases_released','sender_hashes_deleted']::text[],1,true),
      ('public.whatsapp_ai_renew_sender_lease(text,uuid,integer)','boolean',false,ARRAY['p_sender_hash','p_lease_token','p_lease_seconds']::text[],1,true),
      ('public.whatsapp_ai_release_sender_lease(text,uuid)','boolean',false,ARRAY['p_sender_hash','p_lease_token']::text[],0,true),
      ('public.whatsapp_ai_purge_expired(integer)','record',true,ARRAY['p_batch','inbox_deleted','outbox_deleted','conversations_deleted']::text[],1,true),
      ('public.whatsapp_ai_claim_outbox_fenced(integer,integer)','public.whatsapp_ai_outbox',true,ARRAY['p_limit','p_lease_seconds']::text[],2,true),
      ('public.whatsapp_ai_claim_outbox(integer,integer)','public.whatsapp_ai_outbox',true,ARRAY['p_limit','p_lease_seconds']::text[],2,false),
      ('public.whatsapp_ai_renew_outbox(bigint,uuid,integer)','boolean',false,ARRAY['p_id','p_lease_token','p_lease_seconds']::text[],1,true),
      ('public.whatsapp_ai_begin_outbox_send(bigint,uuid)','boolean',false,ARRAY['p_id','p_lease_token']::text[],0,true),
      ('public.whatsapp_ai_accept_outbox(bigint,uuid,text,integer)','boolean',false,ARRAY['p_id','p_lease_token','p_provider_message_id','p_http_status']::text[],0,true),
      ('public.whatsapp_ai_retry_outbox(bigint,uuid,integer,boolean,text,integer,text)','boolean',false,ARRAY['p_id','p_lease_token','p_delay_seconds','p_quarantine','p_provider_status','p_http_status','p_error_code']::text[],5,true),
      ('public.whatsapp_ai_finish_outbox(bigint)','boolean',false,ARRAY['p_id']::text[],0,false),
      ('public.whatsapp_ai_retry_outbox(bigint,integer,boolean)','boolean',false,ARRAY['p_id','p_delay_seconds','p_quarantine']::text[],2,false),
      ('public.whatsapp_ai_accept_outbox(bigint,text,integer)','boolean',false,ARRAY['p_id','p_provider_message_id','p_http_status']::text[],0,false),
      ('public.whatsapp_ai_purge_handoff_queue(integer)','integer',false,ARRAY['p_batch']::text[],1,true)
    ) AS required(function_signature,return_type,returns_set,arg_names,default_count,service_execute)
  LOOP
    v_oid:=to_regprocedure(v_required.function_signature);
    IF v_oid IS NULL THEN RAISE EXCEPTION 'WhatsApp fencing preflight missing function signature: %',v_required.function_signature; END IF;
    v_expected_return:=to_regtype(v_required.return_type);
    SELECT p.prorettype,p.proargnames,p.proretset,p.prosecdef,l.lanname,p.proconfig,
           p.pronargdefaults,p.proallargtypes,p.proargmodes
      INTO v_function_return,v_function_names,v_function_set,v_is_security_definer,v_language,v_config,
           v_function_defaults,v_all_arg_types,v_arg_modes
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid=p.prolang
     WHERE p.oid=v_oid AND p.prokind='f';
    IF NOT FOUND OR v_function_return IS DISTINCT FROM v_expected_return
       OR v_function_names IS DISTINCT FROM v_required.arg_names
       OR v_function_set IS DISTINCT FROM v_required.returns_set
       OR v_function_defaults IS DISTINCT FROM v_required.default_count
       OR NOT v_is_security_definer OR v_language IS DISTINCT FROM 'plpgsql'
       OR NOT coalesce(v_config @> ARRAY['search_path=pg_catalog, public, pg_temp'],false) THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight mismatched function result/signature/security contract: %',v_required.function_signature;
    END IF;
    IF v_required.function_signature='public.whatsapp_ai_purge_sender_leases(integer)'
       AND (v_all_arg_types IS DISTINCT FROM ARRAY['integer'::regtype::oid,'integer'::regtype::oid,'integer'::regtype::oid]::oid[]
            OR v_arg_modes IS DISTINCT FROM ARRAY['i'::"char",'t'::"char",'t'::"char"]::"char"[]) THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight mismatched purge_sender_leases TABLE output types/modes.';
    ELSIF v_required.function_signature='public.whatsapp_ai_purge_expired(integer)'
       AND (v_all_arg_types IS DISTINCT FROM ARRAY['integer'::regtype::oid,'integer'::regtype::oid,'integer'::regtype::oid,'integer'::regtype::oid]::oid[]
            OR v_arg_modes IS DISTINCT FROM ARRAY['i'::"char",'t'::"char",'t'::"char",'t'::"char"]::"char"[]) THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight mismatched purge_expired TABLE output types/modes.';
    END IF;
    IF has_function_privilege('service_role',v_oid,'EXECUTE') IS DISTINCT FROM v_required.service_execute
       OR has_function_privilege('anon',v_oid,'EXECUTE') OR has_function_privilege('authenticated',v_oid,'EXECUTE')
       OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc p CROSS JOIN LATERAL
                    aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
                   WHERE p.oid=v_oid AND acl.grantee=0 AND acl.privilege_type='EXECUTE') THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight mismatched RPC EXECUTE privileges: %',v_required.function_signature;
    END IF;
  END LOOP;

  -- New function overloads use CREATE FUNCTION, so an existing signature is
  -- ambiguous drift and must be rejected before old functions are dropped.
  IF to_regprocedure('public.whatsapp_ai_complete_inbox(bigint,text,uuid,text,jsonb,jsonb,jsonb)') IS NOT NULL
     OR to_regprocedure('public.whatsapp_ai_retry_inbox(bigint,text,uuid,integer,boolean)') IS NOT NULL THEN
    RAISE EXCEPTION 'WhatsApp fencing preflight found a target fenced inbox signature already installed.';
  END IF;
  FOREACH v_function IN ARRAY ARRAY[
    'public.whatsapp_ai_finish_inbox(bigint,text)',
    'public.whatsapp_ai_retry_inbox(bigint,integer,boolean)'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_depend d
      WHERE d.refclassid='pg_catalog.pg_proc'::regclass
        AND d.refobjid=to_regprocedure(v_function) AND d.deptype='n') THEN
      RAISE EXCEPTION 'WhatsApp fencing preflight found catalog dependents of dropped RPC: %',v_function;
    END IF;
  END LOOP;
END;
$preflight$;

-- Elimina las firmas antiguas que permitían finish/retry solo con inbox_id.
-- El worker actualizado debe usar las nuevas operaciones fenced.
DROP FUNCTION IF EXISTS public.whatsapp_ai_finish_inbox(bigint,text);
DROP FUNCTION IF EXISTS public.whatsapp_ai_retry_inbox(bigint,integer,boolean);

CREATE OR REPLACE FUNCTION public.whatsapp_ai_renew_sender_lease(
  p_sender_hash text,
  p_lease_token uuid,
  p_lease_seconds integer DEFAULT 1800
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_inbox_id bigint;
  v_sender_lease_seconds integer;
  v_row_lease_seconds integer;
  v_rows integer;
BEGIN
  IF p_sender_hash IS NULL OR p_sender_hash='' OR p_lease_token IS NULL THEN
    RETURN false;
  END IF;
  v_sender_lease_seconds := least(greatest(coalesce(p_lease_seconds,1800),120),1800);
  v_row_lease_seconds := least(greatest(coalesce(p_lease_seconds,1800),15),300);

  SELECT i.id INTO v_inbox_id
    FROM public.whatsapp_ai_inbox AS i
    JOIN public.whatsapp_ai_sender_leases AS lease
      ON lease.inbox_id=i.id AND lease.sender_hash=i.sender_hash
   WHERE i.status='processing'
     AND i.sender_hash=p_sender_hash
     AND i.sender_lease_token=p_lease_token
     AND i.lease_until IS NOT NULL
     AND lease.lease_token=p_lease_token
     AND lease.lease_until>clock_timestamp()
   FOR UPDATE OF i,lease;
  IF NOT FOUND OR v_inbox_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET lease_until=clock_timestamp()+make_interval(secs => v_sender_lease_seconds),
         updated_at=clock_timestamp()
   WHERE sender_hash=p_sender_hash AND inbox_id=v_inbox_id AND lease_token=p_lease_token;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>1 THEN
    RAISE EXCEPTION 'WhatsApp sender lease ownership changed during renewal.';
  END IF;

  UPDATE public.whatsapp_ai_inbox
     SET lease_until=clock_timestamp()+make_interval(secs => v_row_lease_seconds)
   WHERE id=v_inbox_id AND status='processing' AND sender_lease_token=p_lease_token;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>1 THEN
    RAISE EXCEPTION 'WhatsApp inbox ownership changed during renewal.';
  END IF;
  RETURN true;
END;
$function$;

CREATE FUNCTION public.whatsapp_ai_complete_inbox(
  p_id bigint,
  p_sender_hash text,
  p_lease_token uuid,
  p_intent text,
  p_conversation jsonb,
  p_outbox jsonb,
  p_handoff jsonb DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_locked_id bigint;
  v_rows integer;
  v_conversation public.whatsapp_ai_conversations%ROWTYPE;
  v_outbox public.whatsapp_ai_outbox%ROWTYPE;
  v_handoff public.whatsapp_ai_human_handoff_queue%ROWTYPE;
BEGIN
  IF p_id IS NULL OR p_sender_hash IS NULL OR p_sender_hash='' OR p_lease_token IS NULL
     OR p_conversation IS NULL OR jsonb_typeof(p_conversation)<>'object'
     OR p_outbox IS NULL OR jsonb_typeof(p_outbox)<>'object' THEN
    RETURN false;
  END IF;
  v_conversation := jsonb_populate_record(NULL::public.whatsapp_ai_conversations,p_conversation);
  v_outbox := jsonb_populate_record(NULL::public.whatsapp_ai_outbox,p_outbox);
  IF v_conversation.sender_hash IS DISTINCT FROM p_sender_hash
     OR v_conversation.state IS NULL
     OR v_conversation.human_handoff IS NULL
     OR v_conversation.last_activity_at IS NULL
     OR v_conversation.updated_at IS NULL
     OR v_conversation.expires_at IS NULL
     OR v_outbox.inbox_id IS DISTINCT FROM p_id
     OR v_outbox.dedupe_key IS NULL OR v_outbox.dedupe_key=''
     OR v_outbox.recipient_hash IS DISTINCT FROM p_sender_hash
     OR v_outbox.recipient_ciphertext IS NULL OR v_outbox.recipient_ciphertext=''
     OR v_outbox.payload IS NULL OR v_outbox.expires_at IS NULL THEN
    RETURN false;
  END IF;
  IF p_handoff IS NOT NULL THEN
    IF jsonb_typeof(p_handoff)<>'object' THEN RETURN false; END IF;
    v_handoff := jsonb_populate_record(NULL::public.whatsapp_ai_human_handoff_queue,p_handoff);
    IF v_handoff.inbox_id IS DISTINCT FROM p_id
       OR v_handoff.sender_hash IS DISTINCT FROM p_sender_hash
       OR v_handoff.recipient_ciphertext IS NULL
       OR v_handoff.message_ciphertext IS NULL THEN
      RETURN false;
    END IF;
  END IF;

  SELECT i.id INTO v_locked_id
    FROM public.whatsapp_ai_inbox AS i
    JOIN public.whatsapp_ai_sender_leases AS lease
      ON lease.sender_hash=i.sender_hash AND lease.inbox_id=i.id
   WHERE i.id=p_id
     AND i.sender_hash=p_sender_hash
     AND i.status='processing'
     AND i.lease_until>clock_timestamp()
     AND i.sender_lease_token=p_lease_token
     AND lease.lease_token=p_lease_token
     AND lease.lease_until>clock_timestamp()
   FOR UPDATE OF i,lease;
  IF NOT FOUND OR v_locked_id IS NULL THEN
    RETURN false;
  END IF;

  INSERT INTO public.whatsapp_ai_conversations AS current_conversation
    (sender_hash,state,human_handoff,last_activity_at,expires_at,updated_at)
  VALUES
    (v_conversation.sender_hash,v_conversation.state,v_conversation.human_handoff,
     v_conversation.last_activity_at,v_conversation.expires_at,v_conversation.updated_at)
  ON CONFLICT (sender_hash) DO UPDATE
    SET state=EXCLUDED.state,
        human_handoff=EXCLUDED.human_handoff,
        last_activity_at=EXCLUDED.last_activity_at,
        expires_at=EXCLUDED.expires_at,
        updated_at=EXCLUDED.updated_at;

  IF p_handoff IS NOT NULL THEN
    INSERT INTO public.whatsapp_ai_human_handoff_queue
      (inbox_id,sender_hash,recipient_ciphertext,message_ciphertext,intent,reason,expires_at)
    VALUES
      (v_handoff.inbox_id,v_handoff.sender_hash,v_handoff.recipient_ciphertext,
       v_handoff.message_ciphertext,left(coalesce(v_handoff.intent,'human'),40),
       left(coalesce(v_handoff.reason,'not_verifiable'),80),coalesce(v_handoff.expires_at,clock_timestamp()+interval '30 days'))
    ON CONFLICT (inbox_id) DO NOTHING;
    IF NOT EXISTS (
      SELECT 1 FROM public.whatsapp_ai_human_handoff_queue
       WHERE inbox_id=p_id AND sender_hash=p_sender_hash
    ) THEN
      RAISE EXCEPTION 'WhatsApp handoff write could not be confirmed.';
    END IF;
  END IF;

  INSERT INTO public.whatsapp_ai_outbox
    (inbox_id,dedupe_key,recipient_hash,recipient_ciphertext,payload,expires_at)
  VALUES
    (v_outbox.inbox_id,v_outbox.dedupe_key,v_outbox.recipient_hash,
     v_outbox.recipient_ciphertext,v_outbox.payload,v_outbox.expires_at)
  ON CONFLICT (dedupe_key) DO NOTHING;
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_ai_outbox
     WHERE dedupe_key=v_outbox.dedupe_key AND inbox_id=p_id
  ) THEN
    RAISE EXCEPTION 'WhatsApp outbox write could not be confirmed for this inbox event.';
  END IF;

  UPDATE public.whatsapp_ai_inbox
     SET status='processed',
         intent=left(coalesce(p_intent,''),40),
         processed_at=clock_timestamp(),
         lease_until=NULL,
         sender_lease_token=NULL,
         payload='{}'::jsonb
   WHERE id=p_id AND sender_hash=p_sender_hash AND status='processing'
     AND sender_lease_token=p_lease_token AND lease_until>clock_timestamp();
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>1 THEN
    RAISE EXCEPTION 'WhatsApp inbox lease expired before atomic completion.';
  END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id=NULL,lease_token=NULL,lease_until=clock_timestamp(),updated_at=clock_timestamp()
   WHERE sender_hash=p_sender_hash AND inbox_id=p_id AND lease_token=p_lease_token
     AND lease_until>clock_timestamp();
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>1 THEN
    RAISE EXCEPTION 'WhatsApp sender lease expired before atomic completion.';
  END IF;
  RETURN true;
END;
$function$;

CREATE FUNCTION public.whatsapp_ai_retry_inbox(
  p_id bigint,
  p_sender_hash text,
  p_lease_token uuid,
  p_delay_seconds integer DEFAULT 60,
  p_quarantine boolean DEFAULT false
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_locked_id bigint;
  v_rows integer;
BEGIN
  IF p_id IS NULL OR p_sender_hash IS NULL OR p_sender_hash='' OR p_lease_token IS NULL THEN
    RETURN false;
  END IF;
  SELECT i.id INTO v_locked_id
    FROM public.whatsapp_ai_inbox AS i
    JOIN public.whatsapp_ai_sender_leases AS lease
      ON lease.sender_hash=i.sender_hash AND lease.inbox_id=i.id
   WHERE i.id=p_id
     AND i.sender_hash=p_sender_hash
     AND i.status='processing'
     AND i.lease_until>clock_timestamp()
     AND i.sender_lease_token=p_lease_token
     AND lease.lease_token=p_lease_token
     AND lease.lease_until>clock_timestamp()
   FOR UPDATE OF i,lease;
  IF NOT FOUND OR v_locked_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.whatsapp_ai_inbox
     SET status=CASE WHEN p_quarantine OR attempts>=8 THEN 'quarantined' ELSE 'retryable' END,
         available_at=clock_timestamp()+make_interval(secs => least(greatest(coalesce(p_delay_seconds,60),5),3600)),
         lease_until=NULL,
         sender_lease_token=NULL,
         payload=CASE WHEN p_quarantine OR attempts>=8 THEN '{}'::jsonb ELSE payload END
   WHERE id=p_id AND sender_hash=p_sender_hash AND status='processing'
     AND sender_lease_token=p_lease_token AND lease_until>clock_timestamp();
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>1 THEN
    RAISE EXCEPTION 'WhatsApp inbox lease expired before retry state could be stored.';
  END IF;

  UPDATE public.whatsapp_ai_sender_leases
     SET inbox_id=NULL,lease_token=NULL,lease_until=clock_timestamp(),updated_at=clock_timestamp()
   WHERE sender_hash=p_sender_hash AND inbox_id=p_id AND lease_token=p_lease_token
     AND lease_until>clock_timestamp();
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>1 THEN
    RAISE EXCEPTION 'WhatsApp sender lease expired before retry state could be stored.';
  END IF;
  RETURN true;
END;
$function$;

-- Impide que una versión vieja del worker evada el fencing mediante REST DML.
-- El webhook conserva INSERT a inbox; dispatcher y worker mutan mediante RPCs fenced.
REVOKE UPDATE, DELETE ON TABLE public.whatsapp_ai_inbox FROM service_role;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.whatsapp_ai_conversations FROM service_role;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.whatsapp_ai_outbox FROM service_role;
REVOKE INSERT ON TABLE public.whatsapp_ai_human_handoff_queue FROM service_role;

REVOKE ALL ON FUNCTION public.whatsapp_ai_renew_sender_lease(text,uuid,integer),
  public.whatsapp_ai_complete_inbox(bigint,text,uuid,text,jsonb,jsonb,jsonb),
  public.whatsapp_ai_retry_inbox(bigint,text,uuid,integer,boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_ai_renew_sender_lease(text,uuid,integer),
  public.whatsapp_ai_complete_inbox(bigint,text,uuid,text,jsonb,jsonb,jsonb),
  public.whatsapp_ai_retry_inbox(bigint,text,uuid,integer,boolean)
  TO service_role;

COMMENT ON FUNCTION public.whatsapp_ai_complete_inbox(bigint,text,uuid,text,jsonb,jsonb,jsonb) IS
  'Completes inbox processing only for the current sender lease token; conversation, handoff, outbox and inbox state are written atomically.';
COMMENT ON FUNCTION public.whatsapp_ai_retry_inbox(bigint,text,uuid,integer,boolean) IS
  'Retries/quarantines an inbox event only when sender_hash, inbox id, sender token and unexpired leases still match.';

COMMIT;
