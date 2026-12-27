BEGIN;

DO $human_queue_keyset_pagination$
DECLARE
  v_prefix text := 'queue-pagination-' || gen_random_uuid()::text || ':';
  v_cursor_created timestamptz := NULL;
  v_cursor_id bigint := NULL;
  v_page_ids bigint[];
  v_expected_ids bigint[];
  v_seen_ids bigint[] := ARRAY[]::bigint[];
  v_page_size integer;
  v_candidate_count integer;
  v_last_created timestamptz;
  v_last_id bigint;
  v_page integer;
  v_expected_sizes integer[] := ARRAY[50,50,25];
BEGIN
  INSERT INTO public.whatsapp_ai_human_handoff_queue
    (sender_hash,intent,reason,status,created_at,expires_at)
  SELECT v_prefix || 'active:' || lpad(i::text,3,'0'), 'human', 'pagination-synthetic',
         CASE WHEN i % 2 = 0 THEN 'open' ELSE 'assigned' END,
         '2026-12-26 00:00:00+00'::timestamptz,
         statement_timestamp()+interval '30 days'
    FROM generate_series(1,125) AS s(i);

  INSERT INTO public.whatsapp_ai_human_handoff_queue
    (sender_hash,intent,reason,status,created_at,expires_at)
  VALUES
    (v_prefix || 'excluded:resolved', 'human', 'pagination-synthetic', 'resolved',
     '2026-12-26 00:00:00+00', statement_timestamp()+interval '30 days'),
    (v_prefix || 'excluded:expired-open', 'human', 'pagination-synthetic', 'open',
     '2026-12-26 00:00:00+00', statement_timestamp()-interval '1 second');

  SELECT array_agg(id ORDER BY created_at,id)
    INTO v_expected_ids
    FROM public.whatsapp_ai_human_handoff_queue
   WHERE left(sender_hash,length(v_prefix))=v_prefix
     AND status IN ('open','assigned')
     AND expires_at > statement_timestamp();

  IF cardinality(v_expected_ids) <> 125 THEN
    RAISE EXCEPTION 'FAIL: synthetic active/assigned fixture count was %, expected 125', cardinality(v_expected_ids);
  END IF;

  FOR v_page IN 1..3 LOOP
    WITH candidates AS (
      SELECT id,created_at
        FROM public.whatsapp_ai_human_handoff_queue
       WHERE left(sender_hash,length(v_prefix))=v_prefix
         AND status IN ('open','assigned')
         AND expires_at > statement_timestamp()
         AND (v_cursor_created IS NULL
              OR created_at > v_cursor_created
              OR (created_at = v_cursor_created AND id > v_cursor_id))
       ORDER BY created_at,id
       LIMIT 51
    ), page_rows AS (
      SELECT id,created_at FROM candidates ORDER BY created_at,id LIMIT 50
    )
    SELECT coalesce(array_agg(id ORDER BY created_at,id),ARRAY[]::bigint[]),
           (SELECT count(*)::integer FROM candidates)
      INTO v_page_ids,v_candidate_count
      FROM page_rows;

    v_page_size := cardinality(v_page_ids);
    IF v_page_size <> v_expected_sizes[v_page] THEN
      RAISE EXCEPTION 'FAIL: page % returned % visible rows, expected %', v_page, v_page_size, v_expected_sizes[v_page];
    END IF;
    IF v_candidate_count <> (CASE WHEN v_page < 3 THEN 51 ELSE 25 END) THEN
      RAISE EXCEPTION 'FAIL: page % candidate lookahead count was %, expected %',
        v_page,v_candidate_count,CASE WHEN v_page < 3 THEN 51 ELSE 25 END;
    END IF;

    v_seen_ids := v_seen_ids || v_page_ids;
    SELECT created_at,id INTO v_last_created,v_last_id
      FROM public.whatsapp_ai_human_handoff_queue
     WHERE id = v_page_ids[v_page_size]
     LIMIT 1;
    v_cursor_created := v_last_created;
    v_cursor_id := v_last_id;
  END LOOP;

  IF v_seen_ids IS DISTINCT FROM v_expected_ids THEN
    RAISE EXCEPTION 'FAIL: keyset pages duplicated, skipped, or reordered rows';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.whatsapp_ai_human_handoff_queue
     WHERE left(sender_hash,length(v_prefix))=v_prefix
       AND status IN ('open','assigned') AND expires_at > statement_timestamp()
       AND id <> ALL(v_seen_ids)
  ) THEN
    RAISE EXCEPTION 'FAIL: eligible synthetic row was omitted from all pages';
  END IF;
  RAISE NOTICE 'PASS whatsapp_ai_human_queue_pagination_regression: 125 active rows paged 50+50+25; timestamp ties, status and expiry filters verified';
END;
$human_queue_keyset_pagination$;

ROLLBACK;
